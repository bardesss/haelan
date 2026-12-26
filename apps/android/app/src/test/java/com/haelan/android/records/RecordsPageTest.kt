package com.haelan.android.records

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

internal fun recordsFixture(name: String): String =
    checkNotNull(RecordsPageTest::class.java.getResourceAsStream("/records/$name")) { "no fixture $name" }.bufferedReader().use { it.readText() }

/** The page against the bodies the server really sends (apps/server/test/android-records-fixture.test.ts). */
class RecordsPageTest {

    private val page by lazy { RecordsPage.parse(recordsFixture("records.json")) }

    private fun edited(edit: JSONObject.() -> Unit) = RecordsPage.parse(JSONObject(recordsFixture("records.json")).apply(edit).toString())

    @Test
    fun `a workout's record has every figure the page draws`() {
        val climb = page.records.single { it.sport == "run" && it.kind == "most-climb" }
        assertEquals("run-5", climb.sessionId)
        assertEquals("2026-08-25" to 309.0, climb.date to climb.value)
        assertTrue(climb.isNew)
        assertEquals(
            listOf(Mark("2025-08-10", 61.0), Mark("2025-09-14", 84.0), Mark("2025-10-19", 96.0), Mark("2026-08-25", 309.0)),
            climb.history,
        )
        assertEquals(climb, page.newest)
    }

    @Test
    fun `a day's record has no sport and no workout`() {
        val steps = page.records.first()
        assertEquals(listOf("steps", null, null), listOf(steps.kind, steps.sport, steps.sessionId))
        assertEquals("2026-05-11" to 28_412.0, steps.date to steps.value)
    }

    @Test
    fun `only a workout's fastest times are fastest`() {
        assertEquals(
            listOf("fastest-1k", "fastest-mile", "fastest-5k", "fastest-10k", "fastest-20k", "fastest-40k"),
            page.records.filter { it.fastest }.map { it.kind },
        )
    }

    @Test
    fun `the newest can be a day, or something this app does not know`() {
        val day = edited { put("newest", JSONObject("""{"of":"day","metric":"steps"}""")) }
        assertEquals("steps", day.newest?.kind)
        assertNull(edited { put("newest", JSONObject("""{"of":"month","metric":"steps"}""")) }.newest)
        assertNull(edited { put("newest", JSONObject("""{"of":"day","metric":"laughs"}""")) }.newest)
    }

    @Test
    fun `two days have records and no newest`() {
        val page = RecordsPage.parse(recordsFixture("two-days.json"))
        assertNull(page.newest)
        assertEquals(listOf("steps", "longest", "furthest"), page.records.map { it.kind })
    }

    @Test
    fun `nobody's days are no records`() {
        assertEquals(RecordsPage(emptyList(), null), RecordsPage.parse(recordsFixture("nothing.json")))
    }

    @Test
    fun `an unknown field is ignored and another answer refused`() {
        assertEquals(page, edited { put("streaks", JSONArray()) })
        assertThrows(JSONException::class.java) { RecordsPage.parse("""{"today":"2026-09-06"}""") }
    }
}
