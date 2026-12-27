package com.haelan.android.sync

import android.content.Context
import android.content.SharedPreferences
import androidx.annotation.StringRes
import com.haelan.android.R
import com.haelan.android.RouteLedger
import com.haelan.android.SessionStore
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRun
import com.haelan.android.SyncRunState
import com.haelan.android.SyncStatus
import com.haelan.android.SyncTypes
import com.haelan.android.sentenceFor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlin.coroutines.CoroutineContext

/** The three groups the kinds of data are shown in. */
enum class SyncGroupName(val keys: List<String>) {
    ACTIVITY(SyncTypes.ACTIVITY_KEYS),
    BODY(SyncTypes.BODY_KEYS),
    HEART(SyncTypes.HEART_KEYS),
}

/** One kind of data, as its row shows it. */
data class SyncRow(
    val key: String,
    val group: SyncGroupName,
    /** Whether it travels at all. */
    val on: Boolean,
    /** When a run last finished for it; zero for never. */
    val lastMs: Long,
    /** Why it does not go now, in the reader's language: a failure, or a skip it has not synced since. */
    val problem: String?,
    /** Whether the run at [lastMs] found nothing to send. */
    val empty: Boolean,
)

/** The phone's sync, as a screen draws it. */
data class SyncUi(
    val run: SyncRunState.Status,
    /** The last run that counts for the kinds that are on; zero for never. */
    val lastRunMs: Long,
    val rows: List<SyncRow>,
    /** What is asked for and not granted. Empty until it has been read as well. */
    val missingPermissions: Set<String>,
    /** Workouts whose route only the person can release. */
    val routesWaiting: Int,
    /** Whether the phone lets the app run in the background. */
    val inBackground: Boolean,
    /** Why Health Connect gives nothing. Null while it does, and until it has been asked as well. */
    val noAnswer: NoAnswer? = null,
)

/** What the sync asks of the screen in front of it, always on the main thread. */
interface SyncScreen {
    /** Whether the person is looking at it now. Without that, nothing is started, said or opened. */
    val inFront: Boolean

    fun say(@StringRes text: Int, long: Boolean)

    /** Something could not be sent. */
    fun failed(error: Throwable)

    /** The server no longer knows the session, and it is already forgotten: on to sign-in. */
    fun sessionOver()

    /** A run this screen watched ended well, while it was in front. */
    fun runEndedOk()

    /** Asks Health Connect's own dialog to release the route of workout [id]. */
    fun askForRoute(id: String)
}

/**
 * The phone's sync for one screen: what it shows, and what it can do about it. The run itself
 * belongs to [SyncRun] and outlives this, so closing the controller stops no upload.
 *
 * Made without a [screen] it only watches. Every method is called on the main thread.
 */
class SyncController internal constructor(
    private val prefs: SharedPreferences,
    private val session: SyncEngine.Session,
    private val phone: Phone,
    private val runs: SyncRunState,
    private val screen: SyncScreen?,
    dispatcher: CoroutineContext,
    private val clock: () -> Long,
) {

    constructor(context: Context, session: SessionStore.Session, screen: SyncScreen? = null) : this(
        prefs = SessionStore.prefs(context),
        session = SyncEngine.Session(session.server, session.personId, session.cookie),
        phone = AndroidPhone(context, SyncEngine.Session(session.server, session.personId, session.cookie)),
        runs = SyncRun.state,
        screen = screen,
        dispatcher = Dispatchers.Main,
        clock = System::currentTimeMillis,
    )

    /** What the controller needs of the phone, apart from the stored values. */
    internal interface Phone {
        /** The permissions held now. */
        suspend fun granted(): Answer<Set<String>>

        fun mayRunInBackground(): Boolean

        /** Starts a run, unless one is going. Why it could not, or null. */
        fun start(sending: Set<String>): NoAnswer?

        fun sentence(why: SyncEngine.Skip): String
    }

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)

    /**
     * Set when a run met a 401 while the screen could not act on it. Nothing resets it: the
     * screen that reads it is on its way to login.
     */
    var sessionEnded = false
        private set

    /** The current run was seen going, so the end that comes next is that run's. */
    private var watchingRun = false

    /** The latest run threw, since the screen last resumed: not a run that ended Ok. */
    private var runThrew = false

    /**
     * What was granted while a run was going, asked about again when that run ends. Lost with this
     * controller, which costs nothing: [checkPermissions] reads them again.
     */
    private var grantedDuringRun: Set<String>? = null

    private val mutableState = MutableStateFlow(
        SyncUi(
            run = stillTrue(runs.status()),
            lastRunMs = lastRunMs(),
            rows = rows(stillTrue(runs.status())),
            missingPermissions = emptySet(),
            routesWaiting = routesWaiting(),
            inBackground = phone.mayRunInBackground(),
        ),
    )

    val state: StateFlow<SyncUi> = mutableState.asStateFlow()

    private val watcher = object : SyncRunState.Screen {
        override fun paint(status: SyncRunState.Status) = painted(status)

        /**
         * The session is over. The cookie is already forgotten by the run that met the 401, so this
         * only says so, and only while the screen is up to say it: a run that outlives the screen can
         * meet the 401 while it is stopped, and that case waits in [sessionEnded].
         */
        override fun sessionExpired() {
            sessionEnded = true
            if (screen?.inFront == true) screen.sessionOver()
        }

        /** The run threw, which is not one type's failure: the screen says so once, and that is all. */
        override fun runFailed(error: Throwable) {
            runThrew = true
            screen?.failed(error)
        }
    }

    init {
        // Last, and deliberately: what this hears first may be a run it did not start, which is what
        // a screen created by a rotation has to show instead of an idle button.
        runs.attach(watcher)
    }

    /** The screen goes; the run does not. */
    fun close() {
        runs.detach(watcher)
        scope.cancel()
    }

    /** The screen came to the front: everything that can have changed meanwhile is read again. */
    fun resumed() {
        runThrew = false
        val run = stillTrue(state.value.run)
        mutableState.value = state.value.copy(
            run = run,
            lastRunMs = lastRunMs(),
            rows = rows(run),
            routesWaiting = routesWaiting(),
            inBackground = phone.mayRunInBackground(),
        )
    }

    fun setOn(key: String, on: Boolean) {
        prefs.edit().putBoolean(onKey(key), on).apply()
        mutableState.value = state.value.copy(lastRunMs = lastRunMs(), rows = rows(state.value.run))
    }

    /** A workout left the withheld list, or joined it. */
    fun routesChanged() {
        mutableState.value = state.value.copy(routesWaiting = routesWaiting())
    }

    /**
     * The tap. The toggles say what travels, the run belongs to [SyncRun] - which no rotation
     * cancels - and this only refuses the taps that cannot start one.
     */
    suspend fun syncNow() {
        val sending = sending()
        if (sending.isEmpty()) {
            screen?.say(R.string.sync_none, long = false)
            return
        }
        val why = phone.start(sending)
        if (why != null) {
            mutableState.value = state.value.copy(noAnswer = why)
            screen?.say(why.text, long = true)
        } else if (state.value.noAnswer != null) {
            // It is back, and the page still says it is not.
            checkPermissions()
        }
    }

    /**
     * A run when the screen comes back and the last one that counts is a while ago. Silent either
     * way: this is not a tap, so a screen that decides against it says nothing, and one that
     * decides for it draws the run it already knows how to draw.
     */
    suspend fun syncIfStale() {
        // No check for a run already going: SyncRun.start refuses a second one itself, because
        // SyncRunState.begin owns that rule. Repeating it here would be a second place to get it
        // wrong.
        if (sending().isEmpty()) return
        if (clock() - lastRunMs() < ON_OPEN_GAP_MS) return
        syncNow()
    }

    /**
     * Reads the permissions, and sends what a grant made in Health Connect's own settings lets go:
     * that reaches no launcher. Not after a run that threw or met a 401 since the last [resumed]:
     * the next one asks again. What is still missing, or null without an answer.
     */
    suspend fun checkPermissions(): Set<String>? {
        val answer = phone.granted()
        mutableState.value = state.value.copy(noAnswer = (answer as? Answer.None)?.why)
        val granted = answer.orNull ?: return null
        val missing = missing(granted)
        if (!runThrew && !sessionEnded) sendNewlyAllowed(granted)
        return missing
    }

    /** Health Connect's answer to a request: [granted] is all that is held now. What is still missing. */
    fun permissionsAnswered(granted: Set<String>): Set<String> {
        val missing = missing(granted)
        sendNewlyAllowed(granted)
        return missing
    }

    private fun missing(granted: Set<String>): Set<String> {
        val missing = PermissionState.ASKED - granted
        mutableState.value = state.value.copy(missingPermissions = missing)
        return missing
    }

    /**
     * Starts a run when [granted] lets a skipped type go, without waiting out [syncIfStale]'s gap.
     * True when it did.
     */
    private fun sendNewlyAllowed(granted: Set<String>): Boolean =
        when (state.value.run.afterGrant(granted, SyncStatus.skips(prefs)) { isOn(it) }) {
            SyncRunState.AfterGrant.NOTHING -> false
            SyncRunState.AfterGrant.SYNC_AFTER_RUN -> {
                grantedDuringRun = granted
                false
            }
            SyncRunState.AfterGrant.SYNC_NOW -> {
                scope.launch { syncNow() }
                true
            }
        }

    /** The run changed, or this has just begun to watch it. */
    private fun painted(status: SyncRunState.Status) {
        val run = stillTrue(status)
        mutableState.value = state.value.copy(
            run = run,
            lastRunMs = lastRunMs(),
            rows = rows(run),
            // A finished run may have met new withheld routes, or delivered some the list still named.
            routesWaiting = if (status.running) state.value.routesWaiting else routesWaiting(),
        )
        if (status.running) {
            if (!watchingRun) runThrew = false
            watchingRun = true
        } else if (watchingRun) {
            watchingRun = false
            val granted = grantedDuringRun
            grantedDuringRun = null
            // Only while the screen is in front: a run outlives a stopped screen, and a pass from
            // there could post, then meet a 401 and open the login, or toast over another app.
            if (screen?.inFront == true) {
                // A run started here ends here too, and the routes wait for that end. None starts
                // after one that threw: it would likely fail the same way, and the stored skip
                // asks again on the next resume.
                val again = granted != null && !sessionEnded && !runThrew && sendNewlyAllowed(granted)
                // A run that ended Ok neither threw nor met a 401, which only this was told, and
                // its own marks say the rest (SyncRunState.Status.endedOk).
                if (!again && !runThrew && !sessionEnded && status.endedOk) screen.runEndedOk()
            }
        }
    }

    /** What of [run] still holds, now that the background may have synced since. */
    private fun stillTrue(run: SyncRunState.Status): SyncRunState.Status {
        fun lastMs(key: String) = prefs.getLong(SyncStatus.lastKey(key), 0L)
        // The oldest, unlike lastRunMs(): one type that came through does not make good the rest.
        val allSinceMs = sending().minOfOrNull { maxOf(lastMs(it), SyncStatus.skipOf(prefs, it)?.atMs ?: 0L) }
        return run.without(allSinceMs ?: Long.MAX_VALUE, ::lastMs)
    }

    private fun rows(run: SyncRunState.Status): List<SyncRow> = SyncGroupName.entries.flatMap { group ->
        group.keys.map { key ->
            val lastMs = prefs.getLong(SyncStatus.lastKey(key), 0L)
            SyncRow(
                key = key,
                group = group,
                on = isOn(key),
                lastMs = lastMs,
                // A reason outranks the last sync. The prefs know when a type last succeeded, which
                // stays true and stays useless while the reason it does not go now is unsaid. Except
                // for a skip the type has synced since (SyncRunState.Status.reasonOver). The skip
                // comes from the prefs too, so it is there after a restart or a background run.
                problem = run.reasonOver(key, lastMs, SyncStatus.skipOf(prefs, key), phone::sentence),
                empty = prefs.getBoolean(SyncStatus.emptyKey(key), false),
            )
        }
    }

    private fun sending(): Set<String> = SyncTypes.KEYS.filter(::isOn).toSet()

    private fun lastRunMs(): Long = SyncStatus.lastRunMs(prefs, sending().toList())

    /** The count comes from RouteLedger, which every run updates; nothing here keeps its own. */
    private fun routesWaiting(): Int = RouteLedger.load(prefs, RouteLedger.ownerOf(session)).withheld.size

    private fun isOn(key: String): Boolean = prefs.getBoolean(onKey(key), true)

    private fun onKey(key: String) = "sync_$key"

    private class AndroidPhone(private val context: Context, private val session: SyncEngine.Session) : Phone {
        private val permissions = PermissionState(context)
        private val battery = BatteryState(context)

        override suspend fun granted(): Answer<Set<String>> = permissions.granted()

        override fun mayRunInBackground(): Boolean = battery.isExempt()

        override fun start(sending: Set<String>): NoAnswer? = when (val found = permissions.find()) {
            is Answer.None -> found.why
            is Answer.Got -> {
                SyncRun.start(context, found.value, session, sending)
                null
            }
        }

        override fun sentence(why: SyncEngine.Skip): String = context.getString(sentenceFor(why))
    }

    companion object {
        /**
         * How long after the last run that counts (SyncStatus.lastRunMs) a reopened screen starts one
         * of its own.
         *
         * The background schedule is every two hours, which answers "later today" and does not answer
         * "I just finished a run and want to see it". Opening the app is the clearest signal there is
         * that somebody wants their data now, and it costs nothing when there is nothing new: the
         * cursor says where to start, so a delta read finds nothing and posts nothing.
         *
         * Throttled, because onResume fires on every return to this screen: a permission dialog
         * closing, a task switch, a notification pulled down. Without a gap the app would start a run
         * each time somebody glanced at it.
         */
        internal const val ON_OPEN_GAP_MS = 15L * 60L * 1000L
    }
}
