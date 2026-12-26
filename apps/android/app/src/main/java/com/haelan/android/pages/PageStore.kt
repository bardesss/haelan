package com.haelan.android.pages

import android.content.Context
import com.haelan.android.KeyLost
import com.haelan.android.KeyWrap
import com.haelan.android.KeystoreWrap
import com.haelan.android.glance.GlanceStore
import com.haelan.android.Seal
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.attribute.FileTime
import java.security.MessageDigest
import java.util.Locale

/**
 * The pages opened before, so each can be drawn at once and without a connection. One sealed file a
 * page, named by a hash of whose it is and which page: neither the name nor the content says
 * anything about the person.
 *
 * It keeps the [maxPages] used last, within [maxBytes]; a file's modified time is when it was last
 * used. Today's dashboard ([PageKey.GLANCE]) never makes room for another page.
 *
 * Nothing here throws. A page that cannot be read counts as one never opened, and one that can
 * never be read again is deleted.
 */
class PageStore(
    private val dir: File,
    private val wrap: KeyWrap,
    private val clock: () -> Long,
    private val maxPages: Int = 60,
    private val maxBytes: Long = 20L * 1024 * 1024,
    /** Where versions from before the app had pages kept today's dashboard, for the first run after an update. */
    private val older: GlanceStore? = null,
) {

    /** A stored page: the body as the server sent it, and what the next read of it needs. */
    data class Kept(val json: String, val etag: String?, val fetchedAtMs: Long)

    @Synchronized
    fun load(owner: Owner, key: PageKey): Kept? =
        if (key == PageKey.GLANCE) read(owner, key)?.also { older?.delete() } ?: takeOver(owner) else read(owner, key)

    private fun read(owner: Owner, key: PageKey): Kept? {
        val file = fileOf(owner, key)
        return try {
            if (!file.exists()) return null
            val kept = readRecord(Seal.open(PURPOSE, wrap, file.readBytes()).plain, owner, key)
            touch(file)
            kept
        } catch (e: KeyLost) {
            file.delete()
            null
        } catch (e: JSONException) {
            file.delete()
            null
        } catch (e: Exception) {
            // A Keystore that is busy, or a disk that is: the page may well open the next time.
            null
        }
    }

    /**
     * Today's dashboard as an older version kept it, once: it becomes a page like any other, and
     * the old file goes. When it cannot be saved here it stays where it was, and is shown all the same.
     */
    private fun takeOver(owner: Owner): Kept? {
        val old = older?.load(owner.server, owner.personId) ?: return null
        return Kept(old.json, old.etag, old.fetchedAtMs).also { if (save(owner, PageKey.GLANCE, it)) older?.delete() }
    }

    /**
     * Replaces the page, and makes room for it. False when it could not be kept, which costs only
     * the instant open; a copy stored before then stays as it was.
     */
    @Synchronized
    fun save(owner: Owner, key: PageKey, page: Kept): Boolean {
        val file = fileOf(owner, key)
        val next = File(file.path + UNFINISHED)
        return try {
            val sealed = Seal.create(PURPOSE, wrap).seal(record(owner, key, page))
            if (sealed.size > maxBytes) return false
            dir.mkdirs()
            FileOutputStream(next).use {
                it.write(sealed)
                it.fd.sync()
            }
            Files.move(next.toPath(), file.toPath(), REPLACE_EXISTING, ATOMIC_MOVE)
            touch(file)
            makeRoom(saved = file, glance = fileOf(owner, PageKey.GLANCE))
            file.exists()
        } catch (e: Exception) {
            next.delete()
            false
        }
    }

    /** Forgets one page: the server says there is no such page any more, or its body is no use. */
    @Synchronized
    internal fun delete(owner: Owner, key: PageKey) {
        fileOf(owner, key).delete()
    }

    /** Forgets every page of everybody: signing out, or somebody else signing in. */
    @Synchronized
    fun clear() {
        dir.listFiles()?.forEach { it.delete() }
    }

    /** Deletes the page used longest ago until the rest fits; the one just [saved] goes last. */
    private fun makeRoom(saved: File, glance: File) {
        val files = dir.listFiles().orEmpty().toList()
        // Left by a write the process did not live to finish; no other write is under way.
        files.filter { it.name.endsWith(UNFINISHED) }.forEach { it.delete() }

        class Page(val file: File, val bytes: Long, val usedAt: Long)
        val pages = files.filterNot { it.name.endsWith(UNFINISHED) }.map { Page(it, it.length(), it.lastModified()) }
        var count = pages.size
        var bytes = pages.sumOf { it.bytes }
        // Not by time alone: with the phone's clock set back, the newest page would look the oldest.
        for (page in pages.sortedWith(compareBy({ it.file == saved }, { it.usedAt }))) {
            if (count <= maxPages && bytes <= maxBytes) return
            if (page.file == glance || !page.file.delete()) continue
            count--
            bytes -= page.bytes
        }
    }

    private fun touch(file: File) {
        // Only the order of making room depends on it, so a disk that refuses is no reason to fail.
        runCatching { Files.setLastModifiedTime(file.toPath(), FileTime.fromMillis(clock())) }
    }

    private fun fileOf(owner: Owner, key: PageKey): File {
        val id = listOf(owner.server, owner.personId, key.path).joinToString("\n")
        val hash = MessageDigest.getInstance("SHA-256").digest(id.toByteArray())
        return File(dir, hash.joinToString("") { "%02x".format(Locale.ROOT, it) })
    }

    private fun record(owner: Owner, key: PageKey, page: Kept): ByteArray = JSONObject()
        .put("server", owner.server)
        .put("personId", owner.personId)
        .put("path", key.path)
        .put("etag", page.etag ?: JSONObject.NULL)
        .put("fetchedAtMs", page.fetchedAtMs)
        .put("json", page.json)
        .toString().toByteArray()

    /** The page in [bytes]. A record that is not this page of this owner is as broken as one that does not parse. */
    private fun readRecord(bytes: ByteArray, owner: Owner, key: PageKey): Kept {
        val record = JSONObject(String(bytes, Charsets.UTF_8))
        if (record.getString("server") != owner.server || record.getString("personId") != owner.personId ||
            record.getString("path") != key.path
        ) {
            throw JSONException("another page's record")
        }
        return Kept(
            json = record.getString("json"),
            etag = if (record.isNull("etag")) null else record.getString("etag"),
            fetchedAtMs = record.getLong("fetchedAtMs"),
        )
    }

    companion object {
        private const val PURPOSE = "page"
        private const val UNFINISHED = ".new"

        private var app: PageStore? = null

        /**
         * The app's store. One for the whole process, so a sign-out that clears it and a page being
         * saved wait for each other. In noBackupFilesDir: it is health data, and the key would not
         * travel with a backup anyway.
         */
        @Synchronized
        fun of(context: Context): PageStore = app ?: PageStore(
            File(context.applicationContext.noBackupFilesDir, "pages"), KeystoreWrap, System::currentTimeMillis,
            older = GlanceStore.encrypted(context),
        ).also { app = it }
    }
}
