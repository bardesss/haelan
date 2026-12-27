package com.haelan.android.records

import com.haelan.android.pages.PageKey
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import org.json.JSONException
import org.json.JSONObject

/** Of every day there is, so its key has no span and no date. */
val RECORDS = PageKey("all-time")

/** A best on the day it was set. */
data class Mark(val date: String, val value: Double)

/**
 * One record. A day's has no [sport] and no [sessionId], and its [kind] is the server's name of the
 * figure; a workout's kind is "longest", "furthest", "most-climb" or "fastest-" with a distance.
 * [isNew] is the server's word, as on the website. [history] has every best up to this one.
 */
data class PersonalRecord(
    val kind: String,
    val sport: String?,
    val sessionId: String?,
    val date: String,
    val value: Double,
    val isNew: Boolean,
    val history: List<Mark>,
) {
    /** A fastest time, of which the lower is the better. */
    val fastest: Boolean get() = sport != null && kind.startsWith("fastest-")
}

/**
 * What `all-time` answers, core's AllTime (packages/core/src/query/allTime.ts), as far as the app
 * draws it: the best days and then each sport's records, in the server's order, and the [newest].
 */
data class RecordsPage(val records: List<PersonalRecord>, val newest: PersonalRecord?) {
    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): RecordsPage {
            val body = JSONObject(json)
            val days = body.getJSONArray("records").objects().map { record(it, it.getString("metric"), sport = null) }
            val sports = body.getJSONArray("sessionRecords").objects().map { record(it, it.getString("kind"), it.getString("category")) }
            val newest = body.part("newest")?.let { named ->
                when (named.getString("of")) {
                    "day" -> days.firstOrNull { it.kind == named.getString("metric") }
                    "session" -> sports.firstOrNull { it.sport == named.getString("category") && it.kind == named.getString("kind") }
                    else -> null
                }
            }
            return RecordsPage(days + sports, newest)
        }
    }
}

private fun record(json: JSONObject, kind: String, sport: String?) = PersonalRecord(
    kind = kind,
    sport = sport,
    sessionId = if (sport == null) null else json.getString("sessionId"),
    date = json.getString("localDate"),
    value = json.getDouble("value"),
    isNew = json.getBoolean("isNew"),
    history = json.getJSONArray("history").objects().map { Mark(it.getString("localDate"), it.getDouble("value")) },
)
