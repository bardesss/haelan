package com.haelan.android.activity

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.GlanceStanding
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server's own answers, written by apps/server/test/android-activity-fixture.test.ts. */
internal fun answer(name: String): String =
    checkNotNull(ActivityPageTest::class.java.getResource("/activity/$name.json")) { "no $name.json" }.readText()

class ActivityPageTest {

    @Test
    fun `a full day has its distance, energy and zone minutes`() {
        val day = ActivityDay.parse(answer("day-saturday"))
        assertEquals("2026-09-05", day.localDate)
        assertEquals(7_430_000.0, day.distance.value!!, 0.0)
        assertEquals("millimeters", day.distance.unit)
        assertEquals(412.0, day.energy.value!!, 0.0)
        assertEquals(ZoneMinutes(20.0, 18.0, 4.0), day.zones)
    }

    @Test
    fun `a day without zones has none`() {
        assertNull(ActivityDay.parse(answer("day-today")).zones)
    }

    @Test
    fun `a day somebody barely wore anything still reads`() {
        val day = ActivityDay.parse(answer("two-days-day"))
        assertEquals(4_600_000.0, day.distance.value!!, 0.0)
        assertNull(day.distance.standing)
        assertNull(day.energy.value)
        assertNull(day.zones)
    }

    @Test
    fun `an answer about another day than was asked for is refused`() {
        assertEquals("2026-09-05", pastDay("2026-09-05", answer("glance-saturday")).today)
        assertThrows(JSONException::class.java) { pastDay("2026-09-05", answer("glance-today")) }
    }

    @Test
    fun `a day with nothing in it is nothing`() {
        val empty = JSONObject(answer("two-days-glance")).apply { getJSONObject("day").getJSONObject("steps").put("value", JSONObject.NULL) }
        val glance = GlanceParser.parse(empty.toString())
        val day = ActivityDay.parse(answer("two-days-day"))
        val nothing = day.copy(distance = day.distance.copy(value = null))
        assertFalse(hasAnything(glance, null))
        assertFalse(hasAnything(glance, nothing))
        assertFalse("minutes in no zone", hasAnything(glance, nothing.copy(zones = ZoneMinutes(0.0, 0.0, 0.0))))
        assertTrue(hasAnything(glance, day))
        assertTrue(hasAnything(GlanceParser.parse(answer("two-days-glance")), null))
    }

    @Test
    fun `a period has everything the page draws`() {
        val period = ActivityPeriod.parse(answer("30days"))
        assertEquals("2026-08-08" to "2026-09-06", period.header.from to period.header.to)
        assertEquals(8518.0, period.steps.value!!, 0.0)
        assertEquals(GlanceStanding.ABOVE to GlanceJudgement.BETTER, period.steps.standing to period.steps.judged)
        assertEquals(29, period.steps.daily.size)
        assertEquals(BusiestDay("2026-08-21", 13_415.0), period.busiest)
        assertEquals(389.0, period.figure("active_minutes")!!.value!!, 0.0)
        assertEquals(6_027_528.0, period.figure("distance")!!.value!!, 0.0)
        assertEquals(setOf("active_minutes"), period.perWeek)
        assertEquals(Sport("WALKING", 2, 5160.0, 7300.0), period.sports.first())
        assertEquals(Sport("STRENGTH_TRAINING", 1, 3240.0, null), period.sports[1])
        assertEquals(Vo2Max("daily_vo2_max", 44.2, Trend.STEADY), period.vo2Max)
        assertEquals(722.0, period.zoneMinutes!!, 0.0)
        assertFalse(period.isNothing)
    }

    @Test
    fun `a year is drawn by its weeks`() {
        val period = ActivityPeriod.parse(answer("12months"))
        assertEquals(52, period.steps.weekly!!.size)
        assertEquals(52, period.figure("active_minutes")!!.weekly!!.size)
    }

    @Test
    fun `two days of data are a period without sports, VO2 max or zones`() {
        for (name in listOf("two-days-30days", "two-days-12months")) {
            val period = ActivityPeriod.parse(answer(name))
            assertEquals(6400.0, period.steps.value!!, 0.0)
            assertNull(period.steps.standing)
            assertTrue(period.sports.isEmpty())
            assertNull(period.vo2Max)
            assertNull(period.zoneMinutes)
            assertNull(period.figure("active_minutes"))
            assertFalse(period.isNothing)
        }
    }

    @Test
    fun `a period with nothing to draw is nothing`() {
        val thin = ActivityPeriod.parse(answer("two-days-30days"))
        val empty = thin.copy(steps = thin.steps.copy(value = null), busiest = null)
            .let { period -> period.copy(figures = period.figures.map { it.copy(value = null) }) }
        assertTrue(empty.isNothing)
        assertTrue(empty.copy(zoneMinutes = 0.0).isNothing)
        assertFalse(empty.copy(zoneMinutes = 12.0).isNothing)
        assertFalse(empty.copy(sports = listOf(Sport("YOGA", 1, 1800.0, null))).isNothing)
        assertFalse(empty.copy(vo2Max = Vo2Max("daily_vo2_max", 44.0, null)).isNothing)
        assertFalse(empty.copy(busiest = thin.busiest).isNothing)
        val active = ActivityPeriod.parse(answer("30days")).figure("active_minutes")!!
        assertFalse(empty.copy(figures = listOf(active)).isNothing)
    }

    @Test
    fun `distance and energy are there only when there is nothing else`() {
        val thin = ActivityPeriod.parse(answer("two-days-30days"))
        assertTrue("steps tell more", thin.alone.isEmpty())
        val bare = thin.copy(steps = thin.steps.copy(value = null), busiest = null)
        assertEquals(listOf("distance" to 4_600_000.0), bare.alone.map { it.metric to it.value })
        assertFalse(bare.isNothing)
        assertTrue(bare.copy(zoneMinutes = 12.0).alone.isEmpty())
    }

    @Test
    fun `what this app does not know is left out and breaks nothing`() {
        val newer = JSONObject(answer("30days")).put("somethingNew", JSONObject().put("a", 1))
        newer.getJSONObject("vo2max").put("trend", "sideways")
        assertNull(ActivityPeriod.parse(newer.toString()).vo2Max!!.trend)
        newer.put("vo2max", JSONObject.NULL).put("high", JSONObject.NULL)
        assertNull(ActivityPeriod.parse(newer.toString()).busiest)
    }

    @Test
    fun `an answer that is something else is refused`() {
        assertThrows(JSONException::class.java) { ActivityPeriod.parse("{}") }
        assertThrows(JSONException::class.java) { ActivityDay.parse("{}") }
    }

    @Test
    fun `a day opens a chart only once an earlier day has a value`() {
        val second = GlanceParser.parse(answer("two-days-glance"))
        val steps = second.day.steps.strip
        assertTrue(hasWeek(second, steps))
        assertFalse("nobody measured these", hasWeek(second, second.day.activeMinutes.strip))
        val first = steps.map { if (it.localDate < second.today) it.copy(value = null) else it }
        assertEquals("today has steps", 2100.0, first.last().value!!, 0.0)
        assertFalse("the chart ends at yesterday", hasWeek(second, first))
        assertTrue("a finished day is in its own chart", hasWeek(second.copy(finished = true), first))
    }

    @Test
    fun `distance opens by its own days, and by the steps with a server that does not send them`() {
        val today = GlanceParser.parse(answer("two-days-glance"))
        val sent = ActivityDay.parse(answer("day-today")).distance
        assertEquals(7, sent.strip.size)
        assertTrue(hasWeek(today, sent))
        val first = sent.copy(strip = sent.strip.map { if (it.localDate < today.today) it.copy(value = null) else it })
        assertFalse("there were steps yesterday, but no distance", hasWeek(today, first))
        assertTrue("a finished day is in its own chart", hasWeek(today.copy(finished = true), first))
        val gaps = sent.copy(strip = sent.strip.map { it.copy(value = null) })
        assertFalse("a day barely worn is a gap in the chart", hasWeek(today.copy(finished = true), gaps))

        val older = sent.copy(strip = emptyList())
        assertTrue(hasWeek(today, older))
        val steps = today.day.steps.copy(strip = today.day.steps.strip.map { it.copy(value = null) })
        assertFalse(hasWeek(today.copy(day = today.day.copy(steps = steps)), older))
    }

    @Test
    fun `the steps open by the days a chart draws, and by the glance with a server that does not name them`() {
        val today = GlanceParser.parse(answer("two-days-glance"))
        val day = ActivityDay.parse(answer("day-today"))
        val days = checkNotNull(day.stepsDays)
        assertEquals("2026-08-31" to "2026-09-06", days.first() to days.last())
        assertTrue(hasStepsWeek(today, day))
        assertFalse("the watch was barely worn yesterday", hasStepsWeek(today, day.copy(stepsDays = listOf("2026-09-06"))))
        val finished = today.copy(finished = true)
        assertTrue(hasStepsWeek(finished, day.copy(stepsDays = listOf("2026-09-06"))))
        assertFalse("nor on the only day there is", hasStepsWeek(finished, day.copy(stepsDays = emptyList())))

        val older = ActivityDay.parse(JSONObject(answer("day-today")).apply { remove("stepsDays") }.toString())
        assertNull(older.stepsDays)
        assertTrue(hasStepsWeek(today, older))
        assertTrue("not read yet", hasStepsWeek(finished, null))
    }

    @Test
    fun `a period with only a figure the page does not show is not empty`() {
        val bare = JSONObject(answer("two-days-30days")).apply {
            getJSONObject("hero").put("value", JSONObject.NULL)
            put("high", JSONObject.NULL)
            put("figures", JSONArray())
        }.toString()
        assertTrue(ActivityPeriod.parse(bare).isNothing)
        val others = listOf<(JSONObject) -> Unit>(
            { it.put("more", JSONArray("""[{"metric":"sedentary_minutes","value":540,"total":null}]""")) },
            { it.put("workouts", JSONArray().put(JSONObject())) },
            { it.put("maxHeartRate", JSONObject()) },
            { it.put("cardioLoad", JSONObject()) },
            { it.getJSONObject("heartRateZones").put("light", JSONObject()) },
        )
        for (change in others) {
            val period = ActivityPeriod.parse(JSONObject(bare).also(change).toString())
            assertFalse(period.isNothing)
            assertTrue(period.onlyOthers)
        }
        assertFalse("the page has steps to show", ActivityPeriod.parse(answer("30days")).onlyOthers)
    }

    @Test
    fun `floors stand alone like a distance`() {
        val thin = ActivityPeriod.parse(answer("two-days-30days"))
        val floors = thin.copy(
            steps = thin.steps.copy(value = null), busiest = null,
            figures = listOf(thin.figure("distance")!!.copy(metric = "floors", unit = "count", value = 12.0)),
        )
        assertEquals(listOf("floors" to 12.0), floors.alone.map { it.metric to it.value })
        assertFalse(floors.isNothing)
        assertFalse(floors.onlyOthers)
    }
}
