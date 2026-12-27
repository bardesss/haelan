package com.haelan.android.sync

import android.content.Context
import android.content.Intent
import android.util.Log
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.core.net.toUri
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.contracts.ExerciseRouteRequestContract
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.haelan.android.ApiSync
import com.haelan.android.InstanceClient
import com.haelan.android.R
import com.haelan.android.SessionStore
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRun
import com.haelan.android.app.PageContext
import com.haelan.android.ui.rememberPartText
import com.haelan.android.ui.rememberStrings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId
import java.util.IdentityHashMap

private const val TAG = "haelan-sync"
private const val HEALTH_CONNECT_IN_STORE = "market://details?id=com.google.android.apps.healthdata"
private const val MINUTE_MS = 60_000L

/** What Phone sync and What to sync draw. */
internal data class SyncPageUi(
    val sync: SyncUi,
    val nowMs: Long,
    val zone: ZoneId,
    /** Health Connect was asked for what is missing, and nothing changed. */
    val askedInVain: Boolean = false,
    /** What the server said to the last press on Sync Health API. */
    val healthApi: String? = null,
)

/** What somebody can do on them. */
internal class SyncActions(
    val syncNow: () -> Unit,
    /** The button beside a problem. */
    val solve: (SyncProblem) -> Unit,
    val setOn: (String, Boolean) -> Unit,
    val releaseRoutes: () -> Unit,
    val openBattery: () -> Unit,
    val syncHealthApi: () -> Unit,
)

/** The sync and the walk through the withheld routes, for one page on screen. */
private class SyncHost(private val context: Context, session: SessionStore.Session, pendingRoute: String?) : SyncScreen {

    lateinit var lifecycle: Lifecycle
    lateinit var signedOut: () -> Unit
    lateinit var openRoute: (String) -> Unit

    val controller = SyncController(context, session, this)

    val routes: RouteRelease = RouteRelease(
        context,
        SyncEngine.Session(session.server, session.personId, session.cookie),
        // The card on Phone sync says why a run stopped. A route that could not be sent has no card.
        object : SyncScreen by this {
            override fun failed(error: Throwable) {
                val line = context.getString(R.string.sync_failed, SyncRun.reasonFor(context, error))
                Toast.makeText(context, line, Toast.LENGTH_LONG).show()
            }
        },
    ) { controller.routesChanged() }

    init {
        routes.pendingId = pendingRoute
    }

    override val inFront: Boolean get() = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

    override fun say(text: Int, long: Boolean) =
        Toast.makeText(context, text, if (long) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()

    override fun failed(error: Throwable) = Unit

    override fun sessionOver() = signedOut()

    override fun runEndedOk() = routes.sendReadable()

    override fun askForRoute(id: String) = openRoute(id)

    /** The page goes; the run does not. */
    fun close() {
        controller.close()
        routes.close()
    }
}

/**
 * Hands [content] the phone's sync, for as long as the page is on screen. [syncWhenStale]: opening
 * the page, or coming back to it, starts a run when the last one is a while ago.
 */
@Composable
internal fun PageContext.WithSync(syncWhenStale: Boolean, content: @Composable (SyncPageUi, SyncActions) -> Unit) {
    val context = LocalContext.current
    val resources = LocalResources.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val session = remember(loader) { SessionStore.loadSession(SessionStore.prefs(context)) }
    if (session == null) {
        LaunchedEffect(Unit) { signedOut() }
        return
    }
    // Health Connect answers about a route without naming it, at times to a new activity: the phone
    // turned while its question was open. So the workout it was about is kept.
    val host = rememberSaveable(
        session,
        saver = Saver<SyncHost, String>(save = { it.routes.pendingId }, restore = { route -> SyncHost(context, session, route) }),
    ) { SyncHost(context, session, pendingRoute = null) }
    host.lifecycle = lifecycle
    DisposableEffect(host) { onDispose(host::close) }

    val scope = rememberCoroutineScope()
    val sync by host.controller.state.collectAsStateWithLifecycle()
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var askedInVain by rememberSaveable { mutableStateOf(false) }
    // What was missing when the question opened, for the answer that comes to a turned phone.
    var askedFor by rememberSaveable { mutableStateOf(emptyArray<String>()) }
    var healthApi by remember { mutableStateOf<String?>(null) }
    var askingHealthApi by remember { mutableStateOf(false) }

    val permissions = rememberLauncherForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
        val missing = host.controller.permissionsAnswered(granted)
        askedInVain = missing.isNotEmpty() && missing == askedFor.toSet()
    }
    val route = rememberLauncherForActivityResult(ExerciseRouteRequestContract()) { host.routes.answered(it) }
    SideEffect {
        host.signedOut = signedOut
        // A question that does not open is never answered, so the walk that waits for it is told here.
        host.openRoute = { id -> openHealthConnect(otherwise = { host.routes.answered(null) }) { route.launch(id) } }
    }

    LaunchedEffect(host) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // A run outlives the page, so it can have met a 401 while nobody was looking.
            if (host.controller.sessionEnded) {
                signedOut()
                return@repeatOnLifecycle
            }
            host.controller.resumed()
            if (syncWhenStale) launch { host.controller.syncIfStale() }
            launch { host.controller.checkPermissions() }
            while (true) {
                nowMs = System.currentTimeMillis()
                delay(MINUTE_MS)
            }
        }
    }

    fun open(intent: Intent, otherwise: Int? = null) {
        try {
            context.startActivity(intent)
        } catch (e: RuntimeException) {
            // Nothing there to open it, or a phone that keeps its settings page to itself.
            Log.w(TAG, "${intent.action} opens nothing here")
            otherwise?.let { host.say(it, long = true) }
        }
    }

    /** Asks the server for its own sync with Google. The answer is one line, and leaving the page loses only that. */
    suspend fun askHealthApi() {
        val answer = ApiSync.tap(clearLine = { healthApi = null }) {
            withContext(Dispatchers.IO) { InstanceClient.runApiSync(session.server, session.cookie) }
        }
        val error = (answer as? ApiSync.Answer.Failed)?.error
        if (error is InstanceClient.InstanceHttpException && error.status == 401) return signedOut()
        val line = ApiSync.lineFor(answer)
        healthApi = when {
            error != null -> SyncRun.reasonFor(context, error)
            line == null -> null
            answer is ApiSync.Answer.Cooldown -> resources.getString(line, answer.seconds)
            else -> resources.getString(line)
        }
    }

    content(
        SyncPageUi(sync, nowMs, zone, askedInVain, healthApi),
        SyncActions(
            syncNow = { scope.launch { host.controller.syncNow() } },
            solve = { problem ->
                when (problem) {
                    SyncProblem.NoHealthConnect ->
                        open(Intent(Intent.ACTION_VIEW, HEALTH_CONNECT_IN_STORE.toUri()), R.string.perm_unavailable)
                    // Nothing to press but Sync now, which the page has already.
                    SyncProblem.NotResponding -> Unit
                    is SyncProblem.NotAllowed, SyncProblem.NotInBackground ->
                        if (askedInVain) open(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))
                        else {
                            askedFor = sync.missingPermissions.toTypedArray()
                            openHealthConnect(otherwise = { host.say(PermissionState(context).whyNotOpened().text, long = true) }) {
                                permissions.launch(PermissionState.ASKED)
                            }
                        }
                    is SyncProblem.NotSent, is SyncProblem.Stopped -> scope.launch { host.controller.syncNow() }
                    SyncProblem.Paused -> open(BatteryState(context).settings())
                }
            },
            setOn = host.controller::setOn,
            releaseRoutes = host.routes::release,
            openBattery = { open(BatteryState(context).settings()) },
            syncHealthApi = {
                // A second press would only meet the run the first one started.
                if (!askingHealthApi) {
                    askingHealthApi = true
                    scope.launch {
                        try {
                            askHealthApi()
                        } finally {
                            askingHealthApi = false
                        }
                    }
                }
            },
        ),
    )
}

/** The words of both pages, in the language the resources resolved to. */
@Composable
internal fun rememberSyncWords(): SyncWords {
    val context = LocalContext.current
    val strings = rememberStrings(SYNC_STRING_IDS)
    val locale = rememberPartText().locale
    return remember(context, strings, locale) {
        // Wording an error also logs it, and once is enough.
        val reasons = IdentityHashMap<Throwable, String>()
        SyncWords(strings, locale) { error ->
            reasons.getOrPut(error) { SyncRun.reasonFor(context, error) }
        }
    }
}
