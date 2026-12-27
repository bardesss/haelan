package com.haelan.android.workout

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server's own answers, written by apps/server/test/android-workout-fixture.test.ts. */
internal fun answer(name: String): String =
    checkNotNull(WorkoutPageTest::class.java.getResource("/workout/$name.json")) { "no $name.json" }.readText()

/** That answer as a server would send it with [change] made to it. */
internal fun changed(name: String, change: JSONObject.() -> Unit): WorkoutPage = WorkoutPage.parse(JSONObject(answer(name)).apply(change).toString())

class WorkoutPageTest {

    @Test
    fun `a walk has its pace against the ones before it`() {
        val walk = WorkoutPage.parse(answer("walk"))
        val hero = walk.hero!!
        assertEquals("pace" to 715.0, hero.key to hero.figure.value)
        assertEquals(GlanceStanding.ABOVE to GlanceJudgement.WORSE, hero.figure.standing to hero.figure.judged)
        assertTrue("a faster pace is a smaller number", hero.lowerIsBetter)
        assertEquals(listOf(656.0, 682.0, 662.0, 639.0, 678.0, 673.0, 663.0, 715.0), hero.figure.strip.map { it.value })
        assertEquals(listOf("distance", "movingTime", "averageHeartRate", "cardioLoad"), walk.lead.map { it.key })
        assertEquals(4058.0, walk.lead.first().figure.usual!!.low, 0.0)
        assertEquals(121.0, walk.highestHeartRate!!.value!!, 0.0)
    }

    @Test
    fun `a walk has its times, route, heart rate and zones`() {
        val walk = WorkoutPage.parse(answer("walk"))
        val times = walk.times!!
        assertEquals(36 * 60_000L, times.endMs - times.startMs)
        assertEquals(120, times.startOffsetMinutes)
        assertEquals(145, walk.route.size)
        assertEquals(RoutePoint(54.1, 4.0), walk.route.first())
        val heartRate = walk.heartRate!!
        assertEquals(60 to 34, heartRate.everySeconds to heartRate.beats.size)
        assertEquals(Beat(60, 100.0), heartRate.beats[1])
        assertEquals(ZoneBounds(113.0, 137.0, 162.0), walk.zoneBounds)
        // No minute in the other two, so they have no part of the bar.
        assertEquals(mapOf(Zone.LIGHT to 15.0, Zone.MODERATE to 21.0), walk.zones)
    }

    @Test
    fun `a swim leads with its own pace`() {
        val swim = WorkoutPage.parse(answer("swim"))
        val hero = swim.hero!!
        assertEquals("swimPace" to "seconds_per_100m", hero.key to hero.figure.unit)
        assertEquals("a swim's distance is worded as one", "swimDistance", swim.lead.first().figure.metric)
        assertTrue(swim.route.isEmpty())
    }

    @Test
    fun `a first activity has no usual, no route, no heart rate and no zones`() {
        val first = WorkoutPage.parse(answer("first"))
        assertNull(first.hero!!.figure.standing)
        assertNull(first.hero!!.figure.usual)
        assertTrue(first.route.isEmpty())
        assertNull(first.heartRate)
        assertTrue(first.zones.isEmpty())
        assertNull(first.zoneBounds)
    }

    @Test
    fun `an older server without lead shows no row of four`() {
        assertTrue(changed("walk") { remove("lead") }.lead.isEmpty())
    }

    @Test
    fun `an older server without the drawing still has its figures`() {
        val walk = changed("walk") { remove("drawing") }
        assertEquals(715.0, walk.hero!!.figure.value!!, 0.0)
        assertNull(walk.times)
        assertNull(walk.heartRate)
        assertTrue(walk.route.isEmpty() && walk.zones.isEmpty())
    }

    @Test
    fun `a figure the server names but does not send is left out`() {
        val walk = changed("walk") {
            put("lead", JSONArray(listOf("distance", "steps")))
            put("hero", "speed")
            getJSONObject("figures").getJSONObject("steps").put("value", JSONObject.NULL)
        }
        assertEquals(listOf("distance"), walk.lead.map { it.key })
        assertNull(walk.hero)
    }

    @Test
    fun `an answer that is no activity is refused`() {
        assertThrows(JSONException::class.java) { WorkoutPage.parse("""{"localDate":"2026-09-05"}""") }
    }
}
