package com.haelan.android.workout

import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.dayFigure
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import org.json.JSONObject

/** One figure of an activity. Its strip is this activity and up to nine of its type before it, oldest first. */
data class WorkoutFigure(
    /** What the server calls it on this page; [DayFigure.metric] is what it is worded by. */
    val key: String,
    val figure: DayFigure,
    /** A pace: the smaller it is, the faster. */
    val lowerIsBetter: Boolean,
)

/** When an activity ran, each end in the zone it was recorded in. */
data class WorkoutTimes(val startMs: Long, val endMs: Long, val startOffsetMinutes: Int, val endOffsetMinutes: Int)

data class RoutePoint(val latitude: Double, val longitude: Double)

/** A mean heart rate, [atSeconds] after the start. */
data class Beat(val atSeconds: Int, val bpm: Double)

/** The heart rate over an activity. Two beats twice [everySeconds] apart or more have a gap between them. */
data class HeartRate(val everySeconds: Int, val beats: List<Beat>)

/** Where the zones above light begin. */
data class ZoneBounds(val moderate: Double, val vigorous: Double, val peak: Double)

enum class Zone { LIGHT, MODERATE, VIGOROUS, PEAK }

/** The best set of an exercise. At least one of these is known; what is null was not logged. */
data class BestSet(val kg: Double?, val reps: Double?, val seconds: Double?)

/** An exercise with how many [sets] of it were done, warm-ups aside. */
data class Exercise(val name: String, val sets: Int, val best: BestSet?)

/** What another app, [source], logged of a workout: the [first] of [total] exercises, in the order they were done. */
data class Exercises(val source: String, val total: Int, val first: List<Exercise>)

/** The page of one activity, as `workout/:id` sends it. */
data class WorkoutPage(
    val localDate: String,
    val type: String?,
    /** The watch's own figures are still to come. */
    val pending: Boolean,
    /** The figures that come from the phone's readings instead of the watch, by key. */
    val filled: Set<String>,
    val hero: WorkoutFigure?,
    /** At most four, chosen by the server; none from a server before that. */
    val lead: List<WorkoutFigure>,
    val highestHeartRate: DayFigure?,
    val zoneBounds: ZoneBounds?,
    /** The zones follow from the person's age and resting heart rate; the watch did not give any. */
    val zonesEstimated: Boolean,
    /** This and what follows are empty from a server before them. */
    val times: WorkoutTimes?,
    val route: List<RoutePoint>,
    val heartRate: HeartRate?,
    /** Whole minutes in each zone that has any. */
    val zones: Map<Zone, Double>,
    /** Null without sets, and from a server before them. */
    val exercises: Exercises?,
) {
    companion object {
        /** Throws [org.json.JSONException] on an answer that is not this one. */
        fun parse(json: String): WorkoutPage {
            val page = JSONObject(json)
            val figures = page.getJSONObject("figures")
            fun figure(key: String): WorkoutFigure? = figures.part(key)?.let {
                WorkoutFigure(key, dayFigure(it), lowerIsBetter = it.optString("direction") == "down")
            }?.takeIf { it.figure.value != null }
            val drawing = page.part("drawing")
            return WorkoutPage(
                localDate = page.getString("localDate"),
                type = if (page.isNull("exerciseType")) null else page.getString("exerciseType"),
                pending = page.optBoolean("pending"),
                filled = page.words("filled").toSet(),
                hero = figure(page.getString("hero")),
                lead = page.words("lead").mapNotNull(::figure),
                highestHeartRate = figure("highestHeartRate")?.figure,
                zoneBounds = page.part("zoneBounds")?.let {
                    ZoneBounds(it.getDouble("moderateMin"), it.getDouble("vigorousMin"), it.getDouble("peakMin"))
                },
                zonesEstimated = page.optBoolean("zoneFormula"),
                times = drawing?.let {
                    WorkoutTimes(it.getLong("startMs"), it.getLong("endMs"), it.getInt("startOffsetMinutes"), it.getInt("endOffsetMinutes"))
                },
                route = drawing?.getJSONArray("route")?.let { points ->
                    (0 until points.length()).map(points::getJSONArray).map { RoutePoint(it.getDouble(0), it.getDouble(1)) }
                }.orEmpty(),
                heartRate = drawing?.part("heartRate")?.let { line ->
                    HeartRate(line.getInt("everySeconds"), line.getJSONArray("points").objects().map { Beat(it.getInt("elapsedSeconds"), it.getDouble("value")) })
                },
                zones = drawing?.part("zones")?.let { zones ->
                    Zone.entries.mapNotNull { zone -> zones.number(zone.name.lowercase())?.takeIf { it > 0 }?.let { zone to it } }.toMap()
                }.orEmpty(),
                exercises = page.part("exercises")?.let { logged ->
                    Exercises(logged.getString("source"), logged.getInt("total"), logged.getJSONArray("first").objects().map(::exercise))
                },
            )
        }

        private fun exercise(one: JSONObject) = Exercise(
            one.getString("name"), one.getInt("sets"),
            one.part("best")?.let { BestSet(it.number("kg"), it.number("reps"), it.number("seconds")) },
        )
    }
}

/** The words of the list under [key], or none where the server does not send it. */
private fun JSONObject.words(key: String): List<String> =
    optJSONArray(key)?.let { list -> (0 until list.length()).map(list::getString) }.orEmpty()
