package com.haelan.android.weight

import com.haelan.android.app.Span
import com.haelan.android.pages.PageKey
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The answers the server really gives (apps/server/test/android-weight-fixture.test.ts). */
internal object WeightAnswers {
    fun text(name: String): String =
        checkNotNull(javaClass.getResourceAsStream("/weight/$name")) { "no fixture $name" }.bufferedReader().use { it.readText() }

    fun page(name: String, edit: JSONObject.() -> Unit = {}): WeightPage = WeightPage.parse(JSONObject(text(name)).apply(edit).toString())

    val month by lazy { page("30days.json") }
    val year by lazy { page("12months.json") }
    val newcomer by lazy { page("two-days-12months.json") }
}

class WeightPageTest {

    private val month = WeightAnswers.month
    private val year = WeightAnswers.year

    @Test
    fun `a period is asked by the server's today`() {
        val key = weightKey(Span.DAYS_90, "2026-08-20")
        assertEquals(PageKey("weight/period?range=90days&anchor=2026-08-20"), key)
        assertEquals("2026-08-20", todayOf(key))
    }

    @Test
    fun `every figure the page draws is read`() {
        assertEquals("2026-07-22" to "2026-08-20", month.header.from to month.header.to)
        assertTrue(month.measured)
        val weight = month.weight!!
        assertEquals(84_100.0, weight.value, 0.0)
        assertEquals(-300.0, weight.change!!, 0.0)
        assertEquals(Direction.DOWN, weight.direction)
        assertNull(weight.since)
        assertFalse(weight.stale)
        assertFalse(weight.fewReadings)
        assertEquals(LinePoint("2026-07-23", 84_500.0, 84_400.0, restart = false), weight.points.first())
        assertEquals(LastWeighIn("2026-08-20", 83_600.0), month.last)
        assertEquals(
            listOf("body_fat" to 20.6, "fat_mass" to 17_400.0, "lean_mass" to 65_900.0, "body_water" to 45_500.0, "bone_mass" to 3_400.0),
            month.parts.map { it.metric to it.value },
        )
        assertEquals(WeightMonth("2024-08", 92_600.0), month.months.first())
        assertEquals(setOf("2026-08-10"), month.excluded)
        assertEquals("2026-02-03", year.weight!!.since)
        assertEquals(17_400.0, month.figure("fat_mass")!!.value, 0.0)
        assertNull(month.figure("height"))
    }

    @Test
    fun `an answer with little in it is still a page`() {
        val newcomer = WeightAnswers.newcomer.weight!!
        assertNull(newcomer.direction)
        assertFalse(newcomer.fewReadings)
        assertEquals(emptyList<BodyFigure>(), WeightAnswers.newcomer.parts)
        val nothing = WeightAnswers.page("nothing.json")
        assertFalse(nothing.measured)
        assertNull(nothing.weight)
        assertNull(nothing.last)
    }

    @Test
    fun `an unknown field is ignored, an unknown direction is none, and another answer is refused`() {
        val page = WeightAnswers.page("30days.json") {
            put("later", 1)
            getJSONObject("weight").put("direction", "sideways").put("reason", "few-readings")
        }
        assertNull(page.weight!!.direction)
        assertTrue(page.weight.fewReadings)
        assertThrows(JSONException::class.java) { WeightPage.parse("""{"today":"2026-08-20"}""") }
    }

    @Test
    fun `no weigh-in is ever judged`() {
        val figures = listOf(month, year, WeightAnswers.newcomer).flatMap { listOfNotNull(it.weight) + it.parts }
        val points = figures.flatMap { chartOf(it, "Weight").points }
        assertTrue(points.size > 100)
        assertTrue(points.all { it.judged == null && it.standing == null && it.low == null && it.high == null })
    }

    @Test
    fun `the large chart has a place for each weigh-in, and breaks where the line starts again`() {
        val chart = chartOf(year.weight!!, "Weight")
        assertEquals("the weigh-ins and one break", 147, chart.points.size)
        val gap = chart.points.indexOfFirst { it.value == null }
        assertEquals("2026-02-03", chart.points[gap + 1].from)
        assertEquals("a chart does not open with a break", 84_300.0, chartOf(WeightAnswers.newcomer.weight!!, "Weight").points.first().value!!, 0.0)
        assertEquals("a mass reads in kilograms", "weight" to "body_fat", month.parts.let { chartOf(it[2], "").metric to chartOf(it[0], "").metric })
    }
}
