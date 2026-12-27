package com.haelan.android.bodyage

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** The answers the server really gives (apps/server/test/android-body-age-fixture.test.ts). */
internal object BodyAgeAnswers {
    fun text(name: String): String =
        checkNotNull(javaClass.getResourceAsStream("/bodyage/$name")) { "no fixture $name" }.bufferedReader().use { it.readText() }

    fun page(name: String, edit: JSONObject.() -> Unit = {}): BodyAgePage = BodyAgePage.parse(JSONObject(text(name)).apply(edit).toString())

    val full by lazy { page("full.json") }
    val newcomer by lazy { page("two-days.json") }
    val missing by lazy { page("missing.json") }
    val nothing by lazy { page("nothing.json") }
}

class BodyAgePageTest {

    private fun JSONObject.factors(): JSONArray = getJSONObject("current").getJSONArray("factors")

    @Test
    fun `every figure the page draws is read`() {
        val page = BodyAgeAnswers.full
        val current = page.current!!
        assertEquals("2026-08-20", current.endDate)
        assertEquals(40.6, current.bodyAge, 0.0)
        assertEquals(-1.8, current.gap, 0.0)
        assertEquals(MonthAge("2025-05", "2025-05-31", 39.2, 41.2), page.months.first())
        assertEquals(MonthAge("2026-08", "2026-08-20", 40.6, 42.4), page.months.last())
        assertEquals(30, page.windowDays)
        assertEquals(180, page.vo2LookbackDays)
        assertEquals(emptySet<Missing>(), page.missing)
    }

    @Test
    fun `the factors keep the server's order and its years`() {
        assertEquals(
            listOf(
                Factor(FactorKey.VO2_MAX, 44.2, -2.4),
                Factor(FactorKey.RESTING_HEART_RATE, 56.0, -0.9),
                Factor(FactorKey.ACTIVITY, 106.0, 0.5),
                Factor(FactorKey.BEDTIME, 73.0, 1.5),
                Factor(FactorKey.STRENGTH, 0.2, -0.4),
            ),
            BodyAgeAnswers.full.current!!.factors,
        )
        val turned = BodyAgeAnswers.page("full.json") {
            val given = factors()
            getJSONObject("current").put("factors", JSONArray((4 downTo 0).map { given.getJSONObject(it) }))
        }
        assertEquals(BodyAgeAnswers.full.current!!.factors.reversed(), turned.current!!.factors)
    }

    @Test
    fun `a factor without a value is left out`() {
        val factors = BodyAgeAnswers.newcomer.current!!.factors
        assertEquals(listOf(Factor(FactorKey.VO2_MAX, 41.3, -1.1), Factor(FactorKey.STRENGTH, 0.0, 0.0)), factors)
    }

    @Test
    fun `a later server's own additions do not stop the page`() {
        val later = BodyAgeAnswers.page("full.json") {
            put("later", 1)
            factors().getJSONObject(0).put("key", "later")
        }
        assertEquals(BodyAgeAnswers.full.current!!.factors.drop(1), later.current!!.factors)
        val lacks = BodyAgeAnswers.page("missing.json") { getJSONObject("current").put("missing", JSONArray(listOf("later", "vo2Max"))) }
        assertEquals(setOf(Missing.VO2_MAX), lacks.missing)
    }

    @Test
    fun `without a body age it is known what is missing`() {
        assertNull(BodyAgeAnswers.missing.current)
        assertEquals(setOf(Missing.BIRTH_DATE, Missing.SEX, Missing.VO2_MAX), BodyAgeAnswers.missing.missing)
        assertNull(BodyAgeAnswers.nothing.current)
        assertEquals(emptySet<Missing>(), BodyAgeAnswers.nothing.missing)
    }

    @Test
    fun `another answer is refused`() {
        for (other in listOf("{}", "[]", """{"current":null}""")) assertThrows(other, JSONException::class.java) { BodyAgePage.parse(other) }
    }
}
