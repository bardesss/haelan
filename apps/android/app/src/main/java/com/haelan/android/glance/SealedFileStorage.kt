package com.haelan.android.glance

import com.haelan.android.KeyWrap
import com.haelan.android.Seal
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/**
 * The glance's record in one encrypted file. A write goes to a file beside it that then takes its
 * place, so a write cut short leaves the record before it.
 *
 * No plaintext fallback, unlike the session: a Keystore that fails makes every call here throw,
 * which [GlanceStore.load] and [GlanceStore.save] read as "nothing kept", so an update only loses
 * the dashboard it would have opened on.
 */
internal class SealedFileStorage(private val file: File, private val wrap: KeyWrap) : GlanceStore.Storage {

    private val next = File(file.path + ".new")

    override fun read(): ByteArray? = if (file.exists()) Seal.open(PURPOSE, wrap, file.readBytes()).plain else null

    override fun write(bytes: ByteArray) {
        val sealed = Seal.create(PURPOSE, wrap).seal(bytes)
        FileOutputStream(next).use {
            it.write(sealed)
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), REPLACE_EXISTING, ATOMIC_MOVE)
    }

    override fun delete() {
        next.delete()
        file.delete()
    }

    private companion object {
        const val PURPOSE = "glance"
    }
}
