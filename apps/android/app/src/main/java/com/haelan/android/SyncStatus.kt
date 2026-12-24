package com.haelan.android

import android.content.SharedPreferences

/**
 * When each type last reached the instance, and why the last run left it out if it did, in a form
 * the screen can read.
 *
 * A background run that Doze stops leaves no failure behind, so the only trace of a silent
 * gap is a timestamp that stops moving. The timestamps live in the same preferences as the
 * toggles, under keys no toggle uses, and the worker writes them through the same functions
 * the button does, so a day without any run reads as stale on every row.
 *
 * A skip is kept here and nowhere else: a grant can come after a restart, or after a run only the
 * worker knows of, and has to find it.
 */
object SyncStatus {

    private const val DAY_MS = 24L * 60L * 60L * 1000L

    /** Where the last finished run for one toggle is kept, as epoch millis, zero when never. */
    fun lastKey(key: String): String = "last_sync_$key"

    /** Whether that run found nothing to send, kept beside the timestamp above. */
    fun emptyKey(key: String): String = "last_sync_empty_$key"

    /** Why the last run left the type out: the name of a [SyncEngine.Skip], never the sentence. */
    fun skippedWhyKey(key: String): String = "skipped_why_$key"

    /** That run's own time, as epoch millis. */
    fun skippedAtKey(key: String): String = "skipped_at_$key"

    /** A type a run left out: why, and [atMs], the run's own time, which a last-sent time is too. */
    data class Skipped(val why: SyncEngine.Skip, val atMs: Long) {
        /** Whether the type has not synced since, given its last sync at [lastSyncMs]. */
        fun holdsOver(lastSyncMs: Long): Boolean = lastSyncMs <= atMs
    }

    /** The run that began at [atMs] sent the type, or found nothing to send when [empty]. */
    fun finished(prefs: SharedPreferences, key: String, atMs: Long, empty: Boolean) {
        prefs.edit()
            .putLong(lastKey(key), atMs)
            .putBoolean(emptyKey(key), empty)
            .remove(skippedWhyKey(key))
            .remove(skippedAtKey(key))
            .apply()
    }

    /**
     * The run that began at [atMs] left the type out. The last run stays as it was: nothing was
     * read, so the row must not claim a check that never ran.
     */
    fun skipped(prefs: SharedPreferences, key: String, why: SyncEngine.Skip, atMs: Long) {
        prefs.edit()
            .putString(skippedWhyKey(key), why.name)
            .putLong(skippedAtKey(key), atMs)
            .apply()
    }

    /** The type was tried and failed, so what kept it out before no longer does. */
    fun failed(prefs: SharedPreferences, key: String) {
        prefs.edit().remove(skippedWhyKey(key)).remove(skippedAtKey(key)).apply()
    }

    /** The stored skip of one type. Null without one, and for a name this version does not know. */
    fun skipOf(prefs: SharedPreferences, key: String): Skipped? {
        val name = prefs.getString(skippedWhyKey(key), null)
        val why = SyncEngine.Skip.entries.firstOrNull { it.name == name } ?: return null
        val atMs = prefs.getLong(skippedAtKey(key), 0L)
        return if (atMs > 0L) Skipped(why, atMs) else null
    }

    /** Every stored skip the type has not synced since, by toggle. */
    fun skips(prefs: SharedPreferences): Map<String, Skipped> =
        SyncTypes.KEYS.mapNotNull { key ->
            skipOf(prefs, key)?.takeIf { it.holdsOver(prefs.getLong(lastKey(key), 0L)) }?.let { key to it }
        }.toMap()

    /**
     * When the last run that counts for [keys], the types that travel, was; zero when none does.
     *
     * The newest across them, not the oldest: one type that has never had anything in Health
     * Connect would otherwise hold them all at zero for ever. Skips count only when every type has
     * one, because a type without one may have failed and is worth another try. Then the oldest
     * counts, so that no type waits on a run that did not look at it.
     */
    fun lastRunMs(prefs: SharedPreferences, keys: List<String>): Long {
        val newest = keys.maxOfOrNull { prefs.getLong(lastKey(it), 0L) } ?: 0L
        val skips = keys.mapNotNull { skipOf(prefs, it) }
        if (skips.size < keys.size) return newest
        return maxOf(newest, skips.minOfOrNull { it.atMs } ?: 0L)
    }

    /**
     * Whole days between a stored timestamp and now. Zero for the same day and for a clock
     * that moved backwards, because neither is a gap.
     */
    fun daysSince(lastMs: Long, nowMs: Long): Long {
        if (nowMs <= lastMs) return 0L
        return (nowMs - lastMs) / DAY_MS
    }

    /**
     * Whether a row has no run to show or its last run is at least a day old. The background
     * goes twice a day, so a day without a run is the gap this task makes visible rather than
     * a rounding choice.
     */
    fun isStale(lastMs: Long?, nowMs: Long): Boolean {
        if (lastMs == null || lastMs <= 0L) return true
        return daysSince(lastMs, nowMs) >= 1L
    }

    /**
     * The absolute time a row names beside its relative sentence, so "today" still says
     * when. Day and hour in the device zone, no year: a sync timestamp older than a year
     * is a gap the day count already names.
     */
    fun formatAt(lastMs: Long, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String {
        val at = java.time.Instant.ofEpochMilli(lastMs).atZone(zone)
        val day = at.dayOfMonth.toString()
        val month = at.month.getDisplayName(java.time.format.TextStyle.SHORT, java.util.Locale.ENGLISH)
        val time = at.toLocalTime().format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"))
        return "$day $month $time"
    }
}
