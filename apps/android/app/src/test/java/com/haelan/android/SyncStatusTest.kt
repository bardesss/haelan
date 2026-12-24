package com.haelan.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The timestamps shown per row, pinned where a JVM test can reach them: the keys the
 * screen and the worker share, the day count that says a gap is a gap, and the skip kept beside
 * the timestamp.
 */
class SyncStatusTest {

    @Test
    fun `each toggle keeps its own timestamp under its own key`() {
        assertEquals("last_sync_steps", SyncStatus.lastKey("steps"))
        assertEquals("last_sync_sleep", SyncStatus.lastKey("sleep"))
    }

    @Test
    fun `the empty flag lives beside the timestamp and never on a toggle key`() {
        assertEquals("last_sync_empty_steps", SyncStatus.emptyKey("steps"))
        for (key in SyncTypes.KEYS) {
            assertFalse(SyncStatus.lastKey(key) == "sync_$key")
            assertFalse(SyncStatus.emptyKey(key) == "sync_$key")
            assertFalse(SyncStatus.lastKey(key) == SyncStatus.emptyKey(key))
        }
    }

    @Test
    fun `no two values of any type share a key`() {
        val names = SyncTypes.KEYS.flatMap {
            listOf("sync_$it", SyncStatus.lastKey(it), SyncStatus.emptyKey(it), SyncStatus.skippedWhyKey(it), SyncStatus.skippedAtKey(it))
        } + SessionStore.STRING_KEYS
        assertEquals(names.size, names.toSet().size)
    }

    @Test
    fun `a skip leaves the last run as it was`() {
        val prefs = MemoryPreferences()
        SyncStatus.finished(prefs, "lean_mass", 500L, empty = true)
        SyncStatus.skipped(prefs, "lean_mass", SyncEngine.Skip.OLD_INSTANCE, 1_000L)
        assertEquals(500L, prefs.getLong(SyncStatus.lastKey("lean_mass"), 0L))
        assertTrue(prefs.getBoolean(SyncStatus.emptyKey("lean_mass"), false))
        assertEquals(SyncStatus.Skipped(SyncEngine.Skip.OLD_INSTANCE, 1_000L), SyncStatus.skipOf(prefs, "lean_mass"))
        assertEquals("one edit each", 2, prefs.applies)
    }

    @Test
    fun `a first skip claims no run`() {
        val prefs = MemoryPreferences()
        SyncStatus.skipped(prefs, "lean_mass", SyncEngine.Skip.NO_PERMISSION, 1_000L)
        assertFalse(prefs.contains(SyncStatus.lastKey("lean_mass")))
        assertFalse(prefs.contains(SyncStatus.emptyKey("lean_mass")))
    }

    @Test
    fun `a send, an empty read and a failure each clear that type's skip`() {
        val clearing = mapOf(
            "sent" to { prefs: MemoryPreferences -> SyncStatus.finished(prefs, "lean_mass", 2_000L, empty = false) },
            "empty" to { prefs: MemoryPreferences -> SyncStatus.finished(prefs, "lean_mass", 2_000L, empty = true) },
            "failed" to { prefs: MemoryPreferences -> SyncStatus.failed(prefs, "lean_mass") },
        )
        for ((name, clear) in clearing) {
            val prefs = MemoryPreferences()
            SyncStatus.finished(prefs, "lean_mass", 500L, empty = false)
            SyncStatus.skipped(prefs, "lean_mass", SyncEngine.Skip.NO_PERMISSION, 1_000L)
            SyncStatus.skipped(prefs, "bone_mass", SyncEngine.Skip.NO_PERMISSION, 1_000L)
            clear(prefs)
            assertFalse(name, prefs.contains(SyncStatus.skippedWhyKey("lean_mass")))
            assertFalse(name, prefs.contains(SyncStatus.skippedAtKey("lean_mass")))
            assertEquals(name, setOf("bone_mass"), SyncStatus.skips(prefs).keys)
            assertEquals(name, if (name == "failed") 500L else 2_000L, prefs.getLong(SyncStatus.lastKey("lean_mass"), 0L))
            assertEquals(name, name == "empty", prefs.getBoolean(SyncStatus.emptyKey("lean_mass"), false))
            assertEquals("$name: one edit", 4, prefs.applies)
        }
    }

    @Test
    fun `a type that synced since its skip is not among the skips`() {
        fun skipsAfter(lastMs: Long): Set<String> {
            val prefs = MemoryPreferences()
            SyncStatus.finished(prefs, "lean_mass", lastMs, empty = false)
            SyncStatus.skipped(prefs, "lean_mass", SyncEngine.Skip.NO_PERMISSION, 1_000L)
            return SyncStatus.skips(prefs).keys
        }
        assertEquals("synced before", setOf("lean_mass"), skipsAfter(999L))
        assertEquals("the same time", setOf("lean_mass"), skipsAfter(1_000L))
        assertEquals("synced since", emptySet<String>(), skipsAfter(1_001L))
    }

    @Test
    fun `a skip that does not read back whole is none`() {
        val why = SyncStatus.skippedWhyKey("lean_mass")
        val at = SyncStatus.skippedAtKey("lean_mass")
        assertNull("nothing", SyncStatus.skipOf(MemoryPreferences(), "lean_mass"))
        assertNull("unknown name", SyncStatus.skipOf(MemoryPreferences(mutableMapOf(why to "GONE", at to 1_000L)), "lean_mass"))
        assertNull("no time", SyncStatus.skipOf(MemoryPreferences(mutableMapOf(why to "NO_PERMISSION")), "lean_mass"))
        assertNull("no name", SyncStatus.skipOf(MemoryPreferences(mutableMapOf(at to 1_000L)), "lean_mass"))
    }

    @Test
    fun `the sealed store shows a skip to the next read and to the next start`() {
        val file = MemoryPreferences()
        val wrap = SoftwareWrap()
        val prefs = SealedPreferences.create(file, wrap, emptyMap())
        val skip = SyncStatus.Skipped(SyncEngine.Skip.NO_PERMISSION, 1_000L)
        SyncStatus.skipped(prefs, "lean_mass", skip.why, skip.atMs)
        assertEquals(skip, SyncStatus.skipOf(prefs, "lean_mass"))
        assertEquals(skip, SyncStatus.skipOf(SealedPreferences.open(MemoryPreferences(file.values), wrap), "lean_mass"))
    }

    /** The last run that counts for [keys], over what [write] stored. */
    private fun lastRun(vararg keys: String, write: (MemoryPreferences) -> Unit): Long {
        val prefs = MemoryPreferences()
        write(prefs)
        return SyncStatus.lastRunMs(prefs, keys.toList())
    }

    @Test
    fun `without a skip the newest run counts, and nothing stored is zero`() {
        assertEquals(0L, lastRun("lean_mass", "weight") {})
        assertEquals(0L, lastRun {})
        assertEquals(700L, lastRun("lean_mass", "weight", "steps") {
            SyncStatus.finished(it, "lean_mass", 700L, empty = true)
            SyncStatus.finished(it, "weight", 500L, empty = false)
        })
    }

    @Test
    fun `skips count when every type has one, by the oldest`() {
        val skipBoth = { prefs: MemoryPreferences ->
            SyncStatus.skipped(prefs, "lean_mass", SyncEngine.Skip.NO_PERMISSION, 2_000L)
            SyncStatus.skipped(prefs, "bone_mass", SyncEngine.Skip.OLD_INSTANCE, 1_000L)
        }
        assertEquals(1_000L, lastRun("lean_mass", "bone_mass", write = skipBoth))
        assertEquals("one type without a skip", 0L, lastRun("lean_mass", "bone_mass", "weight", write = skipBoth))
        assertEquals("one that failed since", 0L, lastRun("lean_mass", "bone_mass") {
            skipBoth(it)
            SyncStatus.failed(it, "bone_mass")
        })
    }

    @Test
    fun `a real sync later than the skips wins`() {
        assertEquals(1_500L, lastRun("lean_mass", "bone_mass") {
            SyncStatus.finished(it, "lean_mass", 1_500L, empty = false)
            SyncStatus.skipped(it, "lean_mass", SyncEngine.Skip.NO_PERMISSION, 2_000L)
            SyncStatus.skipped(it, "bone_mass", SyncEngine.Skip.NO_PERMISSION, 1_000L)
        })
    }

    @Test
    fun `the day count is whole days with no partial day rounded up`() {
        val now = 1_756_000_000_000L
        val day = 24L * 60L * 60L * 1000L
        assertEquals(0L, SyncStatus.daysSince(now, now))
        assertEquals(0L, SyncStatus.daysSince(now - (day - 1), now))
        assertEquals(1L, SyncStatus.daysSince(now - day, now))
        assertEquals(2L, SyncStatus.daysSince(now - (2 * day + 1), now))
    }

    @Test
    fun `a clock that moved backwards is not a gap`() {
        assertEquals(0L, SyncStatus.daysSince(2000L, 1000L))
    }

    @Test
    fun `never synced is stale and today is not`() {
        val now = 1_756_000_000_000L
        assertTrue(SyncStatus.isStale(null, now))
        assertTrue(SyncStatus.isStale(0L, now))
        assertFalse(SyncStatus.isStale(now, now))
    }

    @Test
    fun `a run from yesterday is stale and one from an hour ago is not`() {
        val now = 1_756_000_000_000L
        val day = 24L * 60L * 60L * 1000L
        assertTrue(SyncStatus.isStale(now - day, now))
        assertFalse(SyncStatus.isStale(now - 60L * 60L * 1000L, now))
    }

    @Test
    fun `the absolute time names day month and hour`() {
        val zone = java.time.ZoneId.of("Europe/Rome")
        val at = java.time.Instant.parse("2026-09-14T10:00:00Z").toEpochMilli()
        assertEquals("14 Sep 12:00", SyncStatus.formatAt(at, zone))
    }
}
