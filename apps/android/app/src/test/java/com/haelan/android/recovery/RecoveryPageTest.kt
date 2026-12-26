package com.haelan.android.recovery

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.RecoveryBand
import com.haelan.android.pages.PageState
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The parsers against what the server really sends: the fixtures are written by
 * apps/server/test/android-recovery-fixture.test.ts, which fails when one no longer is the answer.
 */
class RecoveryPageTest {

    @Test
    fun `today has its score, its verdict and its day`() {
        assertEquals(
            RecoveryDay("2026-09-06", false, 84.0, "2026-09-06", GlanceJudgement.BETTER, RecoveryBand.HIGH),
            RecoveryDay.parse(recoveryFixture("today")),
        )
    }

    @Test
    fun `yesterday's score keeps yesterday's date, and is the day shown`() {
        val day = RecoveryDay.parse(recoveryFixture("yesterday"))
        assertEquals("2026-09-06" to "2026-09-05", day.localDate to day.scoreDay)
        assertEquals("2026-09-05", day.shownDay)
    }

    @Test
    fun `a past day is taken only when it is the day that was asked for`() {
        val day = RecoveryDay.parse(recoveryFixture("past-day"), asked = "2026-09-03")
        assertEquals(Triple(22.0, GlanceJudgement.WORSE, true), Triple(day.score, day.judged, day.finished))
        // A server from before `?day=` answers with today.
        assertThrows(JSONException::class.java) { RecoveryDay.parse(recoveryFixture("today"), asked = "2026-09-03") }
    }

    @Test
    fun `two days of data have no score, and the page is about today`() {
        val day = RecoveryDay.parse(recoveryFixture("two-days"))
        assertNull(day.score)
        assertNull(day.judged)
        assertNull(day.band)
        assertEquals("2026-09-06", day.shownDay)
    }

    @Test
    fun `a server without a verdict on the score, or with a new word, leaves it out`() {
        fun edited(edit: (JSONObject) -> Unit) =
            RecoveryDay.parse(JSONObject(recoveryFixture("today")).also { edit(it.getJSONObject("recovery")) }.toString())
        assertNull(edited { it.remove("indexJudged") }.judged)
        assertNull(edited { it.put("indexJudged", "splendid") }.judged)
        assertNull(edited { it.put("band", "sideways") }.band)
        assertEquals(84.0, edited { it.put("somethingNew", 1) }.score!!, 0.0)
    }

    @Test
    fun `a period has its average, the four figures in order, and its highest and lowest`() {
        val period = RecoveryPeriod.parse(recoveryFixture("30days"))
        assertEquals("2026-08-08" to "2026-09-06", period.header.from to period.header.to)
        assertEquals(44.0 to GlanceStanding.WITHIN, period.score.value to period.score.standing)
        assertEquals(30, period.score.daily.size)
        assertEquals(RecoveryFigure.entries, period.figures.map(RecoveryFigure::of))
        assertEquals(listOf(42.0, 50.0, 414.0, 13.7), period.figures.map { it.value })
        assertEquals(GlanceJudgement.WORSE, period.figures[2].judged)
        assertEquals(RecoveryExtreme("2026-09-06", 84.0), period.highest)
        assertEquals(RecoveryExtreme("2026-08-12", 15.0), period.lowest)
    }

    @Test
    fun `a low resting heart rate takes the server's verdict`() {
        val restingHeartRate = RecoveryPeriod.parse(recoveryFixture("7days")).figures[1]
        val today = restingHeartRate.on("2026-09-06")!!
        assertEquals(47.0, today.value!!, 0.0)
        assertEquals(GlanceStanding.BELOW to GlanceJudgement.BETTER, today.standing to today.judged)
        assertEquals(48.0 to 51.0, today.usual!!.low to today.usual!!.high)
    }

    @Test
    fun `a day without a reading has no figure`() {
        val hrv = RecoveryPeriod.parse(recoveryFixture("yesterday-7days")).figures.first()
        assertNull(hrv.on("2026-09-06"))
        assertNotNull(hrv.on("2026-09-05"))
        assertNull(hrv.on("2026-08-01"))
    }

    @Test
    fun `twelve months come by week`() {
        assertEquals(53, RecoveryPeriod.parse(recoveryFixture("12months")).score.weekly!!.size)
    }

    @Test
    fun `two days of data have figures without a usual, no sleep and no highest`() {
        for (range in listOf("7days", "12months")) {
            val period = RecoveryPeriod.parse(recoveryFixture("two-days-$range"))
            assertNull(period.score.value)
            assertEquals(
                listOf(RecoveryFigure.HRV, RecoveryFigure.RESTING_HEART_RATE, RecoveryFigure.BREATHING),
                period.figures.map(RecoveryFigure::of),
            )
            assertTrue(period.figures.all { it.value != null && it.usual == null && it.standing == null })
            assertNull(period.highest)
            assertNull(period.lowest)
        }
        // The second day has a usual of one day, which is none.
        assertNull(RecoveryPeriod.parse(recoveryFixture("two-days-7days")).figures.first().on("2026-09-06")!!.usual)
    }

    private val week by lazy { RecoveryPeriod.parse(recoveryFixture("7days")) }

    private fun <T> read(value: T?, loading: Boolean = false, reachable: Boolean = true, at: Long? = 1, problem: PageState.Problem? = null) =
        PageState(value, at, reachable, loading, problem)

    @Test
    fun `a day appears once both its answers are there`() {
        val today = RecoveryDay.parse(recoveryFixture("today"))
        assertNull(oneDay("2026-09-06", read(week), read(null, loading = true)).value)
        assertNull(oneDay("2026-09-06", read(null, loading = true), read(today)).value)
        val both = oneDay("2026-09-06", read(week, at = 5), read(today, at = 3, reachable = false))
        assertEquals(RecoveryOneDay(week, today), both.value)
        assertEquals("as old as the oldest", 3L, both.fetchedAtMs)
        assertEquals("one of the two is not confirmed", false, both.reachable)
    }

    @Test
    fun `a score that could not be read is left out, and not called missing`() {
        val page = oneDay("2026-09-06", read(week), read(null, reachable = false, at = null))
        assertEquals(RecoveryOneDay(week, null), page.value)
        // Asked again, the page stays while the answer is on its way.
        assertEquals(page.value, oneDay("2026-09-06", read(week), read(null, loading = true, reachable = false)).value)
    }

    @Test
    fun `a day without anything is a day without a score`() {
        // Between two days with data, and before the first one, where the server refuses.
        for (problem in listOf(PageState.Problem.Nearest("2026-09-05"), PageState.Problem.Refused("before the first day"))) {
            val page = oneDay("2026-09-03", read(week), read(null, problem = problem))
            assertEquals(RecoveryDay.empty("2026-09-03"), page.value!!.day)
            assertNull(page.problem)
        }
    }

    @Test
    fun `yesterday's stored dashboard is not today's score`() {
        val stored = RecoveryDay.parse(recoveryFixture("today"))
        val page = oneDay("2026-09-07", read(week, at = 5), read(stored, at = 3))
        assertNull(page.value!!.day)
        assertEquals("what is not shown does not date the page", 5L, page.fetchedAtMs)
        assertNull(oneDay("2026-09-07", read(week), read(stored, loading = true)).value)
    }

    @Test
    fun `a day is asked with the seven days up to it, and a chart keeps its last day`() {
        assertEquals("recovery/period?range=7days&anchor=2026-09-03", recoveryKey(Span.DAY, "2026-09-03").path)
        assertEquals("recovery/period?range=12months&anchor=2026-09-03", recoveryKey(Span.MONTHS_12, "2026-09-03").path)
        assertEquals("2026-09-03", anchorOf(recoveryKey(Span.DAYS_30, "2026-09-03")))
    }

    @Test
    fun `breathing over the sleeping hours is the same row`() {
        val body = JSONObject(recoveryFixture("7days"))
        val figures = body.getJSONArray("figures")
        for (i in 0 until figures.length()) figures.getJSONObject(i).let {
            if (it.getString("metric") == "respiratory_rate") it.put("metric", "sleep_respiratory_rate")
        }
        assertEquals(RecoveryFigure.BREATHING, RecoveryFigure.of(RecoveryPeriod.parse(body.toString()).figures.last()))
    }
}

internal fun recoveryFixture(name: String): String =
    checkNotNull(RecoveryPageTest::class.java.getResource("/recovery/$name.json")) { "no fixture $name" }.readText()
