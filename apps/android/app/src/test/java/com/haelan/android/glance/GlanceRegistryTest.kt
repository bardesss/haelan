package com.haelan.android.glance

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What is open, and the sign-out that closes it before it deletes what is stored. The stand-ins
 * record their close into one log, so the order is what is read.
 */
class GlanceRegistryTest {

    private val log = mutableListOf<String>()

    private inner class Loader(val name: String) : AutoCloseable {
        var closed = false
        override fun close() {
            closed = true
            log += "close $name"
        }
    }

    @Test
    fun `closing the newer of two screens leaves the older for the sign-out to close`() {
        val registry = GlanceRegistry()
        val older = registry.register(Loader("older"))
        val newer = registry.register(Loader("newer"))

        registry.close(newer)
        assertTrue(newer.closed)
        assertFalse(older.closed)
        assertEquals(1, registry.size)

        registry.closeAll()
        assertTrue("the older one was left running", older.closed)
        assertEquals(0, registry.size)
    }

    @Test
    fun `a loader closed by the sign-out is closed again harmlessly when its screen goes`() {
        val registry = GlanceRegistry()
        val loader = registry.register(Loader("one"))
        registry.closeAll()
        registry.close(loader)
        assertEquals(0, registry.size)
    }

    @Test
    fun `the sign-out closes every loader before it clears the pages and deletes the store`() {
        val registry = GlanceRegistry()
        registry.register(Loader("a"))
        registry.register(Loader("b"))

        forgetGlances(registry, clearPages = { log += "clear pages" }) { log += "delete" }

        assertEquals(listOf("close a", "close b", "clear pages", "delete"), log)
    }

    @Test
    fun `pages that cannot be cleared do not keep the glance on the phone`() {
        runCatching { forgetGlances(GlanceRegistry(), clearPages = { error("the disk is busy") }) { log += "delete" } }

        assertEquals(listOf("delete"), log)
    }
}
