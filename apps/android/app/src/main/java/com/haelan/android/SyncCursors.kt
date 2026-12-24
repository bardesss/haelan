package com.haelan.android

import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit

/**
 * What the instance already holds for each type, so a sync reads what is new.
 *
 * The server answers one cursor per ingestible data type, null when never sent.
 * A null means the full window, a value means the delta back to that instant minus
 * an overlap. The overlap is what keeps a late watch reading, a corrected weight
 * and a night spanning midnight from falling between two runs: the archive
 * deduplicates the repeated day, so resending it costs rows the server discards
 * rather than a second copy.
 *
 * No org.json here on purpose: that class is a stub in a JVM unit test, so the
 * parse below reads the wire shape with a pattern instead.
 */
object SyncCursors {

    /**
     * What a successful cursors call holds: the per-type window ends the sync reads from, and
     * [knownTypes], every type the instance accepts, whether or not it was ever sent one.
     */
    data class Answer(
        val ends: Map<String, Long>,
        val cutovers: Map<String, Long> = emptyMap(),
        val knownTypes: Set<String> = emptySet(),
    )

    private val ITEMS = Regex(""""items"\s*:\s*\[""")
    private val CUTOVERS = Regex(""""identityCutovers"\s*:\s*\{([^}]*)\}""")
    private val CUTOVER = Regex(""""([^"]+)"\s*:\s*(\d+)""")

    /** dataTypeId to the instant its source identity changed; an instance that predates the field answers none. */
    fun parseIdentityCutovers(body: String): Map<String, Long> {
        val inner = CUTOVERS.find(body)?.groupValues?.get(1) ?: return emptyMap()
        return CUTOVER.findAll(inner).associate { it.groupValues[1] to it.groupValues[2].toLong() }
    }

    private val ITEM_TYPE = Regex(""""dataTypeId"\s*:\s*"([^"]+)"""")

    /** Every dataTypeId the items name, those with a null cursor included. */
    fun parseKnownTypes(body: String): Set<String> =
        ITEM_TYPE.findAll(body).map { it.groupValues[1] }.toSet()

    /** An answer without an items list is not the instance's: refused rather than read as a first sync. */
    fun answerOf(body: String, nowMs: Long): Answer {
        if (!ITEMS.containsMatchIn(body)) throw InstanceClient.UnexpectedAnswerException("the cursors answer carries no items")
        return Answer(cursorEndsFor(body, nowMs), parseIdentityCutovers(body), parseKnownTypes(body))
    }

    /**
     * How the cursors call ended. A failed call is never read as "nothing sent yet": that would
     * re-upload the whole history, so only a successful answer can lead to a full window.
     */
    sealed interface Fetch {
        data class Ready(val answer: Answer) : Fetch
        /** 401: the session is over. */
        data object Expired : Fetch
        /** Every other failure: try again later, before any Health Connect read. */
        data class Unavailable(val error: Exception) : Fetch
    }

    fun fetchOf(outcome: InstanceClient.Outcome<Answer>): Fetch = when (outcome) {
        is InstanceClient.Outcome.Ok -> Fetch.Ready(outcome.value)
        is InstanceClient.Outcome.Failed -> {
            val error = outcome.error
            if (error is InstanceClient.InstanceHttpException && error.status == 401) Fetch.Expired
            else Fetch.Unavailable(error)
        }
    }

    /** How far before the cursor a delta read starts, in milliseconds. */
    const val OVERLAP_MS: Long = 24L * 60L * 60L * 1000L

    /**
     * How long a source may sit silent before [cursorEndsFor] stops letting it hold a type's
     * minimum back. Mirrors companion.ts's STALE_SOURCE_MS, which carries the full reasoning:
     * too short ages out a watch worn only a couple of times a week between wearings, losing its
     * next late reading again -- the exact bug the (type, source) minimum exists to prevent. Too
     * long just leaves the window wider for longer before a truly dead source is dropped. Two
     * weeks is many multiples of this app's twice a day sync, comfortably past the worst case for
     * an intermittent watch, so it errs toward keeping a source rather than dropping one early.
     *
     * Accepted cost, not a bug: the moment a type's minimum jumps from a stale source's frozen
     * position to a live one's, further ahead, a backfill the stale source later reveals for a
     * date in between that jump is never read. Bounded to that one jump, one time, which is the
     * trade this constant makes on purpose against a window that would otherwise never close.
     */
    const val STALE_SOURCE_MS: Long = 14L * 24L * 60L * 60L * 1000L

    /** The route below, spelled once so the screen and the worker ask the same thing. */
    fun pathFor(personId: String): String = "/api/v1/p/$personId/companion/cursors?platform=android"

    // dataTypeId directly followed by lastWindowEndMs: the legacy item's own shape, which
    // 0.1.0 already parses this way. The per source items below put dataSource between the
    // two on purpose -- companion.ts's own comment says so -- which is what keeps this
    // pattern from also matching them.
    private val legacyItem = Regex("\"dataTypeId\"\\s*:\\s*\"([^\"]+)\"\\s*,\\s*\"lastWindowEndMs\"\\s*:\\s*(null|\\d+)")

    /** dataTypeId to lastWindowEndMs, nulls dropped, from the legacy per type items. */
    fun parseCursorEnds(body: String): Map<String, Long> {
        val out = mutableMapOf<String, Long>()
        for (match in legacyItem.findAll(body)) {
            val id = match.groupValues[1]
            val raw = match.groupValues[2]
            if (raw != "null") out[id] = raw.toLong()
        }
        return out
    }

    // dataTypeId, then dataSource, then lastWindowEndMs, then lastIngestAtMs: the placement
    // that keeps a legacy reader from mistaking this for its own item, and keeps legacyItem
    // above from matching this one either. lastIngestAtMs is captured too now, since
    // cursorEndsFor needs it to tell a stale source from a live one.
    private val sourceItem = Regex(
        "\"dataTypeId\"\\s*:\\s*\"([^\"]+)\"\\s*,\\s*\"dataSource\"\\s*:\\s*\"([^\"]+)\"\\s*,\\s*" +
            "\"lastWindowEndMs\"\\s*:\\s*(null|\\d+)\\s*,\\s*\"lastIngestAtMs\"\\s*:\\s*(null|\\d+)",
    )

    /** One source's own progress: its newest window end, and when it last sent anything. */
    data class SourceCursor(val lastWindowEndMs: Long, val lastIngestAtMs: Long?)

    /** dataTypeId to dataSource to that source's own cursor, dropped when lastWindowEndMs is null. */
    fun parseSourceCursorEnds(body: String): Map<String, Map<String, SourceCursor>> {
        val out = mutableMapOf<String, MutableMap<String, SourceCursor>>()
        for (match in sourceItem.findAll(body)) {
            val dataTypeId = match.groupValues[1]
            val dataSource = match.groupValues[2]
            val rawEnd = match.groupValues[3]
            val rawIngest = match.groupValues[4]
            if (rawEnd == "null") continue
            val lastIngestAtMs = if (rawIngest == "null") null else rawIngest.toLong()
            out.getOrPut(dataTypeId) { mutableMapOf() }[dataSource] = SourceCursor(rawEnd.toLong(), lastIngestAtMs)
        }
        return out
    }

    /**
     * One cursor per type, read the way a shared cursor loses a late writer: the minimum
     * across that type's known LIVE sources, not the maximum a single cursor shared between
     * them used to answer. A source that lags pulls the whole type back to its own progress,
     * and the archive deduplicates whatever overlap that reaches into what another source
     * already carried. Computed from the per source items rather than trusted from the legacy
     * field, so a source the legacy field has not folded in yet still pulls the type back.
     *
     * "Live" excludes a source whose own lastIngestAtMs is older than [STALE_SOURCE_MS]: see
     * that constant for why a dead source must not pin the type's minimum open forever. Ageing
     * exists to stop a DEAD source holding a type back while LIVE ones carry it -- when NONE of
     * a type's sources are live there is no one left to hold back, and answering nothing here
     * would read as "never sent": with the history permission granted that reads the full window
     * from EPOCH, forever, and a deduplicated re-upload never refreshes lastIngestAtMs, so the
     * type would never recover. So an all-stale type answers its newest known cursor instead --
     * the honest "here is the newest we have" rather than "we have nothing". A type with no per
     * source rows of its own at all still falls back to the legacy field, which the instance has
     * aged the same way.
     */
    fun cursorEndsFor(body: String, nowMs: Long): Map<String, Long> {
        val bySource = parseSourceCursorEnds(body)
        val fromSources = bySource.mapValues { (_, sources) ->
            val live = sources.values.filter { it.lastIngestAtMs == null || nowMs - it.lastIngestAtMs <= STALE_SOURCE_MS }
            if (live.isNotEmpty()) live.minOf { it.lastWindowEndMs } else sources.values.maxOf { it.lastWindowEndMs }
        }
        return parseCursorEnds(body) + fromSources
    }

    /**
     * How far past the clock a bootstrap reads. A record dated ahead of the clock (a watch set
     * wrong) and written before the change token is in neither the window nor the drain unless
     * the window reaches it. Not saved anywhere: the token is filed beside the instance's cursor,
     * and the instance moves its cursor by the points it receives, so a future record pushes it
     * ahead no further than a drain would. bootstrapStartFor still answers the thirty days then.
     */
    val FUTURE_MARGIN: Duration = Duration.ofHours(48)

    /** Where a bootstrap's window read ends: past the run's end and the clock both, by [FUTURE_MARGIN]. */
    internal fun bootstrapReadEnd(end: Instant, now: Instant): Instant = maxOf(end, now).plus(FUTURE_MARGIN)

    /**
     * Where a type starts when it has no change token to drain. A first sync keeps the fallback;
     * a type the instance already holds reads the last [SyncWindow.WITHOUT_HISTORY_DAYS] days
     * rather than the whole history again, or from its cursor less [OVERLAP_MS] when that is
     * earlier, so a type last synced more than thirty days ago does not skip the gap. Never
     * before what the permission answers.
     */
    fun bootstrapStartFor(cursorEndMs: Long?, fallbackStart: Instant, end: Instant): Instant {
        if (cursorEndMs == null) return fallbackStart
        val fromCursor = Instant.ofEpochMilli(cursorEndMs - OVERLAP_MS)
        return maxOf(fallbackStart, minOf(end.minus(SyncWindow.WITHOUT_HISTORY_DAYS, ChronoUnit.DAYS), fromCursor))
    }
}
