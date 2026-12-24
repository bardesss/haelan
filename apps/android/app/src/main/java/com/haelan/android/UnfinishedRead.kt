package com.haelan.android

import android.content.SharedPreferences
import java.time.Instant

/**
 * A window read that has begun to send and has not finished, kept per owner and data type.
 *
 * The instance's cursor cannot stand in for this. It is the newest record of the sources the
 * instance has heard from, so after an interruption it says nothing about a source whose records
 * were still waiting on the phone, and a read that starts from it would leave those out for good.
 *
 * The next run goes on from where every source had been sent, not from the beginning: Android
 * stops a background run after some minutes, so a long history read from the start each time would
 * never end. It also means a record that is refused every time costs a few days of data per run
 * and not everything before it, which is why there is no limit on the attempts.
 */
object UnfinishedRead {

    /**
     * [fromMs] is where the read began, [whole] whether that was as far back as the phone would
     * answer, and [reachedMs] the instant before which every source has been sent, null while that
     * is not a day past the start yet. [token] is the change token taken before the first attempt:
     * what changed behind [reachedMs] since then is only in the change feed. [cursorEndMs] is the
     * instance's cursor at the last attempt.
     */
    data class Mark(
        val fromMs: Long,
        val whole: Boolean,
        val reachedMs: Long?,
        val token: String,
        val cursorEndMs: Long?,
    )

    /**
     * How far before [Mark.reachedMs] the next attempt starts. The reach is measured on local
     * clocks (SyncEngine.instantMsOf), up to fourteen hours ahead of the instant itself, and a
     * daily point counts from its midnight.
     */
    const val OVERLAP_MS: Long = 24L * 60L * 60L * 1000L

    /** How far the reach moves before it is written again: a write per request would be waste. */
    const val STEP_MS: Long = 24L * 60L * 60L * 1000L

    /**
     * How far the instance's cursor may drop between two attempts. A source it hears from for the
     * first time lowers it by hours; a restored backup lowers it by whatever was lost.
     */
    const val CURSOR_DROP_MS: Long = 3L * 24L * 60L * 60L * 1000L

    /**
     * The read to go on with, or null when there is nothing to go on from: no mark, or an instance
     * that holds nothing of the type, which a plain first read answers. The read starts over when
     * the phone may now show more of its past than it could, and when the instance went back.
     */
    fun resume(mark: Mark?, cursorEndMs: Long?, fallbackStart: Instant): Mark? {
        if (mark == null || cursorEndMs == null) return null
        val floorMs = fallbackStart.toEpochMilli()
        val wentBack = mark.cursorEndMs != null && cursorEndMs < mark.cursorEndMs - CURSOR_DROP_MS
        return when {
            mark.whole && floorMs < mark.fromMs -> mark.copy(fromMs = floorMs, reachedMs = null, cursorEndMs = cursorEndMs)
            wentBack -> mark.copy(reachedMs = null, cursorEndMs = cursorEndMs)
            else -> mark.copy(cursorEndMs = cursorEndMs)
        }
    }

    /** Where an attempt starts reading, never before what the phone may answer now. */
    fun startOf(mark: Mark, fallbackStart: Instant): Instant {
        val from = if (mark.reachedMs == null) mark.fromMs else maxOf(mark.fromMs, mark.reachedMs - OVERLAP_MS)
        return maxOf(fallbackStart, Instant.ofEpochMilli(from))
    }

    /** One attempt's bookkeeping, written as the read goes so that a killed process leaves it too. */
    class Progress(
        private val prefs: SharedPreferences,
        private val owner: String,
        private val dataTypeId: String,
        private var mark: Mark,
    ) {
        private var written = false

        /** Before the first request, so nothing can land without the mark that explains it. */
        fun sending() {
            if (!written) write()
        }

        /** Every source has been sent up to [ms]. */
        fun reached(ms: Long) {
            if (ms - (mark.reachedMs ?: mark.fromMs) < STEP_MS) return
            mark = mark.copy(reachedMs = ms)
            write()
        }

        private fun write() {
            save(prefs, owner, dataTypeId, mark)
            written = true
        }
    }

    private fun keyFor(field: String, owner: String, dataTypeId: String) = "unfinished_read_$field|$owner|$dataTypeId"

    fun load(prefs: SharedPreferences, owner: String, dataTypeId: String): Mark? {
        fun long(field: String): Long? =
            keyFor(field, owner, dataTypeId).let { if (prefs.contains(it)) prefs.getLong(it, 0L) else null }
        return Mark(
            fromMs = long("from") ?: return null,
            whole = prefs.getBoolean(keyFor("whole", owner, dataTypeId), false),
            reachedMs = long("reached"),
            token = prefs.getString(keyFor("token", owner, dataTypeId), null) ?: return null,
            cursorEndMs = long("cursor"),
        )
    }

    fun save(prefs: SharedPreferences, owner: String, dataTypeId: String, mark: Mark) {
        val edit = prefs.edit()
        fun put(field: String, value: Long?) {
            val key = keyFor(field, owner, dataTypeId)
            if (value == null) edit.remove(key) else edit.putLong(key, value)
        }
        put("from", mark.fromMs)
        put("reached", mark.reachedMs)
        put("cursor", mark.cursorEndMs)
        edit.putBoolean(keyFor("whole", owner, dataTypeId), mark.whole)
        edit.putString(keyFor("token", owner, dataTypeId), mark.token)
        edit.commit()
    }

    fun clear(prefs: SharedPreferences, owner: String, dataTypeId: String) {
        if (!prefs.contains(keyFor("from", owner, dataTypeId))) return
        val edit = prefs.edit()
        for (field in listOf("from", "whole", "reached", "token", "cursor")) edit.remove(keyFor(field, owner, dataTypeId))
        edit.commit()
    }
}
