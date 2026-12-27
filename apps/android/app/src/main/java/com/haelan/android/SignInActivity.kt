package com.haelan.android

import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.haelan.android.app.AppActivity
import com.haelan.android.start.ConnectScreen
import com.haelan.android.start.FirstSyncScreen
import com.haelan.android.start.SignInScreen
import com.haelan.android.start.StartModel
import com.haelan.android.start.StartStep
import com.haelan.android.start.firstSyncOf
import com.haelan.android.start.startFirstSync
import com.haelan.android.start.stepAfterAsking
import com.haelan.android.sync.PermissionState
import com.haelan.android.sync.SyncController
import com.haelan.android.sync.SyncScreen
import com.haelan.android.ui.HaelanTheme

/**
 * Everything before the dashboard: signing in and, the first time, connecting the phone and its
 * first sync. Somebody who already has a session is sent straight on.
 */
class SignInActivity : ComponentActivity(), SyncScreen {

    companion object {
        const val EXTRA_EXPIRED = "expired"
        private const val TAG = "haelan-start"
        private const val STATE_STEP = "step"
        private const val STATE_SERVER = "server"
        private const val STATE_USERNAME = "username"
        private const val STATE_SYNC_STARTED = "sync_started"
    }

    private lateinit var model: StartModel

    /** Only while the first sync is on screen. */
    private var controller: SyncController? = null

    private val permissions = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
        val next = stepAfterAsking(granted)
        if (next == StartStep.CONNECT) model.notConnected(R.string.start_connect_refused) else model.step = next
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val stored = SessionStore.prefs(this)
        val signedIn = SessionStore.loadSession(stored) != null
        val fresh = ViewModelProvider(this)[StartModel::class.java].let {
            model = it
            it.server.isEmpty() && it.username.isEmpty() && it.step == StartStep.SIGN_IN
        }
        if (fresh) {
            val (server, username) = SessionStore.serverAndUsername(stored)
            model.server = savedInstanceState?.getString(STATE_SERVER) ?: server
            model.username = savedInstanceState?.getString(STATE_USERNAME) ?: username
            model.syncStarted = savedInstanceState?.getBoolean(STATE_SYNC_STARTED) ?: false
            // Between two steps when Android ended the app, or opened by somebody with a session.
            val later = savedInstanceState?.getString(STATE_STEP)?.let(StartStep::valueOf)?.takeIf { it != StartStep.SIGN_IN }
            if (signedIn) model.step = later ?: StartStep.DASHBOARD else if (later != null) model.backToSignIn()
        } else if (!signedIn && model.step != StartStep.SIGN_IN) {
            model.backToSignIn()
        }
        if (model.step == StartStep.DASHBOARD) return startMain()

        enableEdgeToEdge()
        setContent { HaelanTheme { Start() } }
    }

    @Composable
    private fun Start() {
        when (model.step) {
            StartStep.SIGN_IN -> SignInScreen(
                server = model.server,
                username = model.username,
                password = model.password,
                onServer = { model.server = it },
                onUsername = { model.username = it },
                onPassword = { model.password = it },
                working = model.working,
                expired = (model.ended || intent.getBooleanExtra(EXTRA_EXPIRED, false)) && !model.tried,
                unencrypted = SessionStore.insecureFallback,
                error = model.error,
                refusals = model.refusals,
                onSubmit = model::submit,
            )
            StartStep.CONNECT -> ConnectScreen(problem = model.connectProblem, answers = model.connectAnswers, onAllow = ::askHealthConnect, onLater = ::startMain)
            StartStep.FIRST_SYNC -> FirstSync()
            StartStep.DASHBOARD -> LaunchedEffect(Unit) { startMain() }
        }
    }

    @Composable
    private fun FirstSync() {
        val sync = remember { controller() } ?: return LaunchedEffect(Unit) { sessionOver() }
        val state by sync.state.collectAsStateWithLifecycle()
        LaunchedEffect(sync) { startFirstSync(sync, model.syncStarted) { model.syncStarted = true } }
        // What stood there before this screen's own run is not this person's first sync.
        val run = if (model.syncStarted) state.run else SyncRunState.Status(running = true)
        FirstSyncScreen(firstSyncOf(run, stopped = model.syncProblem != null), model.syncProblem, onDashboard = ::startMain)
    }

    private fun controller(): SyncController? = controller
        ?: SessionStore.loadSession(SessionStore.prefs(this))?.let { SyncController(this, it, this) }.also { controller = it }

    private fun askHealthConnect() = try {
        if (PermissionState(this).client() == null) model.notConnected(R.string.perm_unavailable)
        else permissions.launch(PermissionState.ASKED)
    } catch (e: RuntimeException) {
        // It can be updating, or gone since it was looked for: no reason for the app to stop.
        Log.w(TAG, "Health Connect could not be asked: $e")
        model.notConnected(R.string.perm_unavailable)
    }

    /**
     * On to the app, which reads the session from the store. CLEAR_TOP with SINGLE_TOP keeps one app
     * per task: one already in it is brought back (and anything above it closed) instead of a second
     * one stacking up with its own reads. A sync that is going goes on.
     */
    private fun startMain() {
        startActivity(Intent(this, AppActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }

    override fun onResume() {
        super.onResume()
        // Met while another app was in front, where no screen may be opened.
        if (controller?.sessionEnded == true) sessionOver()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE_STEP, model.step.name)
        outState.putString(STATE_SERVER, model.server)
        outState.putString(STATE_USERNAME, model.username)
        outState.putBoolean(STATE_SYNC_STARTED, model.syncStarted)
    }

    override fun onDestroy() {
        controller?.close()
        super.onDestroy()
    }

    // ---- What the sync asks of this screen (SyncScreen) ----

    override val inFront: Boolean get() = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

    override fun say(text: Int, long: Boolean) {
        model.syncProblem = getString(text)
    }

    override fun failed(error: Throwable) {
        // A run of somebody before, which this one waits for, is not what the screen is about.
        if (model.syncStarted) model.syncProblem = SyncRun.reasonFor(this, error)
    }

    override fun sessionOver() = openLogin(this, expired = true)

    // The routes of workouts are asked for one by one, on Phone sync.
    override fun runEndedOk() = Unit

    override fun askForRoute(id: String) = Unit
}
