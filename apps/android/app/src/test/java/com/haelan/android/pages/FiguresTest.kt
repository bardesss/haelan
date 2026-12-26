package com.haelan.android.pages

import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FiguresTest {

    private fun band(thin: Boolean) = """{ "center": 420, "low": 390, "high": 450.5, "thin": $thin }"""

    private fun day(standing: String = "\"above\"", judged: String = "\"better\"", thin: Boolean = false) = JSONObject(
        """{ "metric": "sleep_asleep_minutes", "value": 460, "unit": "minutes", "precision": 0, "direction": "up",
             "baseline": ${band(thin)}, "standing": $standing, "judged": $judged,
             "strip": [{ "localDate": "2026-09-05", "value": null, "band": null, "standing": null, "judged": null },
                       { "localDate": "2026-09-06", "value": 460, "band": ${band(false)}, "standing": "above", "judged": "better" }] }""",
    )

    private fun point(date: String, value: String) =
        """{ "from": "$date", "to": "$date", "value": $value, "band": ${band(false)}, "standing": "below", "judged": "worse", "days": 1 }"""

    private fun period(weekly: String) = JSONObject(
        """{ "metric": "steps", "unit": "count", "precision": 0, "value": 8000.5, "total": 56000, "usual": ${band(false)},
             "standing": "within", "judged": null, "daily": [${point("2026-09-05", "null")}, ${point("2026-09-06", "9000")}],
             "weekly": $weekly, "somethingNew": { "a": 1 } }""",
    )

    @Test
    fun `a day's figure has its verdict, its usual and the days before it`() {
        val figure = dayFigure(day())
        assertEquals(460.0, figure.value!!, 0.0)
        assertEquals(GlanceBaseline(420.0, 390.0, 450.5, thin = false), figure.usual)
        assertEquals(GlanceStanding.ABOVE to GlanceJudgement.BETTER, figure.standing to figure.judged)
        assertEquals(listOf(null, 460.0), figure.strip.map { it.value })
        assertEquals(GlanceJudgement.BETTER, figure.strip.last().judged)
    }

    @Test
    fun `a usual range with too little behind it is none`() {
        assertNull(dayFigure(day(standing = "null", judged = "null", thin = true)).usual)
    }

    @Test
    fun `a verdict this app does not know is no verdict`() {
        val figure = dayFigure(day(standing = "\"sideways\"", judged = "\"splendid\""))
        assertNull(figure.standing)
        assertNull(figure.judged)
    }

    @Test
    fun `a figure without days before it has an empty strip`() {
        assertTrue(dayFigure(day().put("strip", JSONObject.NULL)).strip.isEmpty())
    }

    @Test
    fun `a period's figure has its days, and weeks where the server sends them`() {
        val figure = periodFigure(period("null"))
        assertEquals(8000.5 to 56000.0, figure.value to figure.total)
        assertEquals(GlanceStanding.WITHIN, figure.standing)
        assertNull(figure.judged)
        assertEquals(listOf(null, 9000.0), figure.daily.map { it.value })
        assertEquals(GlanceJudgement.WORSE, figure.daily.last().judged)
        assertNull(figure.weekly)
        assertEquals("2026-09-05", periodFigure(period("[${point("2026-09-05", "1")}]")).weekly!!.single().from)
    }

    @Test
    fun `a period says which days it is about`() {
        val header = periodHeader(
            JSONObject("""{ "range": "30days", "from": "2026-08-08", "to": "2026-09-06", "today": "2026-09-06", "periodDays": 30, "daysSoFar": 30, "partial": false }"""),
        )
        assertEquals(PeriodHeader("2026-08-08", "2026-09-06", "2026-09-06", 30, partial = false), header)
    }
}
