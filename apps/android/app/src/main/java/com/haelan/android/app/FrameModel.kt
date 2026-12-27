package com.haelan.android.app

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.haelan.android.InstanceClient
import com.haelan.android.SessionStore
import com.haelan.android.dashboard.BODY_AGE
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.GlanceRegistry
import com.haelan.android.glance.LogPage
import com.haelan.android.glance.LogSheetActions
import com.haelan.android.glance.LogSheetModel
import com.haelan.android.glance.LogSheetState
import com.haelan.android.glance.MidnightTicker
import com.haelan.android.glance.PersonZone
import com.haelan.android.glance.QuickLogClient
import com.haelan.android.glance.SyncSignal
import com.haelan.android.logbook.LOGBOOK
import com.haelan.android.logbook.dayLogKey
import com.haelan.android.more.MorePage
import com.haelan.android.more.SourceState
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
import com.haelan.android.pages.Prefetch
import com.haelan.android.sync.SyncController
import com.haelan.android.sync.SyncUi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

/** Who is signed in, as `/api/auth/me` says it. */
data class Person(val name: String, val quickLog: Boolean) {
    companion object {
        /** Null when [json] is not that answer. */
        fun parse(json: String): Person? = try {
            val body = JSONObject(json)
            val name = if (body.isNull("displayName")) "" else body.getString("displayName")
            Person(name.ifBlank { body.getString("username") }, body.optBoolean("quickLogEnabled"))
        } catch (e: JSONException) {
            null
        }
    }
}

/** The numbers on More's tiles. */
private val MORE = PageKey("more")

/** How long a sync, which finishes one kind of data after another, is let settle before asking again. */
private const val SYNC_SETTLE_MS = 2_000L

/** How old the dashboard's answer may be for the log sheet to take its note as the one of now. */
private const val JUST_NOW_MS = 60_000L

/** How long past midnight the new day is asked for: a server's clock may be a little behind the phone's. */
private const val MIDNIGHT_MARGIN_MS = 5_000L

/**
 * What every page shares and none owns: who is signed in and in which zone, which day today is, how
 * the sources are doing, the numbers on More, the log sheet, and the phone's own sync, which it only
 * watches. It has the loader the native pages read through. Kept across a rotation.
 *
 * A read that fails leaves the last answer standing. A session the server refuses is told by the
 * pages kept open here ([glance], [more]) and by the log sheet ([signedOut]).
 */
class FrameModel(app: Application, private val session: SessionStore.Session) : AndroidViewModel(app) {

    companion object {
        /** Builds the model for [session]; a rotation gets the existing one back instead. */
        fun factory(app: Application, session: SessionStore.Session): ViewModelProvider.Factory =
            viewModelFactory { initializer { FrameModel(app, session) } }
    }

    @Volatile
    private var cookie = session.cookie

    private val prefs = SessionStore.prefs(app)

    private val controller = SyncController(app, session)

    val sync: StateFlow<SyncUi> = controller.state

    // Until the server has said, the name typed at sign-in, and no quick logging.
    private val mutablePerson = MutableStateFlow(Person(session.username, quickLog = false))
    val person: StateFlow<Person> = mutablePerson.asStateFlow()

    private val mutableZone = MutableStateFlow(
        PersonZone.choose(SessionStore.loadTimezone(prefs, session.server, session.personId), ZoneId.systemDefault()),
    )

    /** The zone clock times are read in: the person's, the phone's until it is known. */
    val zone: StateFlow<ZoneId> = mutableZone.asStateFlow()

    private val midnight = MidnightTicker(clock = System::currentTimeMillis, delay = { delay(it) })
    private var midnightWait: Job? = null

    /** The clock what is on screen goes by: moved at the person's midnight and whenever the app comes back. */
    val now: StateFlow<Long> = midnight.now

    // Conflated: the 401 may come while the app is stopped, and waits.
    private val refused = Channel<Unit>(Channel.CONFLATED)

    /** Fires when the server refused the session to the log sheet. */
    val signedOut: Flow<Unit> = refused.receiveAsFlow()

    private val log = LogSheetModel(
        calls = { QuickLogClient(session.server, session.personId, cookie) },
        dispatcher = Dispatchers.IO,
        onWrote = { day ->
            viewModelScope.launch {
                refreshPages()
                // What the Logbook shows without a connection.
                for (page in listOf(LOGBOOK, dayLogKey(day))) launch { mutableLoader.value.refresh(page) }
            }
        },
        onSignedOut = { refused.trySend(Unit) },
    )

    /** The log sheet, or null while it is closed. */
    val logSheet: StateFlow<LogSheetState?> = log.state
    val logActions: LogSheetActions = log

    /** The same log, for the Logbook. */
    val logPage: LogPage = log

    // A field: SharedPreferences holds its listeners weakly.
    private val syncSignal = SyncSignal(prefs) { viewModelScope.launch { synced() } }
    private var syncRefresh: Job? = null

    private val mutableSources = MutableStateFlow<SourceState?>(null)

    /** Null until the server has said. */
    val sources: StateFlow<SourceState?> = mutableSources.asStateFlow()

    private var reading: Job? = null

    private val mutableLoader = MutableStateFlow(newLoader())

    /** One for each session, since a loader keeps the cookie it was made with. */
    val loader: StateFlow<PageLoader> = mutableLoader.asStateFlow()

    private val mutableMore = MutableStateFlow<PageState<MorePage>?>(null)

    /** Without a value until there is one, and with a server from before this page. */
    val more: StateFlow<PageState<MorePage>?> = mutableMore.asStateFlow()

    private val mutableGlance = MutableStateFlow(WAITING)

    /**
     * Today's dashboard, open for as long as the app is: it tells the loader, and with it every
     * page, which day today is.
     */
    val glance: StateFlow<PageState<Glance>> = mutableGlance.asStateFlow()

    private var showing: Job? = null

    /** The day the other main pages were read ahead for, with the loader now in use. */
    private var readAhead: String? = null

    init {
        // Before anybody has opened More, so its numbers are there when they do, without a connection too.
        show()
        // A run that ends brought new readings, and may have cured a problem the server knew of, or met one.
        viewModelScope.launch {
            sync.map { it.run.running }.distinctUntilChanged().drop(1).filter { !it }.collect { refresh() }
        }
        syncSignal.start()
        waitForMidnight()
    }

    /** The app came to the front. */
    fun resumed() {
        controller.resumed()
        midnight.touch()
        // From the start: a midnight slept through is found now.
        waitForMidnight()
        // Opening it has asked for More's numbers already.
        if (seen) refresh() else read()
        seen = true
        log.resumed()
    }

    private var seen = false

    /** Reads the phone's own sync again: a kind may have been switched off since, on a page of its own. */
    fun readSync() = controller.resumed()

    /** Asks for all of it again: More is opened, or come back to from a page that may have changed something. */
    fun refresh() {
        read()
        refreshPages()
    }

    private fun refreshPages() {
        viewModelScope.launch { mutableLoader.value.refresh(PageKey.GLANCE) }
        viewModelScope.launch { mutableLoader.value.refresh(MORE) }
        // Of today as well, and on the dashboard next to it.
        viewModelScope.launch { mutableLoader.value.refresh(BODY_AGE) }
    }

    /** A sync finished a kind of data, from the button or in the background: ask again once it has settled. */
    private fun synced() {
        syncRefresh?.cancel()
        syncRefresh = viewModelScope.launch {
            delay(SYNC_SETTLE_MS)
            // The person as well: a sync carries the phone's zone, which can move theirs.
            refresh()
        }
    }

    /** At the person's midnight the day on screen is over, and nothing else may be about to ask. */
    private fun waitForMidnight() {
        midnightWait?.cancel()
        midnightWait = viewModelScope.launch {
            zone.collectLatest { zone ->
                midnight.run(zone) {
                    delay(MIDNIGHT_MARGIN_MS)
                    refresh()
                }
            }
        }
    }

    /** Opens the log sheet for [day], or for today. */
    fun openLog(day: String?) {
        val now = System.currentTimeMillis()
        val state = glance.value
        val answered = answeredToday(state, now, zone.value)
        val today = answered?.today ?: LocalDate.now(zone.value).toString()
        val known = answered?.log
        if (known != null && (day == null || day == today)) {
            log.open(today, known, fresh = state.fetchedAtMs?.let { now - it in 0..JUST_NOW_MS } == true)
        } else log.openOn(day ?: today, today)
    }

    private fun arrived(state: PageState<Glance>) {
        mutableGlance.value = state.orStill(mutableGlance.value)
        val glance = state.value ?: return
        glance.log?.let { log.glanceArrived(glance.today, it) }
        if (answeredToday(state, System.currentTimeMillis(), zone.value) == null) return
        log.todayConfirmed(glance.today)
        if (readAhead == glance.today) return
        readAhead = glance.today
        val loader = mutableLoader.value
        viewModelScope.launch {
            // Cut short, it is done over at the next answer of the dashboard.
            val done = Prefetch(loader).run(mainPages(glance.today))
            if (!done && loader === mutableLoader.value && readAhead == glance.today) readAhead = null
        }
    }

    private fun show() {
        val glance = mutableLoader.value.open(PageKey.GLANCE, GlanceParser::parse)
        val more = mutableLoader.value.open(MORE, MorePage::parse)
        showing = viewModelScope.launch {
            launch { glance.collect(::arrived) }
            launch { more.collect { mutableMore.value = it } }
        }
    }

    private fun newLoader() = PageLoader.of(getApplication(), Owner(session.server, session.personId), cookie)

    /** The same person signed in again, with a new session. */
    fun useCookie(newCookie: String) {
        if (newCookie == cookie) return
        cookie = newCookie
        val ended = mutableLoader.value
        showing?.cancel()
        mutableLoader.value = newLoader()
        readAhead = null
        show()
        GlanceRegistry.app.close(ended)
        read()
    }

    private fun read() {
        val cookieNow = cookie
        reading?.cancel()
        reading = viewModelScope.launch {
            launch {
                val me = get(PersonZone.ME_PATH, cookieNow) ?: return@launch
                Person.parse(me)?.let { mutablePerson.value = it }
                PersonZone.parseMe(me)?.let {
                    SessionStore.saveTimezone(prefs, session.server, session.personId, it)
                    mutableZone.value = ZoneId.of(it)
                }
            }
            launch { get("/api/status", cookieNow)?.let(SourceState::parse)?.let { mutableSources.value = it } }
        }
    }

    private suspend fun get(path: String, cookie: String): String? = withContext(Dispatchers.IO) {
        (InstanceClient.get(session.server, path, cookie) { it.body } as? InstanceClient.Outcome.Ok)?.value
    }

    override fun onCleared() {
        controller.close()
        syncSignal.close()
        log.close()
        GlanceRegistry.app.close(mutableLoader.value)
    }
}

/** Before the store has answered. */
internal val WAITING = PageState<Glance>(null, null, reachable = true, loading = true, problem = null)

/**
 * This state, or [shown] for as long as this one has nothing to draw and is still being read: a new
 * session starts on a loader of its own, and the page on screen should not go away for that.
 */
internal fun <T> PageState<T>.orStill(shown: PageState<T>): PageState<T> =
    if (value == null && loading && shown.value != null) shown.copy(loading = true, problem = null) else this

/** The dashboard of [state], if the server has just said this is today's; null for a stored one it has not. */
internal fun answeredToday(state: PageState<Glance>, nowMs: Long, zone: ZoneId): Glance? = state.value?.takeIf {
    val at = state.fetchedAtMs
    state.reachable && !state.loading && state.problem == null && at != null && PersonZone.sameDay(at, nowMs, zone)
}
