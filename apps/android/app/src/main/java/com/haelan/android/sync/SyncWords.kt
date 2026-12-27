package com.haelan.android.sync

import androidx.health.connect.client.permission.HealthPermission
import com.haelan.android.R
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRunState
import com.haelan.android.SyncStatus
import com.haelan.android.SyncTypes
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/** How the phone's sync is doing, as the ring on Phone sync shows it. */
enum class SyncStanding {
    SENDING,

    /** The last run ended early, or left a kind behind that is switched on. */
    INCOMPLETE,

    /** No kind of data is switched on. */
    OFF,
    NEVER,

    /** The last run is too long ago, by [SyncStatus.isStale]. */
    BEHIND,
    UP_TO_DATE,
}

/** What keeps the sync from being whole. Phone sync shows one at a time, with one button at most. */
sealed interface SyncProblem {
    data object NoHealthConnect : SyncProblem

    /** Health Connect is there, and throws. */
    data object NotResponding : SyncProblem

    /** Health Connect does not let [count] kinds go that are switched on. */
    data class NotAllowed(val count: Int) : SyncProblem

    /** The last run could not send [keys]. */
    data class NotSent(val keys: List<String>) : SyncProblem

    /** The last run ended before it was through. */
    data class Stopped(val error: Throwable) : SyncProblem

    /** Health Connect lets nothing go while the app is closed. */
    data object NotInBackground : SyncProblem

    /** The phone may pause the app, and the sync in the background with it. */
    data object Paused : SyncProblem
}

/** Whether Health Connect keeps the kind [key] from being read. False until the permissions are known. */
internal fun SyncUi.isRefused(key: String): Boolean = SyncEngine.readPermissionOf(key) in missingPermissions

private fun SyncUi.notSent(): List<String> = rows.filter { it.on && run.hasFailed(it.key) }.map { it.key }

private val SyncUi.refusedInBackground: Boolean get() = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND in missingPermissions

internal fun SyncUi.standing(nowMs: Long): SyncStanding = when {
    run.running -> SyncStanding.SENDING
    rows.none { it.on } -> SyncStanding.OFF
    run.stopped != null || notSent().isNotEmpty() -> SyncStanding.INCOMPLETE
    lastRunMs <= 0L -> SyncStanding.NEVER
    SyncStatus.isStale(lastRunMs, nowMs) -> SyncStanding.BEHIND
    else -> SyncStanding.UP_TO_DATE
}

/**
 * The most serious problem, or null. A session that is over is not among them: the app goes on to
 * sign-in by itself. What the last run left behind is no problem while the next one is going.
 */
internal fun SyncUi.problem(): SyncProblem? {
    when (noAnswer) {
        NoAnswer.MISSING -> return SyncProblem.NoHealthConnect
        NoAnswer.SILENT -> return SyncProblem.NotResponding
        null -> Unit
    }
    val refused = rows.count { it.on && isRefused(it.key) }
    if (refused > 0) return SyncProblem.NotAllowed(refused)
    if (!run.running) {
        run.stopped?.let { return SyncProblem.Stopped(it) }
        notSent().let { if (it.isNotEmpty()) return SyncProblem.NotSent(it) }
    }
    return when {
        refusedInBackground -> SyncProblem.NotInBackground
        !inBackground -> SyncProblem.Paused
        else -> null
    }
}

/** How far a run is, 0 to 1. */
internal fun SyncRunState.Status.progress(): Float =
    if (sending.isEmpty()) 0f else sending.count { marks[it]?.answered == true } / sending.size.toFloat()

/** The group What to sync opens with: the first with something wrong in it, or else the first. */
internal fun SyncUi.firstGroup(): SyncGroupName =
    rows.firstOrNull { it.on && (isRefused(it.key) || it.problem != null) }?.group ?: SyncGroupName.ACTIVITY

/** Every text [SyncWords] asks for, and its resource. A map for the reason GLANCE_STRING_IDS is one. */
internal val SYNC_STRING_IDS: Map<String, Int> = mapOf(
    "phone_sync_sending" to R.string.phone_sync_sending,
    "phone_sync_incomplete" to R.string.phone_sync_incomplete,
    "phone_sync_none_on" to R.string.phone_sync_none_on,
    "phone_sync_never" to R.string.phone_sync_never,
    "phone_sync_behind" to R.string.phone_sync_behind,
    "phone_sync_up_to_date" to R.string.phone_sync_up_to_date,
    "phone_sync_sent_today" to R.string.phone_sync_sent_today,
    "phone_sync_sent_day" to R.string.phone_sync_sent_day,
    "phone_sync_checked_today" to R.string.phone_sync_checked_today,
    "phone_sync_checked_day" to R.string.phone_sync_checked_day,
    "status_never" to R.string.status_never,
    "phone_sync_count" to R.string.phone_sync_count,
    "phone_sync_no_health_connect" to R.string.phone_sync_no_health_connect,
    "perm_no_answer" to R.string.perm_no_answer,
    "phone_sync_not_allowed_one" to R.string.phone_sync_not_allowed_one,
    "phone_sync_not_allowed_other" to R.string.phone_sync_not_allowed_other,
    "phone_sync_not_sent" to R.string.phone_sync_not_sent,
    "phone_sync_not_sent_more" to R.string.phone_sync_not_sent_more,
    "phone_sync_not_in_background" to R.string.phone_sync_not_in_background,
    "phone_sync_paused" to R.string.phone_sync_paused,
    "phone_sync_install" to R.string.phone_sync_install,
    "phone_sync_allow" to R.string.phone_sync_allow,
    "phone_sync_open_health_connect" to R.string.phone_sync_open_health_connect,
    "phone_sync_routes_waiting" to R.string.phone_sync_routes_waiting,
    "phone_sync_on" to R.string.phone_sync_on,
    "phone_sync_off" to R.string.phone_sync_off,
    "phone_sync_not_always" to R.string.phone_sync_not_always,
    "shell_error_retry" to R.string.shell_error_retry,
    "more_settings" to R.string.more_settings,
    "skip_no_permission" to R.string.skip_no_permission,
    "section_activity" to R.string.section_activity,
    "section_body" to R.string.section_body,
    "section_heart" to R.string.section_heart,
    "type_steps" to R.string.type_steps,
    "type_distance" to R.string.type_distance,
    "type_elevation" to R.string.type_elevation,
    "type_active_energy" to R.string.type_active_energy,
    "type_basal" to R.string.type_basal,
    "type_exercise" to R.string.type_exercise,
    "type_sleep" to R.string.type_sleep,
    "type_weight" to R.string.type_weight,
    "type_height" to R.string.type_height,
    "type_body_fat" to R.string.type_body_fat,
    "type_lean_mass" to R.string.type_lean_mass,
    "type_bone_mass" to R.string.type_bone_mass,
    "type_body_water" to R.string.type_body_water,
    "type_body_temp" to R.string.type_body_temp,
    "type_glucose" to R.string.type_glucose,
    "type_hydration" to R.string.type_hydration,
    "type_nutrition" to R.string.type_nutrition,
    "type_heart_rate" to R.string.type_heart_rate,
    "type_resting" to R.string.type_resting,
    "type_hrv" to R.string.type_hrv,
    "type_spo2" to R.string.type_spo2,
    "type_breathing" to R.string.type_breathing,
    "type_vo2" to R.string.type_vo2,
)

/**
 * The words of Phone sync and What to sync. [strings] finds a text by its resource name, and
 * [reasonFor] words an error as every failed exchange is worded.
 */
class SyncWords(
    private val strings: Strings,
    private val locale: Locale,
    private val reasonFor: (Throwable) -> String,
) {
    private fun text(key: String, vararg args: Pair<String, String>) = strings.get(key, mapOf(*args))

    /** The name of one of [SyncTypes.KEYS]. */
    fun kind(key: String): String = text("type_$key")

    fun group(name: SyncGroupName): String = when (name) {
        SyncGroupName.ACTIVITY -> text("section_activity")
        SyncGroupName.BODY -> text("section_body")
        SyncGroupName.HEART -> text("section_heart")
    }

    fun standing(standing: SyncStanding): String = when (standing) {
        SyncStanding.SENDING -> text("phone_sync_sending")
        SyncStanding.INCOMPLETE -> text("phone_sync_incomplete")
        SyncStanding.OFF -> text("phone_sync_none_on")
        SyncStanding.NEVER -> text("phone_sync_never")
        SyncStanding.BEHIND -> text("phone_sync_behind")
        SyncStanding.UP_TO_DATE -> text("phone_sync_up_to_date")
    }

    /** The line under it: how far a run is, or when the last one was. Null when there was none. */
    fun detail(ui: SyncUi, nowMs: Long, zone: ZoneId): String? {
        if (ui.run.running) return count(ui.run.sending.count { ui.run.marks[it]?.answered == true }, ui.run.sending.size)
        if (ui.lastRunMs <= 0L) return null
        return last(ui.lastRunMs, sent = ui.rows.any { it.on && it.lastMs == ui.lastRunMs && !it.empty }, nowMs, zone)
    }

    /** When a run was, and whether it [sent] anything: often there is nothing new to send. */
    private fun last(atMs: Long, sent: Boolean, nowMs: Long, zone: ZoneId): String {
        fun day(ms: Long) = Instant.ofEpochMilli(ms).atZone(zone).toLocalDate()
        val time = GlanceFormat.clock(atMs, zone)
        val day = day(atMs)
        return if (day == day(nowMs)) text(if (sent) "phone_sync_sent_today" else "phone_sync_checked_today", "time" to time)
        else text(
            if (sent) "phone_sync_sent_day" else "phone_sync_checked_day",
            "day" to GlanceFormat.headerDate(day.toString(), locale, short = true), "time" to time,
        )
    }

    private fun count(part: Int, of: Int) = text("phone_sync_count", "part" to "$part", "of" to "$of")

    /** How many of [rows] are switched on. */
    fun switchedOn(rows: List<SyncRow>): String = count(rows.count { it.on }, rows.size)

    fun routes(waiting: Int): String = text("phone_sync_routes_waiting", "count" to "$waiting")

    fun background(ui: SyncUi): String = when {
        ui.refusedInBackground || ui.noAnswer == NoAnswer.MISSING -> text("phone_sync_off")
        ui.inBackground -> text("phone_sync_on")
        else -> text("phone_sync_not_always")
    }

    fun problem(problem: SyncProblem): String = when (problem) {
        SyncProblem.NoHealthConnect -> text("phone_sync_no_health_connect")
        SyncProblem.NotResponding -> text("perm_no_answer")
        is SyncProblem.NotAllowed ->
            text(if (problem.count == 1) "phone_sync_not_allowed_one" else "phone_sync_not_allowed_other", "count" to "${problem.count}")
        is SyncProblem.NotSent -> {
            val first = kind(problem.keys.first())
            if (problem.keys.size == 1) text("phone_sync_not_sent", "kind" to first)
            else text("phone_sync_not_sent_more", "kind" to first, "count" to "${problem.keys.size - 1}")
        }
        is SyncProblem.Stopped -> reasonFor(problem.error)
        SyncProblem.NotInBackground -> text("phone_sync_not_in_background")
        SyncProblem.Paused -> text("phone_sync_paused")
    }

    /**
     * What the button beside it says, or null for one that only needs a moment. [askedInVain]: Health Connect was asked and gave nothing, which
     * is also what it does once it no longer shows its question. Its own settings are the way then.
     */
    fun solution(problem: SyncProblem, askedInVain: Boolean): String? = when (problem) {
        SyncProblem.NoHealthConnect -> text("phone_sync_install")
        SyncProblem.NotResponding -> null
        is SyncProblem.NotAllowed, SyncProblem.NotInBackground ->
            text(if (askedInVain) "phone_sync_open_health_connect" else "phone_sync_allow")
        is SyncProblem.NotSent, is SyncProblem.Stopped -> text("shell_error_retry")
        SyncProblem.Paused -> text("more_settings")
    }

    /**
     * Why a kind that is switched on does not go. Without a reason, when it last did, if it was left
     * behind while others went. Null for a kind that keeps up.
     */
    fun why(ui: SyncUi, row: SyncRow, nowMs: Long, zone: ZoneId): String? = when {
        !row.on -> null
        ui.isRefused(row.key) -> text("skip_no_permission")
        row.problem != null -> row.problem
        ui.run.running || SyncStatus.isStale(ui.lastRunMs, nowMs) || !SyncStatus.isStale(row.lastMs, nowMs) -> null
        row.lastMs <= 0L -> text("status_never")
        else -> last(row.lastMs, sent = !row.empty, nowMs, zone)
    }
}
