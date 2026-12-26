package com.haelan.android.recovery

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.RecoveryBand
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.pages.PeriodPoint
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import com.haelan.android.pages.periodFigure
import com.haelan.android.pages.periodHeader
import org.json.JSONException
import org.json.JSONObject

/** One day's score, as the server's `glance` answer gives it. */
data class RecoveryDay(
    val localDate: String,
    /** True when [localDate] is already over. */
    val finished: Boolean,
    val score: Double?,
    /** The day [score] is of: the day before while this one has none yet. Null without a score. */
    val scoreDay: String?,
    /** The server's verdict on the score. Null too from a server that does not send it yet. */
    val judged: GlanceJudgement?,
    val band: RecoveryBand?,
) {
    /** The day the page is about: the score's own, so the figures under it are of the same day. */
    val shownDay: String get() = scoreDay ?: localDate

    companion object {
        /**
         * Throws [JSONException] on an answer that is not this one, and on one for another day than
         * [asked]: a server from before `?day=` ignores it and answers with today.
         */
        fun parse(json: String, asked: String? = null): RecoveryDay {
            val body = JSONObject(json)
            val localDate = body.getString("today")
            if (asked != null && localDate != asked) throw JSONException("asked for $asked, answered with $localDate")
            val recovery = body.getJSONObject("recovery")
            val index = recovery.getJSONObject("index")
            val score = index.number("value")
            return RecoveryDay(
                localDate = localDate,
                finished = body.getBoolean("finished"),
                score = score,
                scoreDay = if (score == null || index.isNull("asOfDate")) null else index.getString("asOfDate"),
                judged = when (recovery.word("indexJudged")) {
                    "better" -> GlanceJudgement.BETTER
                    "worse" -> GlanceJudgement.WORSE
                    else -> null
                },
                band = recovery.word("band")?.let { word -> RecoveryBand.entries.firstOrNull { it.name.lowercase() == word } },
            )
        }
    }
}

/** The highest or the lowest score of a period, and its day. */
data class RecoveryExtreme(val localDate: String, val value: Double)

/** The server's `recovery/period` answer: the score over a period, and the four figures it is made from. */
data class RecoveryPeriod(
    val header: PeriodHeader,
    val score: PeriodFigure,
    /** In the order the page shows them. One the person has no readings of is left out. */
    val figures: List<PeriodFigure>,
    val highest: RecoveryExtreme?,
    val lowest: RecoveryExtreme?,
) {
    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): RecoveryPeriod {
            val body = JSONObject(json)
            val given = body.getJSONArray("figures").objects().map(::periodFigure) + listOfNotNull(body.part("sleep")?.let(::periodFigure))
            return RecoveryPeriod(
                header = periodHeader(body.getJSONObject("period")),
                score = periodFigure(body.getJSONObject("hero")),
                figures = RecoveryFigure.entries.mapNotNull { kind -> given.firstOrNull { it.metric in kind.metrics } },
                highest = body.part("high")?.let(::extreme),
                lowest = body.part("low")?.let(::extreme),
            )
        }

        private fun extreme(json: JSONObject) = RecoveryExtreme(json.getString("localDate"), json.getDouble("value"))
    }
}

/** What the score is made from. Breathing comes under one of two names, for the sleeping hours or the whole night. */
enum class RecoveryFigure(vararg names: String) {
    HRV("daily_hrv"),
    RESTING_HEART_RATE("resting_heart_rate"),
    SLEEP("sleep_week_minutes"),
    BREATHING("respiratory_rate", "sleep_respiratory_rate");

    val metrics: Set<String> = names.toSet()

    companion object {
        fun of(figure: PeriodFigure): RecoveryFigure? = entries.firstOrNull { figure.metric in it.metrics }
    }
}

/** This figure on one day, or null when it has no reading there. */
fun PeriodFigure.on(localDate: String): PeriodPoint? = daily.firstOrNull { it.from == localDate && it.value != null }

private fun JSONObject.word(key: String): String? = if (isNull(key)) null else getString(key)
