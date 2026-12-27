package com.haelan.android.health

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneOffset

/** The server's own answers, written by apps/server/test/android-health-fixture.test.ts. */
internal fun answer(name: String): String =
    checkNotNull(HealthPageTest::class.java.getResource("/health/$name.json")) { "no $name.json" }.readText()

class HealthPageTest {

    private val day = HealthDay.parse(answer("day"))
    private val month = HealthPeriod.parse(answer("30days"))

    @Test
    fun `the page asks for a day or for the days up to one`() {
        assertEquals("health/day/2026-09-06", healthKey(Span.DAY, "2026-09-06").path)
        assertEquals("health/period?range=30days&anchor=2026-09-06", healthKey(Span.DAYS_30, "2026-09-06").path)
    }

    @Test
    fun `a day has everything the page draws, in the server's order`() {
        assertEquals("2026-09-06", day.date)
        assertEquals(Outside(2, 5), day.count)
        assertNull(day.noCount)
        assertEquals(listOf("daily_spo2", "sleep_temperature", "resting_heart_rate", "daily_hrv", "respiratory_rate"), day.vitals.map { it.metric })
        val oxygen = day.vitals.first()
        assertEquals(94.1, oxygen.value!!, 0.0)
        assertEquals(95.5 to 96.5, oxygen.usual!!.low to oxygen.usual.high)
        assertEquals(GlanceStanding.BELOW to GlanceJudgement.WORSE, oxygen.standing to oxygen.judged)
        assertEquals(0.2, day.skinDifference!!, 0.0)
        assertFalse(day.isNothing)
    }

    @Test
    fun `the latest ECG, rhythm alert and readings keep their own dates`() {
        val (ecg, rhythm, glucose, bodyTemperature) = day.latest
        assertEquals(EventKind.ECG to "2026-09-04", ecg!!.kind to ecg.date)
        assertEquals("INCONCLUSIVE", ecg.result)
        assertEquals(Instant.parse("2026-09-04T17:33:00Z").toEpochMilli(), ecg.startMs)
        assertEquals(ZoneOffset.ofHours(2), ecg.startOffset)
        assertEquals(EventKind.RHYTHM to "2026-09-03", rhythm!!.kind to rhythm.date)
        assertEquals(Instant.parse("2026-09-03T13:40:00Z").toEpochMilli(), rhythm.endMs)
        assertEquals(LatestReading("blood_glucose", "2026-09-04", 130.0, "mg_dl", 0), glucose)
        assertEquals(LatestReading("core_body_temperature", "2026-09-03", 36.3, "celsius", 1), bodyTemperature)
    }

    @Test
    fun `a period has the newest of each event, not the first it had`() {
        assertEquals(day.latest, month.latest)
    }

    @Test
    fun `a period has its averages, its count a day and the skin temperature's difference`() {
        assertEquals("2026-08-08" to "2026-09-06", month.header.from to month.header.to)
        assertEquals(Outside(0, 5), month.count)
        assertEquals(1.3, month.perDay.value!!, 0.0)
        assertEquals(30, month.perDay.daily.size)
        assertEquals(listOf("resting_heart_rate", "daily_hrv", "respiratory_rate", "daily_spo2", "sleep_temperature"), month.vitals.map { it.metric })
        assertEquals(0.1, HealthPeriod.parse(answer("7days")).skinDifference!!, 0.0)
        assertEquals(month.perDay, month.figure("vitals_outside"))
        assertEquals("daily_hrv", month.figure("daily_hrv")!!.metric)
        assertNull(month.figure("weight"))
    }

    @Test
    fun `a server without the period's difference still answers`() {
        val before = JSONObject(answer("30days")).apply { remove("skinTemperatureDeviation") }
        assertNull(HealthPeriod.parse(before.toString()).skinDifference)
    }

    @Test
    fun `a week shows on each day the breathing rate that day counts`() {
        val listed = HealthDay.parse(answer("asleep-day")).vitals.first { it.metric == "sleep_respiratory_rate" }
        val week = HealthPeriod.parse(answer("asleep-7days"))
        val breathing = checkNotNull(week.figure("sleep_respiratory_rate")) { "the day's row opens this week's" }
        assertEquals("respiratory_rate", breathing.metric)
        val today = breathing.daily.last()
        assertEquals("2026-09-06", today.from)
        assertEquals(listed.value to listed.standing, today.value to today.standing)
        assertNull("that rate's own usual is not in the answer", today.usual)
        val yesterday = breathing.daily[breathing.daily.size - 2]
        assertEquals(14.2, yesterday.value!!, 0.0)
        assertNotNull(yesterday.usual)
    }

    @Test
    fun `days of another breathing rate leave a row of weeks its average`() {
        assertTrue(HealthPeriod.parse(answer("asleep-7days")).mixedBreathing)
        val body = JSONObject(answer("12months"))
        val day = body.getJSONArray("days").getJSONObject(0)
        day.put("breathing", JSONObject().put("metric", "sleep_respiratory_rate").put("value", 17).put("standing", "above").put("judged", JSONObject.NULL))
        assertFalse(HealthPeriod.parse(body.toString()).mixedBreathing)
    }

    @Test
    fun `a day that counts no breathing rate shows none`() {
        val body = JSONObject(answer("7days"))
        val days = body.getJSONArray("days")
        days.getJSONObject(days.length() - 1).put("breathing", JSONObject.NULL)
        val last = HealthPeriod.parse(body.toString()).figure("respiratory_rate")!!.daily.last()
        assertEquals("2026-09-06", last.from)
        assertNull(last.value)
        assertNull(last.standing)
    }

    @Test
    fun `two days of data have vitals, no count and no usual`() {
        val thin = HealthDay.parse(answer("two-days-day"))
        assertNull(thin.count)
        assertEquals(NoCount.THIN_USUAL, thin.noCount)
        assertEquals(5, thin.vitals.size)
        assertTrue(thin.vitals.all { it.usual == null && it.standing == null })
        assertNull(thin.skinDifference)
        assertTrue(thin.latest.isNothing)
        assertFalse(thin.isNothing)
        assertEquals(NoCount.TOO_FEW_DAYS, HealthPeriod.parse(answer("two-days-12months")).noCount)
    }

    @Test
    fun `nothing measured is nothing`() {
        assertTrue(HealthDay.parse(answer("nothing-day")).isNothing)
        assertTrue(HealthPeriod.parse(answer("nothing-30days")).isNothing)
        assertNull(HealthDay.parse(answer("nothing-day")).noCount)
        // An ECG alone is something.
        val ecg = JSONObject(answer("nothing-day")).put("latest", JSONObject(answer("day")).getJSONObject("latest"))
        assertFalse(HealthDay.parse(ecg.toString()).isNothing)
    }

    @Test
    fun `what a later server adds is passed over`() {
        val body = JSONObject(answer("day")).put("later", 1)
        body.getJSONObject("summary").put("reason", "a later reason")
        body.getJSONArray("vitals").getJSONObject(0).put("standing", "sideways").put("judged", "odd")
        val vital = HealthDay.parse(body.toString()).also { assertNull(it.noCount) }.vitals.first()
        assertNull(vital.standing)
        assertNull(vital.judged)
        assertEquals(94.1, vital.value!!, 0.0)

        val period = JSONObject(answer("30days"))
        period.getJSONArray("events").getJSONObject(0).put("kind", "a later kind")
        val latest = HealthPeriod.parse(period.toString()).latest
        assertEquals("the ECG before the one it cannot read", "2026-08-20", latest.ecg!!.date)
    }
}
