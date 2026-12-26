package com.haelan.android

import android.content.Intent
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.contracts.ExerciseRouteRequestContract
import androidx.lifecycle.Lifecycle
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.button.MaterialButton
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.progressindicator.CircularProgressIndicator
import com.google.android.material.progressindicator.LinearProgressIndicator
import com.haelan.android.glance.GlanceRegistry
import com.haelan.android.glance.GlanceStore
import com.haelan.android.glance.forgetGlances
import com.haelan.android.glance.ui.DynamicChrome
import com.haelan.android.sync.BatteryState
import com.haelan.android.sync.PermissionState
import com.haelan.android.sync.RouteRelease
import com.haelan.android.sync.SyncController
import com.haelan.android.sync.SyncGroupName
import com.haelan.android.sync.SyncRow
import com.haelan.android.sync.SyncScreen
import com.haelan.android.sync.SyncUi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Sync screen: permissions, one toggle per data type, and a sync button.
 * Read-only by design - it never writes to Health Connect, only reads a trailing window and
 * POSTs it to the haelan instance from sign-in.
 */
class MainActivity : ComponentActivity(), SyncScreen {

    companion object {
        /** Where the sync's own answers go, which is the only place a failure is written now. */
        private const val TAG = "haelan-sync"

        /** The workout whose route Health Connect is being asked for, across a recreation. */
        private const val STATE_PENDING_ROUTE = "pending_route_id"
    }

    // The rows come from SyncTypes, so a toggle cannot exist for a type with no source behind it.
    // What stays here is only the label each key wears.
    private fun titleRes(key: String): Int = when (key) {
        "steps" -> R.string.type_steps
        "distance" -> R.string.type_distance
        "elevation" -> R.string.type_elevation
        "active_energy" -> R.string.type_active_energy
        "basal" -> R.string.type_basal
        "exercise" -> R.string.type_exercise
        "sleep" -> R.string.type_sleep
        "weight" -> R.string.type_weight
        "height" -> R.string.type_height
        "body_fat" -> R.string.type_body_fat
        "lean_mass" -> R.string.type_lean_mass
        "bone_mass" -> R.string.type_bone_mass
        "body_water" -> R.string.type_body_water
        "body_temp" -> R.string.type_body_temp
        "glucose" -> R.string.type_glucose
        "hydration" -> R.string.type_hydration
        "nutrition" -> R.string.type_nutrition
        "heart_rate" -> R.string.type_heart_rate
        "resting" -> R.string.type_resting
        "hrv" -> R.string.type_hrv
        "spo2" -> R.string.type_spo2
        "breathing" -> R.string.type_breathing
        "vo2" -> R.string.type_vo2
        // Louder than a blank label: a key declared without one is a mistake, not a state.
        else -> throw IllegalArgumentException("no label for sync type $key")
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var permCheck: ImageView
    private lateinit var permStatus: TextView
    private lateinit var syncButton: MaterialButton
    private lateinit var apiSyncButton: MaterialButton
    private lateinit var apiSyncStatus: TextView
    private lateinit var batteryStatus: TextView

    /**
     * One bar inside each card, filled as the types of that card go: the three groups are the
     * three cards the screen already has, so the bar says which part of the sync is still running
     * without a line of text for every type.
     *
     * The card's own keys are here because everything the bar shows is read off the run's marks:
     * how many of them the run carries, how many have an answer, and whether one of them failed.
     */
    private class SyncGroup(val row: View, val bar: LinearProgressIndicator, val keys: List<String>)

    private lateinit var groups: List<SyncGroup>

    /** The state box each row carries, by the same key its toggle uses. */
    private val rowStates = mutableMapOf<String, RowState>()

    /** The sentence under each toggle that names its last finished run. */
    private val rowStatus = mutableMapOf<String, TextView>()

    /**
     * The box at the end of a row: spinning while its type is going, then the mark it left. The
     * slot keeps its size in all three states, so a running sync does not make the rows jump.
     */
    private class RowState(val spinner: View, val done: View, val error: View) {
        fun hide() {
            spinner.visibility = View.GONE
            done.visibility = View.GONE
            error.visibility = View.GONE
        }

        fun running() {
            hide()
            spinner.visibility = View.VISIBLE
        }

        fun synced() {
            hide()
            done.visibility = View.VISIBLE
        }

        fun failed() {
            hide()
            error.visibility = View.VISIBLE
        }
    }

    private lateinit var session: SessionStore.Session
    private lateinit var controller: SyncController
    private lateinit var routes: RouteRelease
    private lateinit var routesBlock: View
    private lateinit var routesStatus: TextView

    private val permissionLauncher = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract(),
    ) { granted ->
        // A tap that changes nothing still answers: without this the button looks dead when
        // there is nothing left to ask, which is exactly when it gets tapped.
        showPermissions(controller.permissionsAnswered(granted), afterRequest = true)
    }

    private val routeLauncher = registerForActivityResult(ExerciseRouteRequestContract()) { routes.answered(it) }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The chrome follows the phone by the glance's own rule (DynamicChrome): Material You's
        // wallpaper colours where Material says the phone has them, for the bar, the buttons and
        // the switches. Only those read the theme; the page, the cards and every word are token
        // colours named in the layout, so the screen keeps the palette it shares with the glance.
        DynamicChrome.applyTo(this)
        super.onCreate(savedInstanceState)

        val stored = SessionStore.prefs(this)
        val signedIn = SessionStore.Session(
            intent.getStringExtra(LoginActivity.EXTRA_SERVER) ?: "",
            intent.getStringExtra(LoginActivity.EXTRA_PERSON_ID) ?: "",
            intent.getStringExtra(LoginActivity.EXTRA_COOKIE) ?: "",
            intent.getStringExtra(LoginActivity.EXTRA_USERNAME) ?: "",
        ).takeIf {
            it.server.isNotEmpty() && it.personId.isNotEmpty()
                && it.cookie.isNotEmpty() && it.username.isNotEmpty()
        } ?: SessionStore.loadSession(stored)
        if (signedIn == null) {
            goLogin(expired = false)
            return
        }
        session = signedIn

        // The background sync lives as long as a sign-in does: it is scheduled at sign-in and
        // again on every start here (a repeat enqueue updates the same work), and the sign-out
        // needs no matching cancel because a worker with no session no-ops until the next
        // sign-in enqueues again.
        SyncSchedule.enqueue(this)

        // As the glance and the web page do: the status bar's icons then follow the phone's light or
        // dark, where the theme alone left them white over the light bar.
        enableEdgeToEdge()
        setContentView(R.layout.activity_main)
        findViewById<View>(R.id.topBarFrame).padForSystemBars(bottom = false)
        findViewById<View>(R.id.mainScroll).padForSystemBars(top = false)
        // A screen below the glance, as the in-app web page is: back to it, whatever opened this.
        findViewById<MaterialToolbar>(R.id.topBar).setNavigationOnClickListener { finish() }
        permCheck = findViewById(R.id.permCheck)
        permStatus = findViewById(R.id.permStatus)
        syncButton = findViewById(R.id.buttonSync)
        apiSyncButton = findViewById(R.id.buttonApiSync)
        apiSyncStatus = findViewById(R.id.apiSyncStatus)
        batteryStatus = findViewById(R.id.batteryStatus)

        groups = listOf(
            SyncGroup(findViewById(R.id.progressActivityRow), findViewById(R.id.progressActivity), SyncTypes.ACTIVITY_KEYS),
            SyncGroup(findViewById(R.id.progressBodyRow), findViewById(R.id.progressBody), SyncTypes.BODY_KEYS),
            SyncGroup(findViewById(R.id.progressHeartRow), findViewById(R.id.progressHeart), SyncTypes.HEART_KEYS),
        )

        findViewById<TextView>(R.id.accountLabel).text = getString(R.string.main_account, session.username)
        findViewById<MaterialButton>(R.id.buttonSignOut).setOnClickListener { signOut() }
        findViewById<MaterialButton>(R.id.buttonPermissions).setOnClickListener {
            if (PermissionState(this).client() == null) say(R.string.perm_unavailable, long = true)
            else permissionLauncher.launch(PermissionState.ASKED)
        }
        routesBlock = findViewById(R.id.routesBlock)
        routesStatus = findViewById(R.id.routesStatus)
        findViewById<MaterialButton>(R.id.buttonRoutes).setOnClickListener { routes.release() }
        syncButton.setOnClickListener { scope.launch { controller.syncNow() } }
        apiSyncButton.setOnClickListener { scope.launch { runApiSync() } }
        findViewById<MaterialButton>(R.id.buttonBattery).setOnClickListener { openBatterySettings() }

        // The run belongs to neither: what the controller shows first may be one this activity did not
        // start, which is what a screen created by a rotation has to show instead of an idle button.
        controller = SyncController(this, session, this)
        routes = RouteRelease(this, SyncEngine.Session(session.server, session.personId, session.cookie), this) {
            controller.routesChanged()
        }
        routes.pendingId = savedInstanceState?.getString(STATE_PENDING_ROUTE)

        val rows = controller.state.value.rows.groupBy { it.group }
        buildRows(findViewById(R.id.rowsActivity), rows.getValue(SyncGroupName.ACTIVITY))
        buildRows(findViewById(R.id.rowsBody), rows.getValue(SyncGroupName.BODY))
        buildRows(findViewById(R.id.rowsHeart), rows.getValue(SyncGroupName.HEART))
        scope.launch(Dispatchers.Main.immediate) { controller.state.collect { draw(it) } }
    }

    override fun onResume() {
        super.onResume()
        // A run outlives this screen, so it can meet a 401 while this screen is stopped, and an
        // activity started from the background is not shown. The notice waits for the resume.
        if (controller.sessionEnded) {
            goLogin(expired = true)
            return
        }
        controller.resumed()
        // Also when nothing changed: a row counts the days since its last run.
        draw(controller.state.value)
        scope.launch { controller.syncIfStale() }
        scope.launch { controller.checkPermissions()?.let { showPermissions(it) } }
    }

    private fun openBatterySettings() {
        try {
            startActivity(BatteryState(this).settings())
        } catch (e: Exception) {
            Log.w(TAG, "battery settings not opened: ${e.message}")
        }
    }

    /**
     * One sentence per toggle about its last finished run. Never means no run ever finished
     * for it, empty means the last run finished and found nothing, and the day count is what
     * makes a silent gap visible after Doze stops the background run.
     */
    private fun statusText(row: SyncRow, nowMs: Long): String {
        if (row.lastMs <= 0L) return getString(R.string.status_never)
        val days = SyncStatus.daysSince(row.lastMs, nowMs)
        val base = if (row.empty) {
            if (days < 1L) getString(R.string.status_empty_today)
            else resources.getQuantityString(R.plurals.status_empty_days, days.toInt(), days.toInt())
        } else {
            if (days < 1L) getString(R.string.status_sent_today)
            else resources.getQuantityString(R.plurals.status_sent_days, days.toInt(), days.toInt())
        }
        return getString(R.string.status_at, base, SyncStatus.formatAt(row.lastMs))
    }

    /**
     * The tick and the sentence both answer one question: is there anything left to ask for.
     * [afterRequest] only changes the wording, because a request that granted everything and a
     * screen that was already complete read differently to somebody who just tapped.
     */
    private fun showPermissions(missing: Set<String>, afterRequest: Boolean = false) {
        val granted = missing.isEmpty()
        permCheck.visibility = if (granted) View.VISIBLE else View.GONE
        permStatus.text = when {
            !granted -> getString(R.string.perm_missing, missing.size.toString())
            afterRequest -> getString(R.string.perm_already)
            else -> getString(R.string.perm_granted)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::routes.isInitialized) routes.pendingId?.let { outState.putString(STATE_PENDING_ROUTE, it) }
    }

    // ---- What the sync asks of this screen (SyncScreen) ----

    override val inFront: Boolean get() = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)

    override fun say(text: Int, long: Boolean) =
        Toast.makeText(this, text, if (long) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()

    override fun failed(error: Throwable) =
        Toast.makeText(this, getString(R.string.sync_failed, SyncRun.reasonFor(this, error)), Toast.LENGTH_LONG).show()

    override fun sessionOver() = goLogin(expired = true)

    override fun runEndedOk() = routes.sendReadable()

    override fun askForRoute(id: String) = routeLauncher.launch(id)

    /**
     * The screen goes; the run does not. What is cancelled here is this screen's own work, the
     * permission read, the routes and the sign-out; the sync is not in it, because a rotation that cancelled
     * an upload would leave the instance's cursor ahead of what never landed.
     */
    override fun onDestroy() {
        if (::controller.isInitialized) controller.close()
        if (::routes.isInitialized) routes.close()
        scope.cancel()
        super.onDestroy()
    }

    private fun prefs() = SessionStore.prefs(this)

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun buildRows(container: LinearLayout, rows: List<SyncRow>) {
        for (option in rows) {
            val label = titleRes(option.key)
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), dp(10), dp(12), dp(10))
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                )
            }
            val texts = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
            // The glance's body type: bodyMedium for the type's name, bodySmall for the two lines
            // under it. The appearance first, because it carries a colour of its own and the token
            // colour set after it is the one that has to win.
            val title = TextView(this).apply {
                text = getString(label)
                setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyMedium)
                setTextColor(getColor(R.color.text_primary))
            }
            val subtitle = TextView(this).apply {
                setText(R.string.src_health_connect)
                setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodySmall)
                setTextColor(getColor(R.color.text_muted))
            }
            val status = TextView(this).apply {
                setText(R.string.status_never)
                setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodySmall)
                setTextColor(getColor(R.color.text_secondary))
            }
            texts.addView(title)
            texts.addView(subtitle)
            texts.addView(status)
            rowStatus[option.key] = status
            val toggle = MaterialSwitch(this).apply {
                isChecked = option.on
                contentDescription = getString(label)
                setOnCheckedChangeListener { _, checked -> controller.setOn(option.key, checked) }
            }
            row.setOnClickListener { toggle.toggle() }
            row.addView(texts)
            // The state box: a slot of its own so the row does not change width as a type goes
            // from waiting to spinning to marked. A log line would have to name the type; the
            // row is where somebody looks for the type that did not go.
            val spinner = CircularProgressIndicator(this).apply {
                isIndeterminate = true
                trackThickness = dp(2)
                setIndicatorColor(getColor(R.color.accent))
                visibility = View.GONE
                layoutParams = FrameLayout.LayoutParams(dp(18), dp(18), Gravity.CENTER)
            }
            val done = ImageView(this).apply {
                setImageResource(R.drawable.ic_check_ok)
                contentDescription = getString(R.string.type_sent)
                visibility = View.GONE
                layoutParams = FrameLayout.LayoutParams(dp(16), dp(16), Gravity.CENTER)
            }
            val error = ImageView(this).apply {
                setImageResource(R.drawable.ic_error)
                contentDescription = getString(R.string.type_failed)
                visibility = View.GONE
                layoutParams = FrameLayout.LayoutParams(dp(16), dp(16), Gravity.CENTER)
            }
            val state = FrameLayout(this).apply {
                layoutParams = LinearLayout.LayoutParams(dp(20), dp(20)).apply {
                    marginEnd = dp(10)
                }
                addView(spinner)
                addView(done)
                addView(error)
            }
            rowStates[option.key] = RowState(spinner, done, error)
            row.addView(state)
            row.addView(toggle)
            container.addView(row)
        }
    }

    /**
     * Through the application's context, with a task of its own, so a sign-out that finishes after
     * this screen was destroyed (back pressed mid-way) still lands on sign-in.
     */
    private fun goLogin(expired: Boolean) {
        applicationContext.startActivity(Intent(applicationContext, LoginActivity::class.java).apply {
            putExtra(LoginActivity.EXTRA_EXPIRED, expired)
            // This screen is opened from the glance, which stays underneath it. Signing out or
            // losing the session has to take the glance with it: otherwise back from sign-in
            // lands on a glance for a session that is gone.
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        })
        finish()
    }

    /**
     * Signs out in [signOutInOrder]'s order: the phone forgets first, the instance is told after,
     * and nothing waits on it. Started undispatched, so a back press landing before the main thread
     * gets round to it cannot cancel it before it has begun; past that, NonCancellable holds.
     */
    private fun signOut() {
        val app = applicationContext
        val stored = SessionStore.prefs(app)
        // Read before the session is cleared: the POST names the session it ends.
        val instance = session.server
        val ending = session.cookie
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            signOutInOrder(
                io = Dispatchers.IO,
                // The last glance is health data on the device; it leaves with the session. Every
                // open glance is closed first (forgetGlances), so a read still in flight on the
                // glance screen underneath cannot write the glance back after the delete.
                forgetGlances = { forgetGlances(GlanceRegistry.app) { GlanceStore.encrypted(app).delete() } },
                clearSession = { SessionStore.clearSession(stored) },
                // The in-app web page (WebPageActivity) keeps the session as a cookie of its own, the
                // web app's storage beside it and the view's cache; all of it leaves with the session.
                // On the main thread, where the web view's pieces want to be called.
                clearWebData = { WebData.clear(app) },
                // An instance that is unreachable must not be able to keep somebody signed in, nor
                // hold the screen: the POST goes on its own, and sign-in opens meanwhile.
                sendLogout = {
                    SignOut.background.launch { InstanceClient.post(instance, "/api/auth/logout", "{}", ending) { } }
                },
                goLogin = { goLogin(expired = false) },
            )
        }
    }

    /**
     * The Health API sync tap: one request, one line under the button. Not a [SyncRun] - nothing
     * here reads Health Connect, and the instance's run is the instance's to report - so it lives in
     * this screen's scope and a rotation mid-request only loses the line, never the run it asked for.
     *
     * The button is off while the request is out, so a second tap cannot race the first into a 409
     * it caused itself, and the line is cleared as it goes out, so an earlier answer is not read as
     * this tap's. A 401 ends the session the way every other exchange on this screen ends it.
     */
    private suspend fun runApiSync() {
        apiSyncButton.isEnabled = false
        val answer = try {
            ApiSync.tap(clearLine = {
                apiSyncStatus.text = ""
                apiSyncStatus.visibility = View.GONE
            }) {
                withContext(Dispatchers.IO) { InstanceClient.runApiSync(session.server, session.cookie) }
            }
        } finally {
            apiSyncButton.isEnabled = true
        }
        if (answer is ApiSync.Answer.Failed) {
            val error = answer.error
            if (error is InstanceClient.InstanceHttpException && error.status == 401) {
                SessionStore.clearSession(prefs())
                goLogin(expired = true)
                return
            }
        }
        val line = ApiSync.lineFor(answer)
        apiSyncStatus.text = when {
            answer is ApiSync.Answer.Failed -> SyncRun.reasonFor(this, answer.error)
            answer is ApiSync.Answer.Cooldown && line != null -> getString(line, answer.seconds)
            line != null -> getString(line)
            else -> return
        }
        apiSyncStatus.visibility = View.VISIBLE
    }

    /**
     * The sync, as this screen draws it: the button, the three bars, and each row's sentence and
     * box. Called whenever it changes and once when this activity is made, so a screen created by a
     * rotation shows the run that is still going instead of an idle button.
     */
    private fun draw(ui: SyncUi) {
        val status = ui.run
        val nowMs = System.currentTimeMillis()
        for (row in ui.rows) {
            val view = rowStatus.getValue(row.key)
            view.text = row.problem ?: statusText(row, nowMs)
            // A skip's reason is no failure, so it keeps the colour every other sentence has.
            view.setTextColor(getColor(if (status.hasFailed(row.key)) R.color.negative else R.color.text_secondary))
        }
        syncButton.isEnabled = !status.running
        syncButton.setText(if (status.running) R.string.sync_working else R.string.sync_action)
        for ((key, box) in rowStates) {
            when (status.marks[key]) {
                SyncRunState.Mark.RUNNING -> box.running()
                SyncRunState.Mark.SENT -> box.synced()
                SyncRunState.Mark.FAILED -> box.failed()
                // A type with nothing behind it and a type the run never reached show the same box:
                // what keeps "nothing there" and "never ran" apart is the sentence below, and that
                // sentence is read from the prefs rather than drawn from the mark. A skipped type
                // has its own sentence there and no mark either: nothing went wrong.
                SyncRunState.Mark.EMPTY, SyncRunState.Mark.SKIPPED, SyncRunState.Mark.IDLE, null -> box.hide()
            }
        }
        for (group in groups) {
            val carrying = group.keys.filter { it in status.sending }
            if (carrying.isEmpty()) {
                group.row.visibility = View.GONE
                continue
            }
            group.row.visibility = View.VISIBLE
            group.bar.max = carrying.size
            group.bar.setProgressCompat(carrying.count { status.marks[it]?.answered == true }, true)
            val failed = carrying.any { status.marks[it] == SyncRunState.Mark.FAILED }
            group.bar.setIndicatorColor(getColor(if (failed) R.color.warning else R.color.accent))
        }
        batteryStatus.setText(if (ui.inBackground) R.string.battery_exempt else R.string.battery_body)
        routesBlock.visibility = if (ui.routesWaiting > 0) View.VISIBLE else View.GONE
        routesStatus.text = resources.getQuantityString(R.plurals.routes_withheld, ui.routesWaiting, ui.routesWaiting)
    }
}
