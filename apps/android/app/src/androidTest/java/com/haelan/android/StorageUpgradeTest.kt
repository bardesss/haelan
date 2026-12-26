// Writes the old files with the deprecated library itself, which is the point: no imitation of its
// format can show that a phone's own file is read.
@file:Suppress("DEPRECATION")

package com.haelan.android

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedFile
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import androidx.test.platform.app.InstrumentationRegistry
import com.haelan.android.glance.SealedFileStorage
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore
import java.util.concurrent.Callable
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors

/** The update from the old storage, on a real Keystore and over files the real old library wrote. */
@RunWith(org.junit.runners.Parameterized::class)
class StorageUpgradeTest(@Suppress("unused") private val round: Int) {
    companion object {
        @JvmStatic
        @org.junit.runners.Parameterized.Parameters
        fun rounds(): List<Array<Any>> = (1..15).map { arrayOf<Any>(it) }
    }


    @get:Rule
    val failures = FailurePicture()

    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
    private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val session = SessionStore.Session("https://h.example", "p1", "cookie-1", "sam")
    private val glanceFile = File(context.noBackupFilesDir, "test.sealed")

    @Before
    @After
    fun clean() {
        listOf(SessionStore.FILE_SEALED, SessionStore.FILE_PLAIN, LegacyStore.FILE, LegacyStore.GLANCE_KEYS)
            .forEach(context::deleteSharedPreferences)
        listOf(KeystoreWrap.ALIAS, MasterKey.DEFAULT_MASTER_KEY_ALIAS).forEach(keyStore::deleteEntry)
        File(context.noBackupFilesDir, LegacyStore.GLANCE_FILE).delete()
        glanceFile.delete()
    }

    private fun masterKey() = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()

    private fun raw(name: String): SharedPreferences = context.getSharedPreferences(name, Context.MODE_PRIVATE)

    /** What app version 0.12.0 leaves on a phone that is signed in and has synced. */
    private fun oldPhone(): SharedPreferences {
        val prefs = EncryptedSharedPreferences.create(
            context,
            LegacyStore.FILE,
            masterKey(),
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        SessionStore.saveSession(prefs, session.server, session.username, session.personId, session.cookie)
        prefs.edit()
            .putBoolean("sync_steps", false)
            .putLong(SyncStatus.lastKey("steps"), 9L)
            .putStringSet("routes", mutableSetOf("r1", "r2"))
            .putStringSet("no_routes", mutableSetOf())
            .commit()
        EncryptedFile.Builder(
            context,
            File(context.noBackupFilesDir, LegacyStore.GLANCE_FILE),
            masterKey(),
            EncryptedFile.FileEncryptionScheme.AES256_GCM_HKDF_4KB,
        ).build().openFileOutput().use { it.write("a day".toByteArray()) }
        return prefs
    }

    private fun nothingOldIsLeft() {
        assertTrue(raw(LegacyStore.FILE).all.isEmpty())
        assertTrue(raw(LegacyStore.GLANCE_KEYS).all.isEmpty())
        assertFalse(File(context.noBackupFilesDir, LegacyStore.GLANCE_FILE).exists())
        assertFalse(keyStore.containsAlias(MasterKey.DEFAULT_MASTER_KEY_ALIAS))
    }

    @Test
    fun anUpdateKeepsTheSignInAndEverythingElse() {
        val before = oldPhone().all.toMap()
        val opened = SessionStore.open(context)
        assertFalse(opened.insecure)
        assertEquals(before, opened.prefs.all)
        assertEquals(session, SessionStore.loadSession(opened.prefs))
        nothingOldIsLeft()

        val next = SessionStore.open(context)
        assertFalse(next.insecure)
        assertEquals(before, next.prefs.all)
        assertFalse(raw(SessionStore.FILE_SEALED).all.toString().contains("cookie"))
        assertTrue(raw(SessionStore.FILE_PLAIN).all.isEmpty())
    }

    @Test
    fun anOldFileWhoseKeyIsGoneAsksForOneSignInAndThenWorks() {
        oldPhone()
        keyStore.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
        val opened = SessionStore.open(context)
        assertFalse(opened.insecure)
        assertNull(SessionStore.loadSession(opened.prefs))
        nothingOldIsLeft()
        SessionStore.saveSession(opened.prefs, session.server, session.username, session.personId, session.cookie)
        assertEquals(session, SessionStore.loadSession(SessionStore.open(context).prefs))
    }

    @Test
    fun oneDamagedValueInTheOldFileDoesNotTakeTheSignInAlong() {
        val old = oldPhone()
        val names = raw(LegacyStore.FILE).all.keys.toSet()
        old.edit().putString("other", "x").commit()
        val other = (raw(LegacyStore.FILE).all.keys - names).single()
        raw(LegacyStore.FILE).edit().putString(other, "AAAA").commit()

        val opened = SessionStore.open(context)
        assertEquals(session, SessionStore.loadSession(opened.prefs))
        assertFalse(opened.prefs.getBoolean("sync_steps", true))
        assertEquals(9L, opened.prefs.getLong(SyncStatus.lastKey("steps"), 0L))
        nothingOldIsLeft()
    }

    @Test
    fun aStoreWhoseKeyIsGoneStartsEmptyAndWorksAgain() {
        SessionStore.saveSession(SessionStore.open(context).prefs, session.server, session.username, session.personId, session.cookie)
        keyStore.deleteEntry(KeystoreWrap.ALIAS)
        val opened = SessionStore.open(context)
        assertFalse(opened.insecure)
        assertTrue(opened.prefs.all.isEmpty())
    }

    @Test
    fun everybodyAskingFirstAtTheSameMomentGetsOneStoreAndOneKey() {
        val threads = 8
        val pool = Executors.newFixedThreadPool(threads)
        val together = CyclicBarrier(threads)
        val glance = SealedFileStorage(glanceFile, KeystoreWrap)
        val answers = (0 until threads).map { number ->
            pool.submit(Callable {
                together.await()
                // The glance is written while the session's store is made: both want the same new key.
                if (number == 0) glance.write("a day".toByteArray())
                SessionStore.prefs(context)
            })
        }.map { it.get() }
        pool.shutdown()
        answers.forEach { assertSame(answers.first(), it) }
        assertArrayEquals("a day".toByteArray(), glance.read())
        assertFalse(SessionStore.open(context).insecure)
    }
}
