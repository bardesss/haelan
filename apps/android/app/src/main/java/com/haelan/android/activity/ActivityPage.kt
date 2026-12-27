package com.haelan.android.activity

import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.GlanceStripDay
import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.pages.dayFigure
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import com.haelan.android.pages.periodFigure
import com.haelan.android.pages.periodHeader
import org.json.JSONException
import org.json.JSONObject

/** The Active Zone Minutes of a day or a period, by zone. */
data class ZoneMinutes(val fatBurn: Double, val cardio: Double, val peak: Double) {
    val isNothing get() = fatBurn == 0.0 && cardio == 0.0 && peak == 0.0
}

/** What a day of the Activity page has beside its glance: `activity/day/:date`. */
data class ActivityDay(
    val localDate: String,
    val distance: DayFigure,
    val energy: DayFigure,
    val zones: ZoneMinutes?,
    /** The days of the 7 up to this one whose steps a chart draws; null from a server from before it sent them. */
    val stepsDays: List<String>?,
) {
    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): ActivityDay {
            val root = JSONObject(json)
            return ActivityDay(
                localDate = root.getString("localDate"),
                distance = dayFigure(root.getJSONObject("distance")),
                energy = dayFigure(root.getJSONObject("activeEnergy")),
                zones = root.part("zoneMinutes")?.let { ZoneMinutes(it.getDouble("fatBurn"), it.getDouble("cardio"), it.getDouble("peak")) },
                stepsDays = if (root.isNull("stepsDays")) null else root.getJSONArray("stepsDays").let { days -> (0 until days.length()).map(days::getString) },
            )
        }
    }
}

/**
 * The glance of the finished day [date]. A server from before days could be asked for ignores the
 * question and answers with today: that is no answer to this one.
 */
fun pastDay(date: String, json: String): Glance {
    val glance = GlanceParser.parse(json)
    if (glance.today != date) throw JSONException("the answer is about another day")
    return glance
}

/** Whether there is anything of a day to draw. [day] is null when it could not be read. */
fun hasAnything(glance: Glance, day: ActivityDay?): Boolean =
    glance.day.steps.value != null || glance.day.activeMinutes.value != null || glance.day.workouts.isNotEmpty() ||
        day?.distance?.value != null || day?.energy?.value != null || day?.zones?.isNothing == false

/**
 * Whether the 7 days behind [figure], which the server sends beside the glance, have anything to draw. A
 * server from before it sent their [DayFigure.strip] leaves only the steps and active minutes to go by.
 */
fun hasWeek(glance: Glance, figure: DayFigure): Boolean =
    if (figure.strip.isEmpty()) hasWeek(glance, glance.day.steps.strip + glance.day.activeMinutes.strip)
    else figure.strip.any { (glance.finished || it.localDate < glance.today) && it.value != null }

/**
 * Whether the 7 days behind the steps have anything to draw: the chart leaves out a day the watch was barely
 * worn, which the glance does not. Until [day] is there, or with an older server, the glance is all there is.
 */
fun hasStepsWeek(glance: Glance, day: ActivityDay?): Boolean =
    day?.stepsDays?.any { glance.finished || it < glance.today } ?: hasWeek(glance, glance.day.steps.strip)

/**
 * Whether the 7 days behind a figure of this day have anything to draw, going by [strip]. They end on the
 * last finished day, so on somebody's first day there is nothing in them yet.
 */
fun hasWeek(glance: Glance, strip: List<GlanceStripDay>): Boolean =
    glance.finished || strip.any { it.localDate < glance.today && it.value != null }

/** Which way VO2 max went since about three months earlier, as the server judged it. */
enum class Trend { RISING, STEADY, FALLING }

data class Vo2Max(val metric: String, val value: Double, val trend: Trend?)

/** One kind of activity over a period. [distanceMeters] is null for a kind that has none. */
data class Sport(val type: String?, val count: Int, val seconds: Double, val distanceMeters: Double?)

/** The day of a period with the most steps. */
data class BusiestDay(val localDate: String, val steps: Double)

/** The Activity page over more than a day: `activity/period`. */
data class ActivityPeriod(
    val header: PeriodHeader,
    val steps: PeriodFigure,
    val busiest: BusiestDay?,
    /** Active minutes, distance and energy, as far as the person has them. */
    val figures: List<PeriodFigure>,
    /** The figures whose value is a week's, though their days are days. */
    val perWeek: Set<String>,
    /** The kinds of activity, the one done most often first. */
    val sports: List<Sport>,
    val vo2Max: Vo2Max?,
    /** All Active Zone Minutes of the period. */
    val zoneMinutes: Double?,
    /** Whether the period has a figure that only the website shows, such as time spent sitting or a heart rate. */
    val others: Boolean = false,
) {
    /** The figure the server calls [metric]. */
    fun figure(metric: String): PeriodFigure? = (listOf(steps) + figures).firstOrNull { it.metric == metric }

    private val hasMore
        get() = steps.value != null || figure("active_minutes")?.value != null || sports.isNotEmpty() || vo2Max != null ||
            busiest != null || (zoneMinutes ?: 0.0) > 0.0

    /** Distance, floors and energy, which are on the page only when there is nothing else. */
    val alone: List<PeriodFigure>
        get() = if (hasMore) emptyList() else listOf("distance", "floors", "active_energy").mapNotNull(::figure).filter { it.value != null }

    /** Whether the page has nothing to draw, though the website does. */
    val onlyOthers get() = !hasMore && alone.isEmpty() && others

    /** Whether nothing was recorded. */
    val isNothing get() = !hasMore && alone.isEmpty() && !others

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): ActivityPeriod {
            val root = JSONObject(json)
            val figures = root.getJSONArray("figures").objects()
            return ActivityPeriod(
                header = periodHeader(root.getJSONObject("period")),
                steps = periodFigure(root.getJSONObject("hero")),
                busiest = root.part("high")?.let { BusiestDay(it.getString("localDate"), it.getDouble("value")) },
                figures = figures.map(::periodFigure),
                perWeek = figures.filter { it.getString("per") == "week" }.map { it.getString("metric") }.toSet(),
                sports = root.getJSONArray("types").objects().map {
                    Sport(if (it.isNull("type")) null else it.getString("type"), it.getInt("count"), it.getDouble("seconds"), it.number("distanceMeters"))
                },
                vo2Max = root.part("vo2max")?.let { Vo2Max(it.getString("metric"), it.getDouble("latest"), trend(it)) },
                zoneMinutes = root.getJSONArray("more").objects().firstOrNull { it.getString("metric") == "active_zone_minutes" }?.number("total"),
                others = root.getJSONArray("more").objects().any { it.getString("metric") != "active_zone_minutes" && it.number("value") != null } ||
                    // A session the kinds of activity leave out, such as an excluded one.
                    (root.optJSONArray("workouts")?.length() ?: 0) > 0 ||
                    !root.isNull("maxHeartRate") || !root.isNull("cardioLoad") ||
                    root.part("heartRateZones")?.let { zones -> zones.keys().asSequence().any { !zones.isNull(it) } } == true,
            )
        }

        private fun trend(json: JSONObject): Trend? = when (if (json.isNull("trend")) null else json.getString("trend")) {
            "rising" -> Trend.RISING
            "steady" -> Trend.STEADY
            "falling" -> Trend.FALLING
            else -> null
        }
    }
}
