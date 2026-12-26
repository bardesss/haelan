package com.haelan.android.more

import com.haelan.android.glance.WorthNoting
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.format.WorthNotingWords
import com.haelan.android.sync.SyncUi
import org.json.JSONException
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * The numbers on More's tiles, as the server's `more` answer gives them (MoreOverview in
 * packages/core/src/query/moreOverview.ts). A number it does not have yet is null.
 */
data class MorePage(
    val bodyAge: Double?,
    /** How many vitals are outside their usual, of how many, on [healthDay]: yesterday's while today has none. */
    val health: Pair<Int, Int>?,
    val healthDay: String?,
    val weightGrams: Double?,
    val weightDay: String?,
    /** Whether this person has a Nutrition page at all. */
    val hasNutrition: Boolean,
    val kcal: Double?,
    val kcalDay: String?,
    val loggedToday: Int,
    val record: WorthNoting?,
) {
    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): MorePage {
            val body = JSONObject(json)
            fun part(key: String): JSONObject? = if (body.isNull(key)) null else body.getJSONObject(key)
            val nutrition = part("nutrition")
            val health = part("health")
            val weight = part("weight")
            return MorePage(
                bodyAge = part("bodyAge")?.getDouble("years"),
                health = health?.let { it.getInt("outside") to it.getInt("of") },
                healthDay = health?.getString("localDate"),
                weightGrams = weight?.getDouble("grams"),
                weightDay = weight?.getString("localDate"),
                hasNutrition = nutrition != null,
                kcal = nutrition?.let { if (it.isNull("kcal")) null else it.getDouble("kcal") },
                kcalDay = nutrition?.let { if (it.isNull("localDate")) null else it.getString("localDate") },
                loggedToday = body.getJSONObject("logbook").getInt("today"),
                record = part("records")?.let(::record),
            )
        }

        private fun record(json: JSONObject): WorthNoting {
            val newest = json.getJSONObject("newest")
            val value = json.getDouble("value")
            return if (newest.getString("of") == "day") WorthNoting.DayRecord(newest.getString("metric"), value, more = 0)
            else WorthNoting.SessionRecord(newest.getString("category"), newest.getString("kind"), value, more = 0)
        }
    }
}

/** How the sources are doing, as the website's own status line judges it (StatusControl.tsx). */
sealed interface SourceState {
    data object Ok : SourceState
    data object Syncing : SourceState
    data class Problems(val count: Int) : SourceState

    /** Nothing is connected yet. */
    data object None : SourceState

    companion object {
        /** From an `/api/status` answer; null when it is not one. */
        fun parse(json: String): SourceState? = try {
            val body = JSONObject(json)
            val problems = body.getInt("problems")
            when {
                body.optJSONObject("sync")?.optBoolean("running") == true -> Syncing
                problems > 0 -> Problems(problems)
                body.getJSONArray("connections").length() == 0 -> None
                else -> Ok
            }
        } catch (e: JSONException) {
            null
        }
    }
}

/**
 * Whether a kind of data that is switched on could not be sent. One the phone does not allow, or the
 * server is too old for, is left out rather than failed, and Phone sync says so in its own row.
 */
internal fun SyncUi.hasProblem(): Boolean = rows.any { it.on && run.hasFailed(it.key) }

/** More's figures and states in words. [strings] finds a text by its resource name. */
class MoreWords(private val strings: Strings, private val locale: Locale) {

    private val records = WorthNotingWords(strings, locale)

    private fun number(value: Double, precision: Int = 0) = GlanceFormat.number(value, locale, precision)

    fun bodyAge(page: MorePage): String? = page.bodyAge?.let { number(it, 1) }

    fun health(page: MorePage): String? = page.health?.let { (outside, of) ->
        strings.get("more_health_figure", mapOf("outside" to "$outside", "of" to "$of"))
    }

    /** The unit is written out, as the website's kg() writes it: it is the same in every language. */
    fun weight(page: MorePage): String? = page.weightGrams?.let { "${number(it / 1000, 1)}\u00A0kg" }

    fun nutrition(page: MorePage): String? =
        page.kcal?.let { "${number(it)}\u00A0${strings.get("activity_units_kcal_short", emptyMap())}" }

    fun logbook(page: MorePage): String =
        strings.get("more_logged_today", mapOf("count" to "${page.loggedToday}"))

    /** The day a number is from, or null when that is [today] and needs no saying. */
    fun day(localDate: String?, today: String?): String? =
        localDate?.takeIf { it != today }?.let { GlanceFormat.headerDate(it, locale, short = true) }

    /** Null as well for a record this version has no words for. */
    fun record(page: MorePage): String? =
        page.record?.let { records.lines(listOf(it), day = "").firstOrNull()?.value }

    fun sources(state: SourceState): String = when (state) {
        SourceState.Ok -> strings.get("more_status_ok", emptyMap())
        SourceState.Syncing -> strings.get("more_status_syncing", emptyMap())
        SourceState.None -> strings.get("more_status_none", emptyMap())
        is SourceState.Problems -> problems(state.count)
    }

    fun problems(count: Int): String = strings.get(
        if (count == 1) "more_status_problems_one" else "more_status_problems_other",
        mapOf("count" to "$count"),
    )

    /** When the phone last sent: the time today, the day before that. */
    fun lastSync(sync: SyncUi, nowMs: Long, zone: ZoneId): String = when {
        sync.run.running -> strings.get("sync_working", emptyMap())
        sync.lastRunMs <= 0L -> strings.get("status_never", emptyMap())
        else -> {
            val day = Instant.ofEpochMilli(sync.lastRunMs).atZone(zone).toLocalDate()
            if (day == Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()) GlanceFormat.clock(sync.lastRunMs, zone)
            else GlanceFormat.headerDate(day.toString(), locale, short = true)
        }
    }

    /** What the bar's dot stands for, or null without a dot: the sources and the phone's own sync together. */
    fun wrong(sources: SourceState?, sync: SyncUi): String? {
        val count = ((sources as? SourceState.Problems)?.count ?: 0) + if (sync.hasProblem()) 1 else 0
        return if (count == 0) null else problems(count)
    }
}
