package com.haelan.android

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import kotlin.concurrent.thread

/** Preferences like the platform's to every caller, and one unreadable record on the disk. */
class SealedPreferencesTest {

    private val wrap = SoftwareWrap()
    private val file = MemoryPreferences()
    private val prefs = SealedPreferences.create(file, wrap, emptyMap())

    private fun reopened() = SealedPreferences.open(MemoryPreferences(file.values), wrap)

    private fun fill(edit: SharedPreferences.Editor) = edit
        .putString("text", "é \" \\ \n 🙂")
        .putString("empty", "")
        .putStringSet("set", mutableSetOf("a", "b"))
        .putStringSet("no_items", mutableSetOf())
        .putInt("int", Int.MIN_VALUE)
        .putLong("long", Long.MAX_VALUE)
        .putFloat("float", 0.1f)
        .putBoolean("yes", true)

    @Test
    fun `every type comes back after a restart`() {
        assertTrue(fill(prefs.edit()).commit())
        for (read in listOf<SharedPreferences>(prefs, reopened())) {
            assertEquals("é \" \\ \n 🙂", read.getString("text", null))
            assertEquals("", read.getString("empty", null))
            assertEquals(setOf("a", "b"), read.getStringSet("set", null))
            assertEquals(emptySet<String>(), read.getStringSet("no_items", null))
            assertEquals(Int.MIN_VALUE, read.getInt("int", 0))
            assertEquals(Long.MAX_VALUE, read.getLong("long", 0))
            assertEquals(0.1f, read.getFloat("float", 0f), 0f)
            assertTrue(read.getBoolean("yes", false))
            assertEquals(8, read.all.size)
        }
    }

    @Test
    fun `neither names nor values can be read in the file`() {
        prefs.edit().putString("cookie", "secret-value").apply()
        val onDisk = file.values.toString()
        assertFalse(onDisk.contains("cookie"))
        assertFalse(onDisk.contains("secret-value"))
        assertEquals(1, file.values.size)
    }

    @Test
    fun `a missing key and a key of another type answer the default`() {
        prefs.edit().putString("a", "1").apply()
        assertEquals(5, prefs.getInt("a", 5))
        assertEquals("d", prefs.getString("b", "d"))
        assertFalse(prefs.contains("b"))
        assertTrue(prefs.contains("a"))
    }

    @Test
    fun `remove, a null string and clear take values away, and clear goes before the puts beside it`() {
        prefs.edit().putString("a", "1").putString("b", "2").putString("c", "3").apply()
        prefs.edit().remove("a").putString("b", null).apply()
        assertEquals(setOf("c"), prefs.all.keys)
        prefs.edit().putString("d", "4").clear().apply()
        assertEquals(setOf("d"), prefs.all.keys)
        assertEquals(setOf("d"), reopened().all.keys)
    }

    @Test
    fun `apply and commit pass through, and commit says whether it reached the disk`() {
        val before = file.commits
        prefs.edit().putString("a", "1").apply()
        assertEquals(before, file.commits)
        assertTrue(prefs.edit().putString("a", "2").commit())
        assertEquals(before + 1, file.commits)
        file.commitsLand = false
        assertFalse(prefs.edit().putString("a", "3").commit())
    }

    @Test
    fun `nothing is written until the editor is told to`() {
        prefs.edit().putString("a", "1")
        assertNull(prefs.getString("a", null))
    }

    @Test
    fun `a set handed in or out can be changed without changing what is stored`() {
        val given = mutableSetOf("a")
        prefs.edit().putStringSet("set", given).apply()
        given += "b"
        prefs.getStringSet("set", null)!! += "c"
        assertEquals(setOf("a"), prefs.getStringSet("set", null))
    }

    @Test
    fun `a listener hears each written key once, on the writer's thread, after the value is there`() {
        val heard = mutableListOf<Triple<String?, Thread, Any?>>()
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { from, key ->
            heard += Triple(key, Thread.currentThread(), from.all[key])
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        val writer = thread { prefs.edit().putLong("last", 7L).putBoolean("empty", false).apply() }
        writer.join()
        assertEquals(listOf("last", "empty"), heard.map { it.first })
        assertEquals(listOf<Any?>(7L, false), heard.map { it.third })
        heard.forEach { assertSame(writer, it.second) }

        heard.clear()
        prefs.edit().putLong("last", 7L).commit()
        assertEquals("a value written again is still a write", listOf("last"), heard.map { it.first })

        heard.clear()
        prefs.unregisterOnSharedPreferenceChangeListener(listener)
        prefs.edit().putLong("last", 8L).apply()
        assertTrue(heard.isEmpty())
    }

    @Test
    fun `a listener may write in turn`() {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { from, key ->
            if (key == "a") from.edit().putString("b", "from a").apply()
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        prefs.edit().putString("a", "1").apply()
        assertEquals("from a", prefs.getString("b", null))
    }

    @Test
    fun `writes from several threads are all kept`() {
        (0 until 8).map { writer ->
            thread { repeat(50) { prefs.edit().putInt("$writer-$it", it).apply() } }
        }.forEach { it.join() }
        assertEquals(400, prefs.all.size)
        assertEquals(prefs.all, reopened().all)
    }

    @Test
    fun `a store that did not reach the disk is not a store`() {
        val full = MemoryPreferences().apply { commitsLand = false }
        assertThrows(IOException::class.java) { SealedPreferences.create(full, wrap, mapOf("a" to "1")) }
        assertFalse(SealedPreferences.exists(full))
    }

    @Test
    fun `a record that is not one is lost`() {
        val name = file.values.keys.single()
        file.values[name] = "%%% not a record"
        assertTrue(SealedPreferences.exists(file))
        assertThrows(KeyLost::class.java) { reopened() }
    }
}
