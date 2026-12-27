package com.haelan.android.logbook

import com.haelan.android.pages.PageKey
import org.json.JSONArray
import org.json.JSONObject

/** The last four weeks of what the person logged. */
val LOGBOOK = PageKey("logbook/overview")

/** One day's log, as the log sheet reads it. */
fun dayLogKey(day: String) = PageKey("quick-log/day/$day")

/** One of the last 28 days: its mood from 1 to 5, and how often each kind was logged that began and ended on it. */
data class LogbookDay(val localDate: String, val mood: Int?, val counts: Map<String, Int>)

/** Something that lasted, a trip or an illness, as far as it lies in these weeks. [earlier] when it began before them. */
data class LogbookSpan(val kind: String, val from: String, val to: String, val earlier: Boolean)

/** A kind logged in these weeks. [since] is the day it began on, for one that began earlier and reaches into them. */
data class LogbookKind(val kind: String, val times: Int, val since: String?)

/** The server's own count of the last four weeks; the kinds stand in the order it gives them. */
data class LogbookOverview(
    val today: String,
    /** How many days there are with anything logged, of all days up to today. */
    val loggedDays: Int,
    /** On how many of these 28 something was logged, a note alone included. */
    val loggedNow: Int,
    val days: List<LogbookDay>,
    val spans: List<LogbookSpan>,
    val kinds: List<LogbookKind>,
) {
    companion object {
        fun parse(json: String): LogbookOverview {
            val body = JSONObject(json)
            return LogbookOverview(
                today = body.getString("today"),
                loggedDays = body.getInt("loggedDays"),
                loggedNow = body.getJSONObject("logged").getInt("now"),
                days = body.getJSONArray("days").map { day ->
                    LogbookDay(
                        day.getString("localDate"),
                        if (day.isNull("mood")) null else day.getInt("mood"),
                        day.getJSONArray("events").map { it.getString("kind") to it.getInt("count") }.toMap(),
                    )
                },
                spans = body.getJSONArray("spans").map {
                    val from = it.getString("from")
                    LogbookSpan(it.getString("kind"), from, it.getString("to"), earlier = it.getString("startedOn") < from)
                },
                kinds = body.getJSONArray("rows").map {
                    LogbookKind(it.getString("kind"), it.getInt("now"), if (it.isNull("since")) null else it.getString("since"))
                },
            )
        }

        private fun <T> JSONArray.map(read: (JSONObject) -> T): List<T> = (0 until length()).map { read(getJSONObject(it)) }
    }
}

/** A dot in the column of day [at]. [depth] is how far down the row it stands, from 0 to 1. */
data class LogbookDot(val at: Int, val big: Boolean = false, val depth: Float = 0.5f)

/** A line over the columns of [days]; one that began [earlier] comes in from the edge. */
data class LogbookLine(val days: IntRange, val earlier: Boolean)

/** One row of the picture: the moods, or one [kind]. */
data class LogbookRow(val kind: LogbookKind?, val dots: List<LogbookDot>, val lines: List<LogbookLine> = emptyList())

/** So many kinds fit a page of about one screen; the website has them all. */
private const val MOST_KINDS = 4

private const val BEST_MOOD = 5

/**
 * The rows of the picture: the moods first, if there are any, then the first kinds. The server also
 * names a kind that was logged only in the four weeks before, which has nothing to draw.
 */
fun LogbookOverview.rows(): List<LogbookRow> {
    val moods = days.mapIndexedNotNull { at, day ->
        day.mood?.let { LogbookDot(at, depth = (BEST_MOOD - it) / (BEST_MOOD - 1f)) }
    }
    fun at(localDate: String) = days.indexOfFirst { it.localDate == localDate }
    return listOfNotNull(LogbookRow(null, moods).takeIf { moods.isNotEmpty() }) +
        kinds.filter { it.times > 0 || it.since != null }.take(MOST_KINDS).map { kind ->
        LogbookRow(
            kind,
            days.mapIndexedNotNull { at, day -> day.counts[kind.kind]?.let { LogbookDot(at, big = it > 1) } },
            spans.filter { it.kind == kind.kind }.map { LogbookLine(at(it.from)..at(it.to), it.earlier) },
        )
    }
}
