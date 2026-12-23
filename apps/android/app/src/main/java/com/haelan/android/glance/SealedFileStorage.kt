package com.haelan.android.glance

import com.haelan.android.KeyWrap
import java.io.File

internal class SealedFileStorage(private val file: File, private val wrap: KeyWrap) : GlanceStore.Storage {
    override fun read(): ByteArray? = TODO()
    override fun write(bytes: ByteArray): Unit = TODO()
    override fun delete(): Unit = TODO()
}
