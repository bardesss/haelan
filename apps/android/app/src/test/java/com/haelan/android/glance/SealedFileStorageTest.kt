package com.haelan.android.glance

import com.haelan.android.SoftwareWrap
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The glance's file on the disk: sealed, replaced whole, and gone when told. */
class SealedFileStorageTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val wrap = SoftwareWrap()
    private val file by lazy { folder.root.resolve("glance.sealed") }
    private val storage by lazy { SealedFileStorage(file, wrap) }

    @Test
    fun `nothing stored reads as nothing`() {
        assertNull(storage.read())
    }

    @Test
    fun `a write reads back, unreadable in the file, with nothing left beside it`() {
        storage.write("resting heart rate".toByteArray())
        storage.write("resting heart rate 58".toByteArray())
        assertArrayEquals("resting heart rate 58".toByteArray(), storage.read())
        assertFalse(file.readText(Charsets.ISO_8859_1).contains("heart"))
        assertEquals(listOf("glance.sealed"), folder.root.list()!!.toList())
    }

    @Test
    fun `a write that fails leaves the record before it`() {
        storage.write("first".toByteArray())
        wrap.failures = 1
        assertThrows(IllegalStateException::class.java) { storage.write("second".toByteArray()) }
        assertArrayEquals("first".toByteArray(), storage.read())
    }

    @Test
    fun `delete removes it, and deleting nothing is fine`() {
        storage.write("a".toByteArray())
        storage.delete()
        assertFalse(file.exists())
        storage.delete()
    }

    @Test
    fun `a glance goes through it whole, and one the key no longer opens is deleted`() {
        val store = GlanceStore(storage)
        assertTrue(store.save("https://h.example", "p1", null, 1L, glanceFixture("today.json")))
        assertNotNull(store.load("https://h.example", "p1"))
        wrap.replaceKey()
        assertNull(store.load("https://h.example", "p1"))
        assertFalse(file.exists())
    }
}
