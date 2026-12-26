package com.haelan.android.app

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.haelan.android.SignInActivity
import com.haelan.android.R
import com.haelan.android.SessionStore
import com.haelan.android.SyncSchedule
import com.haelan.android.appVersion
import com.haelan.android.glance.GlanceUiState
import com.haelan.android.glance.GlanceViewModel
import com.haelan.android.glance.ui.CardText
import com.haelan.android.glance.ui.GlanceScreen
import com.haelan.android.glance.ui.LogSheet
import com.haelan.android.glance.ui.ResourceStrings
import com.haelan.android.glance.ui.rememberCardText
import com.haelan.android.more.MoreScreen
import com.haelan.android.more.MoreUi
import com.haelan.android.more.MoreWords
import com.haelan.android.more.hasProblem
import com.haelan.android.openLogin
import com.haelan.android.pages.PageState
import com.haelan.android.signOut
import com.haelan.android.ui.HaelanTheme
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId

/**
 * The app: the five tabs and every page under them, in one screen. Without a stored session there
 * is nobody to show anything to, and it goes on to sign-in.
 *
 * What the pages show lives in [GlanceViewModel] and [FrameModel], which outlive a rotation; where
 * the person is lives here, as text Android keeps when it ends the process.
 */
class AppActivity : ComponentActivity() {

    companion object {
        private const val STATE_NAV = "nav"
        private const val STATE_VISITS = "visits"
        private const val EXTRA_PHONE_SYNC = "phone_sync"

        /** Opens the app on Phone sync, in the task it is already open in. */
        fun phoneSync(context: Context): Intent = Intent(context, AppActivity::class.java)
            .putExtra(EXTRA_PHONE_SYNC, true)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }

    /** Who the pages are for; read again from the store whenever the app acts on it. */
    private var session by mutableStateOf<SessionStore.Session?>(null)

    private var nav by mutableStateOf(AppNav.start())

    /** How often each tab was started afresh by pressing it again. */
    private var visits by mutableStateOf(emptyMap<AppTab, Int>())

    private lateinit var glance: GlanceViewModel
    private lateinit var frame: FrameModel

    override fun onCreate(savedInstanceState: Bundle?) {
        // The manifest's theme is only what Android opens the app with.
        setTheme(R.style.Theme_Haelan)
        super.onCreate(savedInstanceState)

        // The home screen's icon, pressed while the app is open in a task that sign-in began: some
        // versions of Android then put a second app on top of the first instead of showing that one.
        if (!isTaskRoot && intent.action == Intent.ACTION_MAIN && intent.hasCategory(Intent.CATEGORY_LAUNCHER)) {
            finish()
            return
        }

        val signedIn = SessionStore.loadSession(SessionStore.prefs(this)) ?: run {
            startActivity(Intent(this, SignInActivity::class.java))
            finish()
            return
        }
        session = signedIn
        nav = AppNav.restore(savedInstanceState?.getString(STATE_NAV))
        if (savedInstanceState == null && intent.getBooleanExtra(EXTRA_PHONE_SYNC, false)) nav = nav.toPhoneSync()
        savedInstanceState?.getIntArray(STATE_VISITS)?.let { visits = AppTab.entries.zip(it.asIterable()).toMap() }

        // The background sync lives as long as a sign-in does. Sign-in schedules it, and so does
        // every start here, since the app opens without passing sign-in; a repeat updates the same work.
        SyncSchedule.enqueue(this)

        // The factories run only the first time: a rotation hands back the models already built.
        glance = ViewModelProvider(this, GlanceViewModel.factory(application, signedIn))[GlanceViewModel::class.java]
        frame = ViewModelProvider(this, FrameModel.factory(application, signedIn))[FrameModel::class.java]

        // The 401 waits in a conflated channel until the screen is started, so an expiry met while
        // another app is on top is acted on when this one comes back, not from behind.
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) { glance.signedOut.collect { sessionExpired() } }
        }
        // Back from Health Connect, from another app, or from the phone asleep: ask again.
        lifecycle.addObserver(
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) {
                    glance.resumed()
                    frame.resumed()
                }
            },
        )

        enableEdgeToEdge()
        setContent { HaelanTheme { App() } }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE_NAV, nav.save())
        outState.putIntArray(STATE_VISITS, AppTab.entries.map { visits[it] ?: 0 }.toIntArray())
    }

    /**
     * Sign-in reuses the app already in the task (FLAG_ACTIVITY_CLEAR_TOP with SINGLE_TOP) rather
     * than stacking a second. Every path that changes who is signed in clears the task first, so
     * the person here is normally the one already shown.
     *
     * A different person or server gets a fresh app: this one finishes, taking its models with it.
     * The same person with a new cookie keeps the screen and moves the reads to the new session, so
     * no read goes on sending a cookie the instance has already let go.
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val incoming = SessionStore.loadSession(SessionStore.prefs(this)) ?: return
        val shown = session ?: return
        if (incoming.personId != shown.personId || incoming.server != shown.server) {
            finish()
            startActivity(Intent(this, AppActivity::class.java))
            return
        }
        use(incoming)
        if (intent.getBooleanExtra(EXTRA_PHONE_SYNC, false)) nav = nav.toPhoneSync()
    }

    private fun use(current: SessionStore.Session) {
        session = current
        glance.useCookie(current.cookie)
        frame.useCookie(current.cookie)
    }

    /**
     * The instance refused the session. The cookie is forgotten and the person signs in again; the
     * stored glance stays, keyed by server and person, so the same person gets it back and nobody
     * else ever reads it (only an explicit sign-out deletes it).
     */
    private fun sessionExpired() {
        // Several requests of one page can be refused at the same moment.
        if (isFinishing) return
        SessionStore.clearSession(SessionStore.prefs(this))
        openLogin(this, expired = true)
        finish()
    }

    /**
     * Whether there is still a session, before a page opens with it; without one the person is sent
     * to sign in again. Read from the store each time: a sync that met a 401 while the app was up
     * has already forgotten the cookie, and a page given the old one would only meet the same 401.
     */
    private fun stillSignedIn(): Boolean {
        val current = SessionStore.loadSession(SessionStore.prefs(this))
        if (current == null) {
            openLogin(this, expired = true)
            finish()
            return false
        }
        use(current)
        return true
    }

    private fun press(tab: AppTab) {
        if (!stillSignedIn()) return
        // Pressed at its own page, a tab starts over: at the top, and a website page at its first address.
        if (tab == nav.tab && !nav.isDeep) {
            visits = visits.startedAgain(tab)
            if (tab == AppTab.DASHBOARD) glance.showToday()
        }
        nav = nav.press(tab)
        frame.readSync()
        refreshMore()
    }

    private fun open(route: AppRoute) {
        if (!stillSignedIn()) return
        nav = nav.open(route)
        visits = visits.afterOpening(route)
    }

    private fun back() {
        nav = nav.back() ?: return
        frame.readSync()
        refreshMore()
    }

    private fun refreshMore() {
        if (nav.current == AppRoute.Tab(AppTab.MORE)) frame.refresh()
    }

    @Composable
    private fun App() {
        val current = session ?: return
        val state by glance.state.collectAsStateWithLifecycle()
        val zone by glance.zone.collectAsStateWithLifecycle()
        val logSheet by glance.logSheet.collectAsStateWithLifecycle()
        val sync by frame.sync.collectAsStateWithLifecycle()
        val sources by frame.sources.collectAsStateWithLifecycle()
        val person by frame.person.collectAsStateWithLifecycle()
        val loader by frame.loader.collectAsStateWithLifecycle()
        val more by frame.more.collectAsStateWithLifecycle()
        if (more?.problem == PageState.Problem.SignedOut) LaunchedEffect(Unit) { sessionExpired() }
        // Read so a midnight tick recomposes: the +, the greeting and today go with the day.
        val tick by glance.now.collectAsStateWithLifecycle()
        val nowMs = maxOf(tick, System.currentTimeMillis())
        val text = rememberCardText(zone)
        val resources = LocalResources.current
        val moreWords = remember(resources, text.locale) { MoreWords(ResourceStrings(resources), text.locale) }

        // Only for the first time there is nothing to show at all, and never again after that.
        var opened by rememberSaveable { mutableStateOf(false) }
        if (!opened && isOpening(nav, state)) return OpeningScreen()
        opened = true

        BackHandler(enabled = nav.back() != null, onBack = ::back)
        Box {
            AppFrame(nav, visits, moreWords.wrong(sources, sync), ::press) { route ->
                when (route) {
                    AppRoute.Tab(AppTab.DASHBOARD) -> Dashboard(state, text, nowMs)
                    AppRoute.Tab(AppTab.MORE) -> MoreScreen(
                        MoreUi(
                            page = more?.value,
                            pageDay = more?.fetchedAtMs?.let { dayOf(it, zone) },
                            today = dayOf(nowMs, zone),
                            sources = sources,
                            lastSync = moreWords.lastSync(sync, nowMs, zone),
                            syncProblem = sync.hasProblem(),
                            person = person.name,
                            version = remember { appVersion(this@AppActivity) },
                        ),
                        moreWords,
                        onOpen = ::open,
                        onSignOut = { signOut(this@AppActivity, lifecycleScope, current) { openLogin(this@AppActivity, expired = false) } },
                    )
                    else -> {
                        val page = pageFor(route)
                        if (page != null) {
                            page.content(
                                route,
                                PageContext(
                                    loader = loader,
                                    nav = ::open,
                                    back = ::back,
                                    today = state.today,
                                    zone = zone,
                                    locale = text.locale,
                                    logAllowed = person.quickLog,
                                    log = glance::openLogOn,
                                    website = { Website(route, current) },
                                    signedOut = ::sessionExpired,
                                ),
                            )
                        } else {
                            Website(route, current)
                        }
                    }
                }
            }
            // The dashboard draws the sheet itself; every other page opens the same one through here.
            if (nav.current != AppRoute.Tab(AppTab.DASHBOARD)) logSheet?.let { LogSheet(it, text, glance.logActions) }
        }
    }

    @Composable
    private fun Website(route: AppRoute, current: SessionStore.Session) {
        val title = (route as? AppRoute.Web)?.title ?: titleOf(route)?.let { stringResource(it) }.orEmpty()
        WebScreen(
            current,
            webPathOf(route),
            title.ifBlank { stringResource(R.string.app_name) },
            onUp = if (nav.isDeep) ::back else null,
            onSignedOut = ::sessionExpired,
        )
    }

    @Composable
    private fun Dashboard(state: GlanceUiState, text: CardText, nowMs: Long) {
        val calendar by glance.calendar.collectAsStateWithLifecycle()
        val logSheet by glance.logSheet.collectAsStateWithLifecycle()
        GlanceScreen(
            state = state,
            text = text,
            nowMs = nowMs,
            onOpenSync = { open(AppRoute.PhoneSync) },
            onOpenDay = glance::open,
            onOpenPage = { path, title -> open(routeOf(path, title)) },
            calendar = calendar,
            onToday = glance::showToday,
            onRefresh = glance::refresh,
            onOpenCalendar = glance::openCalendar,
            onShowMonth = glance::showMonth,
            onCloseCalendar = glance::closeCalendar,
            logSheet = logSheet,
            logActions = glance.logActions,
            onOpenLog = glance::openLog,
        )
    }
}

private fun dayOf(atMs: Long, zone: ZoneId): String = Instant.ofEpochMilli(atMs).atZone(zone).toLocalDate().toString()

/** Whether the first thing the app would show is a dashboard it has nothing for yet. */
internal fun isOpening(nav: AppNav, state: GlanceUiState): Boolean =
    nav == AppNav.start() && state.glance == null && state.loading
