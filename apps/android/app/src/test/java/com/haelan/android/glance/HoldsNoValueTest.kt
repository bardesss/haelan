package com.haelan.android.glance

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When a dashboard has nothing on it at all, which is somebody's first day. */
class HoldsNoValueTest {

    private val todayJson = glanceFixture("today.json")
    private val emptyJson = glanceFixture("empty.json")

    /** empty.json with one thing added: each of the web's clauses, alone, is enough to show the page. */
    private fun emptyWith(edit: (JSONObject) -> Unit) =
        GlanceParser.parse(JSONObject(emptyJson).also(edit).toString())

    @Test
    fun `any one thing to show is not the first run`() {
        assertTrue(holdsNoValue(GlanceParser.parse(emptyJson)))
        val today = JSONObject(todayJson)
        val cases = mapOf<String, (JSONObject) -> Unit>(
            "sleep" to { it.put("sleep", today.get("sleep")) },
            "heart rate" to {
                it.getJSONObject("day").getJSONObject("heartRate")
                    .put("points", today.getJSONObject("day").getJSONObject("heartRate").getJSONArray("points"))
            },
            "a workout" to {
                it.getJSONObject("day").put("workouts", JSONArray().put(firstWorkout()))
            },
            "index" to { it.getJSONObject("recovery").getJSONObject("index").put("value", 61) },
            "resting heart rate" to { it.getJSONObject("recovery").getJSONObject("restingHeartRate").put("value", 55) },
            "hrv" to { it.getJSONObject("recovery").getJSONObject("hrv").put("value", 40) },
            "respiratory rate" to {
                val figure = JSONObject(it.getJSONObject("recovery").getJSONObject("hrv").toString()).put("value", 14.2)
                it.getJSONObject("recovery").put("respiratoryRate", figure)
            },
            "steps" to { it.getJSONObject("day").getJSONObject("steps").put("value", 12) },
            "active minutes" to { it.getJSONObject("day").getJSONObject("activeMinutes").put("value", 3) },
        )
        for ((name, edit) in cases) assertFalse(name, holdsNoValue(emptyWith(edit)))
    }

    @Test
    fun `something worth noting alone is still the first run`() {
        // The web's rule: the strip is an extra over the figures, so with none to show it is not shown.
        val items = """[{"kind":"weight","value":84100,"direction":null,"gapDays":9}]"""
        val noted = GlanceParser.parse(JSONObject(emptyJson).put("worthNoting", JSONArray(items)).toString())
        assertEquals(1, noted.worthNoting.size)
        assertTrue(holdsNoValue(noted))
    }

    /** A workout as the server sends one, from the fixture that has any. */
    private fun firstWorkout(): JSONObject {
        for (name in listOf("today.json", "past-day.json", "today-quick-log.json")) {
            val workouts = JSONObject(glanceFixture(name)).getJSONObject("day").getJSONArray("workouts")
            if (workouts.length() > 0) return workouts.getJSONObject(0)
        }
        error("no fixture carries a workout")
    }
}
