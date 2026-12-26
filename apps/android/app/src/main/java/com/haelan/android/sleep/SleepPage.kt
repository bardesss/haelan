package com.haelan.android.sleep

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceNightSegment
import com.haelan.android.glance.geometry.hypnoStageOf
import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.pages.dayFigure
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import com.haelan.android.pages.periodFigure
import com.haelan.android.pages.periodHeader
import com.haelan.android.ui.geometry.StackedPoint
import com.haelan.android.ui.points
import org.json.JSONException
import org.json.JSONObject
import java.time.ZoneOffset

/** Where the figures of a period of sleep come from; every chart opened from this page names it. */
const val SLEEP_PERIOD = "sleep/period"

/** The night of [end], or the [span] that ends on it. The date is the server's, never the phone's. */
fun sleepKey(span: Span, end: String): PageKey =
    if (span == Span.DAY) PageKey("night/$end") else PageKey("$SLEEP_PERIOD?range=${span.range}&anchor=$end")

/** The last day of the period [source] asks for. */
fun anchorOf(source: PageKey): String = source.path.substringAfter("anchor=").substringBefore('&')

/** The time in each stage, each null when it was not measured. */
data class Stages<T>(val deep: T?, val light: T?, val rem: T?, val awake: T?) {
    val all: List<T> get() = listOfNotNull(deep, light, rem, awake)
}

/** One night (`night/:date`, NightDetail in packages/core). A figure without a value is null. */
data class NightPage(
    val date: String,
    val startMs: Long,
    val endMs: Long,
    /** The offsets the two ends were recorded under: a night slept elsewhere keeps its own clock. */
    val bedOffset: ZoneOffset,
    val wakeOffset: ZoneOffset,
    val segments: List<GlanceNightSegment>,
    val asleep: DayFigure?,
    val stages: Stages<DayFigure>,
    val efficiency: DayFigure?,
    val lowestHeartRate: DayFigure?,
    val breathing: DayFigure?,
    val skinTemperature: DayFigure?,
    /** How far [skinTemperature] is from the person's own usual, as the server works it out. */
    val skinDifference: Double?,
) {
    /** Whether there is a hypnogram to draw. */
    val isStaged: Boolean get() = segments.any { hypnoStageOf(it.stage) != null }

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): NightPage {
            val body = JSONObject(json)
            val night = body.getJSONObject("night")
            val figures = body.getJSONObject("figures")
            val morning = body.getJSONObject("morning")
            return NightPage(
                date = body.getString("localDate"),
                startMs = night.getLong("startMs"),
                endMs = night.getLong("endMs"),
                bedOffset = ZoneOffset.ofTotalSeconds(night.getInt("startOffsetMinutes") * 60),
                wakeOffset = ZoneOffset.ofTotalSeconds(night.getInt("endOffsetMinutes") * 60),
                segments = night.getJSONArray("segments").objects()
                    .map { GlanceNightSegment(it.getString("stage"), it.getLong("startMs"), it.getLong("endMs")) },
                asleep = figures.figure("asleep"),
                stages = Stages(figures.figure("deep"), figures.figure("light"), figures.figure("rem"), figures.figure("awake")),
                efficiency = figures.figure("efficiency"),
                lowestHeartRate = body.part("traces")?.part("heartRate")?.figure("lowestFigure"),
                breathing = morning.figure("breathing"),
                skinTemperature = morning.figure("skinTemperature"),
                skinDifference = morning.number("skinTemperatureDeviation"),
            )
        }

        private fun JSONObject.figure(key: String): DayFigure? = part(key)?.let(::dayFigure)?.takeIf { it.value != null }
    }
}

/** A stretch of nights (`sleep/period`, SleepPeriodDetail in packages/core). */
data class SleepPeriod(
    val header: PeriodHeader,
    val asleep: PeriodFigure,
    val stages: Stages<PeriodFigure>,
    val bedtime: PeriodFigure?,
    val waketime: PeriodFigure?,
    val efficiency: PeriodFigure?,
    /** Every figure of the answer, for the chart of any of them. */
    private val figures: List<PeriodFigure>,
) {
    fun figure(metric: String): PeriodFigure? = figures.firstOrNull { it.metric == metric }

    /**
     * The nights, or the weeks of a year, as bars: deep, light and REM sleep from the bottom up,
     * and as a fourth part the whole of a night nobody staged. Empty when none was.
     */
    fun bars(): List<StackedPoint> {
        val staged = listOf(stages.deep, stages.light, stages.rem)
            .map { stage -> (stage?.daily.orEmpty() + stage?.weekly.orEmpty()).associate { (it.from to it.to) to it.value } }
        val bars = asleep.points().map { night ->
            val parts = staged.map { it[night.from to night.to] }
            StackedPoint(night.from, night.to, parts + if (parts.all { it == null }) night.value else null)
        }
        return if (bars.all { bar -> bar.parts.take(staged.size).all { it == null } }) emptyList() else bars
    }

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): SleepPeriod {
            val body = JSONObject(json)
            val asleep = periodFigure(body.getJSONObject("hero"))
            val stages = body.part("stages")
            val schedule = body.part("schedule")
            fun JSONObject?.figure(key: String) = this?.part(key)?.let(::periodFigure)?.takeIf { it.value != null }
            fun list(key: String) = if (body.isNull(key)) emptyList() else body.getJSONArray(key).objects().map(::periodFigure)
            val times = Stages(stages.figure("deep"), stages.figure("light"), stages.figure("rem"), stages.figure("awake"))
            val bedtime = schedule.figure("bedtime")
            val waketime = schedule.figure("waketime")
            // In this order: of a year, `more` repeats a figure without its days.
            val all = listOf(asleep) + times.all + listOfNotNull(bedtime, waketime) + list("figures") + list("mornings") + list("more")
            return SleepPeriod(
                header = periodHeader(body.getJSONObject("period")),
                asleep = asleep,
                stages = times,
                bedtime = bedtime,
                waketime = waketime,
                efficiency = all.firstOrNull { it.metric == "sleep_efficiency" && it.value != null },
                figures = all,
            )
        }
    }
}
