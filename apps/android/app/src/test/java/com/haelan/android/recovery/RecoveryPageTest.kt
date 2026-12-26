package com.haelan.android.recovery

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.RecoveryBand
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
