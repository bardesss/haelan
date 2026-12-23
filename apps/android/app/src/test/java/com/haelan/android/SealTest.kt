package com.haelan.android

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

/** Bytes in, unreadable bytes out, and which failures mean the content is gone for good. */
class SealTest {

    private val wrap = SoftwareWrap()
    private val text = "the session cookie".toByteArray()

    @Test
    fun `what is sealed opens again, and is not readable in between`() {
        val sealed = Seal.create("prefs", wrap).seal(text)
        assertFalse(String(sealed, Charsets.ISO_8859_1).contains("cookie"))
        assertArrayEquals(text, Seal.open("prefs", wrap, sealed).plain)
    }

    @Test
    fun `the same bytes never seal to the same record twice`() {
        val seal = Seal.create("prefs", wrap)
        assertFalse(seal.seal(text).contentEquals(seal.seal(text)))
    }

    @Test
    fun `an opened seal goes on without asking the key again`() {
        val opened = Seal.open("prefs", wrap, Seal.create("prefs", wrap).seal(text))
        assertEquals(1, wrap.unwraps)
        val next = opened.seal.seal("next".toByteArray())
        assertEquals(1, wrap.unwraps)
        assertArrayEquals("next".toByteArray(), Seal.open("prefs", wrap, next).plain)
    }

    @Test
    fun `a record for one purpose does not open for another`() {
        val sealed = Seal.create("glance", wrap).seal(text)
        assertThrows(KeyLost::class.java) { Seal.open("prefs", wrap, sealed) }
    }

    @Test
    fun `another key means lost`() {
        val sealed = Seal.create("prefs", wrap).seal(text)
        wrap.replaceKey()
        assertThrows(KeyLost::class.java) { Seal.open("prefs", wrap, sealed) }
    }

    @Test
    fun `a record cut off anywhere, or with one byte changed anywhere, is lost and never misread`() {
        val sealed = Seal.create("prefs", wrap).seal(text)
        for (length in sealed.indices) {
            assertThrows("cut at $length", KeyLost::class.java) { Seal.open("prefs", wrap, sealed.copyOf(length)) }
        }
        for (at in sealed.indices) {
            val changed = sealed.copyOf().also { it[at] = (it[at].toInt() xor 1).toByte() }
            assertThrows("changed at $at", KeyLost::class.java) { Seal.open("prefs", wrap, changed) }
        }
    }

    @Test
    fun `a Keystore that fails for a moment is not a lost key`() {
        val sealed = Seal.create("prefs", wrap).seal(text)
        wrap.failures = 1
        assertThrows(IllegalStateException::class.java) { Seal.open("prefs", wrap, sealed) }
        assertArrayEquals(text, Seal.open("prefs", wrap, sealed).plain)
    }
}
