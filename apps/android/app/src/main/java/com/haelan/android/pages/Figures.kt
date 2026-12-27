package com.haelan.android.pages

import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.GlanceStripDay
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// The figures the pages share, as the server sends them: core's PageFigure for a day
// (packages/core/src/query/pageFigure.ts) and its PeriodFigure for a period (periodFigure.ts). Every
// verdict is the server's. A usual range with too little history behind it is no range to draw, so
// it is read as null; a verdict word the app does not know is read as no verdict.

/** One figure of one day or night. [strip] is the seven days up to it, or empty. */
data class DayFigure(
    val metric: String,
    val value: Double?,
    val unit: String,
    val precision: Int,
    val usual: GlanceBaseline?,
    val standing: GlanceStanding?,
    val judged: GlanceJudgement?,
    val strip: List<GlanceStripDay>,
)

/** One day or one week of a figure. */
data class PeriodPoint(
    val from: String,
    val to: String,
    val value: Double?,
    val usual: GlanceBaseline?,
    val standing: GlanceStanding?,
    val judged: GlanceJudgement?,
)

/** One figure over a period: its average, and its days. [weekly] is there on a period drawn by weeks. */
data class PeriodFigure(
    val metric: String,
    val unit: String,
    val precision: Int,
    val value: Double?,
    val total: Double?,
    val usual: GlanceBaseline?,
    val standing: GlanceStanding?,
    val judged: GlanceJudgement?,
    val daily: List<PeriodPoint>,
    val weekly: List<PeriodPoint>?,
)

/** Which days a period is about. [to] is its last day, also when that is still to come. */
data class PeriodHeader(val from: String, val to: String, val today: String, val daysSoFar: Int, val partial: Boolean)

/** Each throws [JSONException] on an answer that is not this one. */
fun dayFigure(json: JSONObject) = DayFigure(
    metric = json.getString("metric"),
    value = json.number("value"),
    unit = json.getString("unit"),
    precision = json.getInt("precision"),
    usual = usual(json, "baseline"),
    standing = standing(json),
    judged = judged(json),
    strip = if (json.isNull("strip")) emptyList() else json.getJSONArray("strip").objects().map { day ->
        GlanceStripDay(day.getString("localDate"), day.number("value"), usual(day, "band"), standing(day), judged(day))
    },
)

fun periodFigure(json: JSONObject) = PeriodFigure(
    metric = json.getString("metric"),
    unit = json.getString("unit"),
    precision = json.getInt("precision"),
    value = json.number("value"),
    total = json.number("total"),
    usual = usual(json, "usual"),
    standing = standing(json),
    judged = judged(json),
    daily = json.getJSONArray("daily").objects().map(::periodPoint),
    weekly = if (json.isNull("weekly")) null else json.getJSONArray("weekly").objects().map(::periodPoint),
)

fun periodHeader(json: JSONObject) = PeriodHeader(
    from = json.getString("from"),
    to = json.getString("to"),
    today = json.getString("today"),
    daysSoFar = json.getInt("daysSoFar"),
    partial = json.getBoolean("partial"),
)

private fun periodPoint(json: JSONObject) = PeriodPoint(
    from = json.getString("from"),
    to = json.getString("to"),
    value = json.number("value"),
    usual = usual(json, "band"),
    standing = standing(json),
    judged = judged(json),
)

private fun usual(json: JSONObject, key: String): GlanceBaseline? {
    if (json.isNull(key)) return null
    val band = json.getJSONObject(key)
    if (band.getBoolean("thin")) return null
    return GlanceBaseline(band.getDouble("center"), band.getDouble("low"), band.getDouble("high"), thin = false)
}

internal fun standing(json: JSONObject): GlanceStanding? = when (json.word("standing")) {
    "within" -> GlanceStanding.WITHIN
    "above" -> GlanceStanding.ABOVE
    "below" -> GlanceStanding.BELOW
    else -> null
}

internal fun judged(json: JSONObject): GlanceJudgement? = when (json.word("judged")) {
    "better" -> GlanceJudgement.BETTER
    "worse" -> GlanceJudgement.WORSE
    else -> null
}

/** The number under [key], or null where the server has none. */
fun JSONObject.number(key: String): Double? = if (isNull(key)) null else getDouble(key)

/** The object under [key], or null where the server has none. */
fun JSONObject.part(key: String): JSONObject? = if (isNull(key)) null else getJSONObject(key)

fun JSONArray.objects(): List<JSONObject> = (0 until length()).map(::getJSONObject)

private fun JSONObject.word(key: String): String? = if (isNull(key)) null else getString(key)
