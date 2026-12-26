package com.haelan.android.sleep

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.pages.PageKey
import com.haelan.android.ui.chart
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The page against the bodies the server really sends (apps/server/test/android-sleep-fixture.test.ts). */
class SleepPageTest {

    private fun fixture(name: String): String =
        checkNotNull(javaClass.getResourceAsStream("/sleep/$name")) { "no fixture $name" }.bufferedReader().use { it.readText() }

    private fun edited(name: String, edit: JSONObject.() -> Unit): String = JSONObject(fixture(name)).apply(edit).toString()

    private val night by lazy { NightPage.parse(fixture("night.json")) }
    private val month by lazy { SleepPeriod.parse(fixture("period-30days.json")) }
    private val newcomer by lazy { SleepPeriod.parse(fixture("thin-period-12months.json")) }

    @Test
    fun `the last night is asked by the glance's date, not the phone's`() {
        assertEquals(PageKey("night/2026-08-20"), sleepKey(Span.DAY, "2026-08-20"))
        assertEquals(PageKey("sleep/period?range=30days&anchor=2026-08-20"), sleepKey(Span.DAYS_30, "2026-08-20"))
        assertEquals("2026-08-20", anchorOf(sleepKey(Span.MONTHS_12, "2026-08-20")))
    }

    @Test
    fun `a night has every figure the page draws`() {
        assertEquals("2026-08-20", night.date)
        assertEquals(1787179200000 to 1787203800000, night.startMs to night.endMs)
        assertEquals(7200 to 7200, night.bedOffset.totalSeconds to night.wakeOffset.totalSeconds)
        assertTrue(night.isStaged)
        assertEquals("LIGHT", night.segments.first().stage)
        val asleep = night.asleep!!
        assertEquals(470.0, asleep.value!!, 0.0)
        assertEquals(GlanceStanding.ABOVE to GlanceJudgement.BETTER, asleep.standing to asleep.judged)
        assertEquals(413.0 to 436.0, asleep.usual!!.low to asleep.usual!!.high)
        assertEquals(listOf(436.0, 428.0, 420.0, 444.0, 436.0, 428.0, 470.0), asleep.strip.map { it.value })
        assertEquals(
            listOf("sleep_deep_minutes" to 40.0, "sleep_light_minutes" to 200.0, "sleep_rem_minutes" to 100.0, "sleep_awake_minutes" to 18.0),
            night.stages.all.map { it.metric to it.value },
        )
        assertEquals(
            listOf("sleep_efficiency" to 93.0, "heart_rate" to 42.0, "sleep_respiratory_rate" to 13.4, "sleep_temperature" to 33.8),
            listOf(night.efficiency, night.lowestHeartRate, night.breathing, night.skinTemperature).map { it!!.metric to it.value },
        )
        assertEquals(0.3, night.skinDifference!!, 0.0)
    }

    @Test
    fun `a night without stages leaves the hypnogram out`() {
        val thin = NightPage.parse(fixture("thin-night.json"))
        assertFalse(thin.isStaged)
        assertEquals(emptyList<Any>(), thin.stages.all)
        // Stretches a device never staged are no hypnogram either.
        assertFalse(night.copy(segments = night.segments.map { it.copy(stage = "ASLEEP") }).isStaged)
    }

    @Test
    fun `a new person's night has its time asleep, without a verdict and without the rest`() {
        val thin = NightPage.parse(fixture("thin-night.json"))
        assertEquals(405.0, thin.asleep!!.value!!, 0.0)
        assertNull(thin.asleep!!.usual)
        assertNull(thin.asleep!!.standing)
        assertEquals(listOf(null, null, null, null), listOf(thin.efficiency, thin.lowestHeartRate, thin.breathing, thin.skinTemperature))
        assertNull(thin.skinDifference)
    }

    @Test
    fun `a period has every figure the page draws, and those behind its charts`() {
        assertEquals("2026-07-22" to "2026-08-20", month.header.from to month.header.to)
        assertEquals(433.0, month.asleep.value!!, 0.0)
        assertEquals(GlanceStanding.ABOVE to GlanceJudgement.BETTER, month.asleep.standing to month.asleep.judged)
        assertEquals(listOf(74.0, 210.0, 109.0, 21.0), month.stages.all.map { it.value })
        assertEquals(listOf(-20.0, 451.0, 94.0), listOf(month.bedtime, month.waketime, month.efficiency).map { it!!.value })
        for (metric in listOf("sleep_deep_minutes", "sleep_waketime_minutes", "sleep_efficiency", "sleep_respiratory_rate", "sleep_temperature")) {
            assertEquals(metric, 30, month.figure(metric)!!.chart("").points.size)
        }
        assertNull(month.figure("heart_rate"))
    }

    @Test
    fun `a night's bar is its deep, light and REM sleep`() {
        val bars = month.bars()
        assertEquals(30, bars.size)
        assertEquals("2026-08-20", bars.last().from)
        assertEquals(listOf(40.0, 200.0, 100.0, null), bars.last().parts)
    }

    @Test
    fun `two nights over 12 months - one short chart, no verdict, no usual range`() {
        assertEquals(393.0, newcomer.asleep.value!!, 0.0)
        assertNull(newcomer.asleep.standing)
        assertNull(newcomer.asleep.usual)
        val chart = newcomer.asleep.chart("Time asleep")
        assertEquals(listOf("2026-08-19", "2026-08-20"), chart.points.map { it.from })
        assertTrue(chart.points.all { it.low == null && it.high == null && it.standing == null && it.judged == null })
        // The server sends the stages of a year by weeks alone, so these bars are of time asleep.
        assertEquals(60.0, newcomer.stages.deep!!.value!!, 0.0)
        assertTrue(newcomer.bars().isEmpty())
    }

    @Test
    fun `a night nobody staged is a bar of its own, and a missing night a gap`() {
        fun JSONObject.without(night: Int) = getJSONArray("daily").getJSONObject(night).put("value", JSONObject.NULL)
        val month = SleepPeriod.parse(
            edited("period-30days.json") {
                val stages = getJSONObject("stages")
                for (stage in listOf("deep", "light", "rem")) for (night in listOf(28, 29)) stages.getJSONObject(stage).without(night)
                getJSONObject("hero").without(28)
            },
        )
        assertEquals(listOf(listOf(null, null, null, null), listOf(null, null, null, 470.0)), month.bars().takeLast(2).map { it.parts })
    }

    @Test
    fun `nights that were never staged have no bars of stages`() {
        assertEquals(emptyList<Any>(), SleepPeriod.parse(edited("period-30days.json") { put("stages", JSONObject.NULL) }).bars())
    }

    @Test
    fun `an answer may say more than the app knows`() {
        val more: JSONObject.() -> Unit = { put("somethingNew", JSONObject("""{ "a": 1 }""")) }
        assertEquals(night, NightPage.parse(edited("night.json", more)))
        assertEquals(month, SleepPeriod.parse(edited("period-30days.json", more)))
    }

    @Test
    fun `another answer is refused`() {
        assertThrows(JSONException::class.java) { NightPage.parse(fixture("period-30days.json")) }
        assertThrows(JSONException::class.java) { SleepPeriod.parse(fixture("night.json")) }
    }
}
