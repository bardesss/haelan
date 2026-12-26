package com.haelan.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A session the server refused, met by a sync that may have outlived it. */
class SessionEndTest {

    private val prefs = MemoryPreferences()

    private fun signIn(person: String, cookie: String) = SessionStore.saveSession(prefs, "https://h.example", "sam", person, cookie)

    @Test
    fun `its own session is forgotten, and the server and name are kept for sign-in`() {
        signIn("p1", "cookie-1")
        assertTrue(SessionStore.endSession(prefs, "cookie-1"))
        assertNull(SessionStore.loadSession(prefs))
        assertEquals("https://h.example" to "sam", SessionStore.serverAndUsername(prefs))
        assertTrue("already gone", SessionStore.endSession(prefs, "cookie-1"))
    }

    @Test
    fun `somebody who signed in since stays signed in`() {
        signIn("p2", "cookie-2")
        assertFalse(SessionStore.endSession(prefs, "cookie-1"))
        assertEquals("p2", SessionStore.loadSession(prefs)?.personId)
    }
}
