package com.haelan.android

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The one-time move out of the old encrypted file, stopped and broken at every step. Each [start]
 * is a start of the app over what the last one left on the disk.
 */
class StoreMoveTest {

    private val session = SessionStore.Session("https://h.example", "p1", "cookie-1", "sam")

    private class Old(val disk: MemoryPreferences) : OldStore {
        var passing = 0
        var lost = false
        var endAtDelete = false
        var reads = 0

        private fun check() {
            if (lost) throw KeyLost("no such key")
            if (passing > 0) {
                passing--
                throw IllegalStateException("Keystore is busy")
            }
        }

        override fun exists() = disk.values.isNotEmpty()
        override fun readAll(): Map<String, Any> {
            reads++
            check()
            return disk.values.toMap()
        }
        override fun open(): SharedPreferences {
            check()
            return disk
        }
        override fun delete() {
            if (endAtDelete) throw ProcessEnded()
            disk.values.clear()
        }
    }

    private val file = MemoryPreferences()
    private val wrap = SoftwareWrap()
    private val old = Old(MemoryPreferences())
    private val plain = MemoryPreferences()

    private fun start() = openStore(file, wrap, old, plain)

    private fun signIn(prefs: SharedPreferences, session: SessionStore.Session = this.session) =
        SessionStore.saveSession(prefs, session.server, session.username, session.personId, session.cookie)

    private fun oldPhone() {
        signIn(old.disk)
        old.disk.edit().putBoolean("sync_steps", false).putLong("last_steps", 9L)
            .putStringSet("routes", mutableSetOf("r1")).apply()
    }

    @Test
    fun `an update moves everything over, keeps the sign-in and removes the old file`() {
        oldPhone()
        val before = old.disk.all.toMap()
        val opened = start()
        assertFalse(opened.insecure)
        assertEquals(before, opened.prefs.all)
        assertEquals(session, SessionStore.loadSession(opened.prefs))
        assertFalse(old.exists())
        assertTrue(plain.values.isEmpty())
        assertEquals(before, start().prefs.all)
    }

    @Test
    fun `a new phone starts empty and encrypted, without touching the old library`() {
        val opened = start()
        assertFalse(opened.insecure)
        assertTrue(opened.prefs.all.isEmpty())
        assertEquals(0, old.reads)
    }

    @Test
    fun `stopped before the new file is on the disk, the move runs again`() {
        oldPhone()
        file.beforeCommit = { throw ProcessEnded() }
        assertThrows(ProcessEnded::class.java) { start() }
        assertTrue(old.exists())
        file.beforeCommit = {}
        assertEquals(session, SessionStore.loadSession(start().prefs))
        assertFalse(old.exists())
    }

    @Test
    fun `stopped before the old file is gone, the new one wins and the old one goes next time`() {
        oldPhone()
        old.endAtDelete = true
        assertThrows(ProcessEnded::class.java) { start() }
        old.endAtDelete = false
        old.disk.values["cookie"] = "stale"
        assertEquals(session, SessionStore.loadSession(start().prefs))
        assertFalse(old.exists())
        assertEquals("the old file was read once, by the first start", 1, old.reads)
    }

    @Test
    fun `a full disk leaves the old file in use, and the next start moves it`() {
        oldPhone()
        file.commitsLand = false
        val opened = start()
        assertFalse(opened.insecure)
        assertEquals(session, SessionStore.loadSession(opened.prefs))
        assertTrue(old.exists())
        opened.prefs.edit().putLong("last_steps", 10L).apply()

        file.commitsLand = true
        val next = start().prefs
        assertEquals(session, SessionStore.loadSession(next))
        assertEquals(10L, next.getLong("last_steps", 0))
        assertFalse(old.exists())
    }

    @Test
    fun `a new key that cannot be made leaves the old file in use`() {
        oldPhone()
        wrap.failures = 100
        val opened = start()
        assertFalse(opened.insecure)
        assertEquals(session, SessionStore.loadSession(opened.prefs))
        assertTrue(old.exists())
    }

    @Test
    fun `a new file that cannot be read back is taken away, so a sign-out on the old one holds`() {
        oldPhone()
        wrap.unwrapFailures = 100
        val opened = start()
        assertFalse(opened.insecure)
        assertFalse("it would win over the old file at the next start", SealedPreferences.exists(file))
        SessionStore.clearSession(opened.prefs)

        wrap.unwrapFailures = 0
        assertNull(SessionStore.loadSession(start().prefs))
    }

    @Test
    fun `a new file that can be neither read back nor taken away keeps the old one out of use`() {
        oldPhone()
        wrap.unwrapFailures = 100
        // The first write lands and nothing after it does.
        file.beforeCommit = { file.commitsLand = file.commits == 0 }
        val fallback = start()
        assertTrue(fallback.insecure)
        signIn(fallback.prefs, session.copy(cookie = "cookie-2"))
        SessionStore.clearSession(fallback.prefs)

        file.beforeCommit = {}
        file.commitsLand = true
        wrap.unwrapFailures = 0
        assertNull(SessionStore.loadSession(start().prefs))
    }

    @Test
    fun `an old file that fails twice and then opens is moved in the same start`() {
        oldPhone()
        old.passing = 2
        assertEquals(session, SessionStore.loadSession(start().prefs))
    }

    @Test
    fun `an old file that keeps failing is kept, and moved by the start that can read it`() {
        oldPhone()
        old.passing = 100
        val opened = start()
        assertTrue(opened.insecure)
        assertNull(SessionStore.loadSession(opened.prefs))
        assertTrue(old.exists())
        old.passing = 0
        assertEquals(session, SessionStore.loadSession(start().prefs))
    }

    @Test
    fun `an old file whose key is gone starts empty, once`() {
        oldPhone()
        old.lost = true
        val opened = start()
        assertFalse(opened.insecure)
        assertTrue(opened.prefs.all.isEmpty())
        assertFalse(old.exists())
    }

    @Test
    fun `a new file that fails for a moment is kept`() {
        signIn(start().prefs)
        wrap.failures = 100
        assertTrue(start().insecure)
        wrap.failures = 0
        val opened = start()
        assertFalse(opened.insecure)
        assertEquals(session, SessionStore.loadSession(opened.prefs))
    }

    @Test
    fun `a new file whose key is gone starts empty`() {
        signIn(start().prefs)
        wrap.replaceKey()
        val opened = start()
        assertFalse(opened.insecure)
        assertTrue(opened.prefs.all.isEmpty())
        signIn(opened.prefs)
        assertEquals(session, SessionStore.loadSession(start().prefs))
    }

    @Test
    fun `a phone with no Keystore at all works from the plaintext file and says so`() {
        wrap.failures = Int.MAX_VALUE
        val opened = start()
        assertTrue(opened.insecure)
        signIn(opened.prefs)
        val next = start()
        assertTrue(next.insecure)
        assertEquals(session, SessionStore.loadSession(next.prefs))
    }

    @Test
    fun `what the plaintext file holds moves in, and the file is emptied`() {
        signIn(plain)
        plain.edit().putLong("last_steps", 3L).apply()
        val opened = start()
        assertEquals(session, SessionStore.loadSession(opened.prefs))
        assertEquals(3L, opened.prefs.getLong("last_steps", 0))
        assertTrue(plain.values.isEmpty())
    }

    @Test
    fun `the plaintext file is kept when moving it in did not reach the disk`() {
        start()
        signIn(plain)
        file.commitsLand = false
        start()
        assertEquals(session, SessionStore.loadSession(plain))
    }

    @Test
    fun `signed in and out again on the plaintext file, the earlier session does not come back`() {
        signIn(start().prefs)
        wrap.failures = 100
        val fallback = start().prefs
        signIn(fallback, session.copy(cookie = "cookie-2"))
        SessionStore.clearSession(fallback)
        wrap.failures = 0
        val opened = start().prefs
        assertNull(SessionStore.loadSession(opened))
        assertEquals("https://h.example" to "sam", SessionStore.serverAndUsername(opened))
    }

    @Test
    fun `plaintext values without a sign-in leave the stored sign-in alone`() {
        signIn(start().prefs)
        plain.edit().putBoolean("sync_steps", false).apply()
        val opened = start().prefs
        assertEquals(session, SessionStore.loadSession(opened))
        assertFalse(opened.getBoolean("sync_steps", true))
    }

    @Test
    fun `an old file that never opens again gives way once somebody has signed in anew`() {
        oldPhone()
        old.passing = Int.MAX_VALUE
        val again = session.copy(cookie = "cookie-2")
        signIn(start().prefs, again)
        val opened = start()
        assertFalse("the phone would stay on plaintext for good", opened.insecure)
        assertEquals(again, SessionStore.loadSession(opened.prefs))
        assertTrue(plain.values.isEmpty())
        assertFalse(old.exists())
    }

    @Test
    fun `one damaged value takes only itself along`() {
        val prefs = MemoryPreferences()
        signIn(prefs)
        prefs.edit().putBoolean("sync_steps", false).putLong("last_steps", 9L).putString("other", "x").apply()
        val damaged = object : SharedPreferences by prefs {
            override fun getAll(): MutableMap<String, *> = throw SecurityException("Could not decrypt value")
            override fun getLong(key: String?, defValue: Long): Long = throw SecurityException("Could not decrypt value")
        }
        val found = readable(damaged, SessionStore.STRING_KEYS, listOf("sync_steps", "sync_none"), listOf("last_steps"))
        assertEquals(SessionStore.SESSION_KEYS.toSet() + "sync_steps", found.keys)
        assertEquals("cookie-1", found["cookie"])
        assertEquals(false, found["sync_steps"])
    }
}
