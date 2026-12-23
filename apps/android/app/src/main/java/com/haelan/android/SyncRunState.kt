package com.haelan.android

/**
 * The state of the button's sync, in a place a screen can attach to and leave again.
 *
 * The screen that starts a run is not the screen that has to finish it: rotating the phone
 * destroys and recreates the activity, and the system destroys it too when it reclaims memory
 * while somebody checks another app. A run cancelled on the way out is not a pause. What landed
 * has already moved the instance's cursor for that type, and the rest of its window sits behind
 * that cursor, where the next run only reads back to the overlap. So the run and this state
 * outlive the screen, and a screen created afterwards paints what it finds.
 *
 * What lives here is the part a JVM test can hold: which types a run carries, what each row shows,
 * and how those move. The scope, Health Connect and the POSTs are [SyncRun].
 */
class SyncRunState {

    /** What the box at the end of one type's row shows. */
    enum class Mark {
        IDLE, RUNNING, SENT, EMPTY, FAILED, SKIPPED;

        /**
         * Whether this mark is an answer the run left, as opposed to a type on its way to one.
         * It is what a card's bar counts as done, so a run still going and a type not reached yet
         * both stay out of the count.
         */
        val answered: Boolean get() = this == SENT || this == EMPTY || this == FAILED || this == SKIPPED
    }

    /** A type a run left out: why, and [atMs], the run's own time, which a last-sent time is too. */
    data class Skipped(val why: SyncEngine.Skip, val atMs: Long)

    /** What a permission that was just granted asks of the screen. */
    enum class AfterGrant { NOTHING, SYNC_NOW, SYNC_AFTER_RUN }

    /**
     * The run as a screen draws it. [sending] is the set of types this run carries, which is what
     * each card's bar counts against, and [marks] holds the types the run has answered for: a key
     * that is not in it has not been reached yet.
     */
    data class Status(
        val running: Boolean = false,
        val sending: Set<String> = emptySet(),
        val marks: Map<String, Mark> = emptyMap(),
        /**
         * Why a type failed or was skipped, for the types that were, in the reader's own language.
         *
         * The mark alone said only that something went wrong, and the screen drew a red dot for
         * it. A dot cannot be read: diagnosing a type that would not send meant reading the app's
         * own logcat, which nobody has on the phone in their hand, so the answer the app already
         * had went to a log line instead of to the person it concerned.
         */
        val reasons: Map<String, String> = emptyMap(),
        /** The types this run skipped, each of which has its sentence in [reasons]. */
        val skips: Map<String, Skipped> = emptyMap(),
    ) {
        /** Tells the sentence of a failure from that of a skip, which [reasons] holds side by side. */
        fun hasFailed(key: String): Boolean = marks[key] == Mark.FAILED

        /**
         * No type failed, and the run carried the workouts, so the instance is answering and
         * exercise sessions are this household's to send. A skipped type is not a failure.
         */
        val endedOk: Boolean
            get() = "exercise" in sending && marks.values.none { it == Mark.FAILED }

        /**
         * Whether [granted], the permissions held now, lets a type go that was skipped for lack of
         * its own and that [isOn] still says to send. A run that is going read its permissions when
         * it began and may skip the type yet, so the question is asked again once it ends.
         */
        fun afterGrant(granted: Set<String>, isOn: (String) -> Boolean): AfterGrant = when {
            running -> AfterGrant.SYNC_AFTER_RUN
            skips.any { (key, skip) ->
                skip.why == SyncEngine.Skip.NO_PERMISSION && isOn(key) && SyncEngine.readPermissionOf(key) in granted
            } -> AfterGrant.SYNC_NOW
            else -> AfterGrant.NOTHING
        }

        /**
         * The reason a row shows instead of its last sync at [lastSyncMs], or null when that sync
         * is what it should show. A failure always shows. A skip does until the type has synced
         * since, which the background worker can do without this state hearing of it.
         */
        fun reasonOver(key: String, lastSyncMs: Long): String? {
            val skip = skips[key]
            return if (skip != null && lastSyncMs > skip.atMs) null else reasons[key]
        }
    }

    /**
     * The screen drawing this state, which is at most one: an activity attaches in onCreate and
     * detaches in onDestroy. [paint] is level-triggered and is the whole of the drawing contract;
     * the other two are one-shot answers, because a screen that arrives late cannot act on a
     * session that expired while it was gone.
     */
    interface Screen {
        fun paint(status: Status)

        /** The session is over: the run stopped, and the screen that is up has to leave. */
        fun sessionExpired()

        /** The run itself threw, which is not one type's failure and belongs to no row. */
        fun runFailed(error: Throwable)
    }

    private var screen: Screen? = null
    private var status = Status()

    /** What a screen attaching now would paint. */
    fun status(): Status = status

    /**
     * The screen to draw with. What it gets first is the state as it stands, which is the whole
     * point: a screen created by a rotation paints the run that is still going instead of a screen
     * whose button looks idle and whose rows look untouched.
     */
    fun attach(screen: Screen) {
        this.screen = screen
        screen.paint(status)
    }

    /** The screen going away, which is not the run going away: nothing here cancels anything. */
    fun detach(screen: Screen) {
        if (this.screen === screen) this.screen = null
    }

    /**
     * Opens a run for [sending], or refuses while one is already going: a second tap is not
     * a second upload of the same window, and the marks below are what both would be writing to.
     */
    fun begin(sending: Set<String>): Boolean {
        if (status.running) return false
        status = Status(running = true, sending = sending, marks = emptyMap())
        publish()
        return true
    }

    /** One type's own answer, as the engine reports it. */
    fun mark(key: String, mark: Mark, reason: String? = null) {
        // A reason replaces whatever the last run left, and its absence clears it: a type that
        // failed and then succeeded must not keep explaining a failure that is over.
        val reasons = if (reason == null) status.reasons - key else status.reasons + (key to reason)
        status = status.copy(marks = status.marks + (key to mark), reasons = reasons, skips = status.skips - key)
        publish()
    }

    /** A type the run that began at [atMs] left out, with the sentence its row shows. */
    fun skip(key: String, why: SyncEngine.Skip, reason: String, atMs: Long) {
        status = status.copy(
            marks = status.marks + (key to Mark.SKIPPED),
            reasons = status.reasons + (key to reason),
            skips = status.skips + (key to Skipped(why, atMs)),
        )
        publish()
    }

    /** The session is over. A screen that is up is told; one that is gone is not invented. */
    fun expired() {
        screen?.sessionExpired()
    }

    /** The run threw. Told once, to whoever is up. */
    fun failed(error: Throwable) {
        screen?.runFailed(error)
    }

    /**
     * The run is over, whichever way it ended: finished, refused, expired, or cancelled by the
     * framework as the process goes. A spinning row belongs to a run that is no longer going, so
     * it goes back to neutral; a type the run never reached was never marked at all.
     */
    fun finish() {
        status = status.copy(
            running = false,
            marks = status.marks.mapValues { (_, mark) -> if (mark == Mark.RUNNING) Mark.IDLE else mark },
        )
        publish()
    }

    private fun publish() {
        screen?.paint(status)
    }
}
