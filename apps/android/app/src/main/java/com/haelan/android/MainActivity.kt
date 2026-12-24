package com.haelan.android

import android.content.Intent
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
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
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.contracts.ExerciseRouteRequestContract
import androidx.health.connect.client.records.ExerciseRoute
import androidx.health.connect.client.records.ExerciseSessionRecord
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
class MainActivity : ComponentActivity(), SyncRunState.Screen {

    companion object {
        /** Where the sync's own answers go, which is the only place a failure is written now. */
        private const val TAG = "haelan-sync"

        /** The workout whose route Health Connect is being asked for, across a recreation. */
        private const val STATE_PENDING_ROUTE = "pending_route_id"
    }

    private data class SyncOption(val key: String, val titleRes: Int)

    // The keys come from SyncTypes, so a toggle cannot exist for a type with no source
    // behind it. What stays here is only the label each key wears.
    private val activityOptions = SyncTypes.ACTIVITY_KEYS.map { SyncOption(it, titleRes(it)) }
    private val bodyOptions = SyncTypes.BODY_KEYS.map { SyncOption(it, titleRes(it)) }
    private val heartOptions = SyncTypes.HEART_KEYS.map { SyncOption(it, titleRes(it)) }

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

    private lateinit var groups: Map<String, SyncGroup>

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

    private lateinit var server: String
    private lateinit var personId: String
    private lateinit var cookie: String

    // One set for the whole app (SyncEngine.readPermissions): the screen that asks and the
    // worker that relies on the answer read the same strings.
    private val healthPermissions: Set<String> = SyncEngine.readPermissions()

    private val permissionLauncher = registerForActivityResult(
        PermissionController.createRequestPermissionResultContract(),
    ) { granted ->
        // A tap that changes nothing still answers: without this the button looks dead when
        // there is nothing left to ask, which is exactly when it gets tapped.
        showPermissions(healthPermissions - granted, afterRequest = true)
        sendNewlyAllowed(granted)
    }

    /**
     * What was granted while a run was going, asked about again when that run ends. Lost with this
     * activity, which costs nothing: [onResume] reads the permissions again.
     */
    private var grantedDuringRun: Set<String>? = null

    /**
     * Starts a run when [granted] lets a skipped type go, without waiting out [syncIfStale]'s gap.
     * True when it did.
     */
    private fun sendNewlyAllowed(granted: Set<String>): Boolean =
        when (painted.afterGrant(granted, SyncStatus.skips(prefs())) { isOn(it) }) {
            SyncRunState.AfterGrant.NOTHING -> false
            SyncRunState.AfterGrant.SYNC_AFTER_RUN -> {
                grantedDuringRun = granted
                false
            }
            SyncRunState.AfterGrant.SYNC_NOW -> {
                scope.launch { startSync() }
                true
            }
        }

    private lateinit var routesBlock: View
    private lateinit var routesStatus: TextView

    /**
     * The workout the route request below was launched for. The contract answers with the route
     * alone, not the id it was asked about, and the answer can arrive in a new instance of this
     * screen when the phone turned while Health Connect's dialog was up - so it is kept in the
     * saved state rather than in a closure.
     */
    private var pendingRouteId: String? = null

    /**
     * A walk through the withheld routes is going, the tap's or the one after a run: a second walk
     * would read and send the same ids. Set and checked on the main thread before any walk
     * launches, so it is the one lock both kinds take.
     */
    private var releasing = false

    private val routeLauncher = registerForActivityResult(ExerciseRouteRequestContract()) { route ->
        val id = pendingRouteId
        // Held across the launch below: between the dialog closing and answerRoute starting, a
        // finished run must not start a walk of its own.
        releasing = true
        pendingRouteId = null
        scope.launch { answerRoute(id, route) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // The chrome follows the phone by the glance's own rule (DynamicChrome): Material You's
        // wallpaper colours where Material says the phone has them, for the bar, the buttons and
        // the switches. Only those read the theme; the page, the cards and every word are token
        // colours named in the layout, so the screen keeps the palette it shares with the glance.
        DynamicChrome.applyTo(this)
        super.onCreate(savedInstanceState)

        val stored = SessionStore.prefs(this)
        val session = SessionStore.Session(
            intent.getStringExtra(LoginActivity.EXTRA_SERVER) ?: "",
            intent.getStringExtra(LoginActivity.EXTRA_PERSON_ID) ?: "",
            intent.getStringExtra(LoginActivity.EXTRA_COOKIE) ?: "",
            intent.getStringExtra(LoginActivity.EXTRA_USERNAME) ?: "",
        ).takeIf {
            it.server.isNotEmpty() && it.personId.isNotEmpty()
                && it.cookie.isNotEmpty() && it.username.isNotEmpty()
        } ?: SessionStore.loadSession(stored)
        if (session == null) {
            goLogin(expired = false)
            return
        }
        server = session.server
        personId = session.personId
        cookie = session.cookie
        pendingRouteId = savedInstanceState?.getString(STATE_PENDING_ROUTE)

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

        val activityGroup = SyncGroup(
            findViewById(R.id.progressActivityRow), findViewById(R.id.progressActivity), SyncTypes.ACTIVITY_KEYS,
        )
        val bodyGroup = SyncGroup(
            findViewById(R.id.progressBodyRow), findViewById(R.id.progressBody), SyncTypes.BODY_KEYS,
        )
        val heartGroup = SyncGroup(
            findViewById(R.id.progressHeartRow), findViewById(R.id.progressHeart), SyncTypes.HEART_KEYS,
        )
        groups = buildMap {
            for (key in SyncTypes.ACTIVITY_KEYS) put(key, activityGroup)
            for (key in SyncTypes.BODY_KEYS) put(key, bodyGroup)
            for (key in SyncTypes.HEART_KEYS) put(key, heartGroup)
        }

        findViewById<TextView>(R.id.accountLabel).text = getString(R.string.main_account, session.username)
        findViewById<MaterialButton>(R.id.buttonSignOut).setOnClickListener { signOut() }
        findViewById<MaterialButton>(R.id.buttonPermissions).setOnClickListener {
            scope.launch { checkProviderThen { permissionLauncher.launch(healthPermissions) } }
        }
        routesBlock = findViewById(R.id.routesBlock)
        routesStatus = findViewById(R.id.routesStatus)
        findViewById<MaterialButton>(R.id.buttonRoutes).setOnClickListener {
            if (releasing) return@setOnClickListener
            releasing = true
            scope.launch { releaseNext() }
        }
        syncButton.setOnClickListener { scope.launch { startSync() } }
        apiSyncButton.setOnClickListener { scope.launch { runApiSync() } }
        findViewById<MaterialButton>(R.id.buttonBattery).setOnClickListener { openBatterySettings() }

        buildRows(findViewById(R.id.rowsActivity), activityOptions)
        buildRows(findViewById(R.id.rowsBody), bodyOptions)
        buildRows(findViewById(R.id.rowsHeart), heartOptions)
        refreshSyncStatus()
        refreshBatteryCard()
        // Last, and deliberately: what this paints first may be a run this activity did not start,
        // which is what a screen created by a rotation has to show instead of an idle button.
        SyncRun.attach(this)
    }

    override fun onResume() {
        super.onResume()
        // A run outlives this screen, so it can meet a 401 while this screen is stopped, and an
        // activity started from the background is not shown. The notice waits for the resume.
        if (sessionEnded) {
            goLogin(expired = true)
            return
        }
        refreshSyncStatus()
        refreshBatteryCard()
        refreshRoutes()
        runThrew = false
        scope.launch { syncIfStale() }
        scope.launch {
            val client = healthClient(silent = true) ?: return@launch
            val granted = withContext(Dispatchers.IO) {
                client.permissionController.getGrantedPermissions()
            }
            showPermissions(healthPermissions - granted)
            // A grant made in Health Connect's own settings reaches no launcher. Not after a run
            // that threw or met a 401 since this resume: the next one asks again.
            if (!runThrew && !sessionEnded) sendNewlyAllowed(granted)
        }
    }

    /**
     * The system list where Hælan can be set to unrestricted. No permission needed to open
     * it: the choice stays with the person, and this screen only names it.
     */
    private fun openBatterySettings() {
        try {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        } catch (e: Exception) {
            Log.w(TAG, "battery settings not opened: ${e.message}")
        }
    }

    /**
     * Whether the system is currently allowed to pause this app. Read, never remembered:
     * the exemption can be granted or revoked between two resumes.
     */
    private fun isBatteryExempt(): Boolean {
        val power = getSystemService(POWER_SERVICE) as? PowerManager ?: return false
        return power.isIgnoringBatteryOptimizations(packageName)
    }

    private fun refreshBatteryCard() {
        if (!::batteryStatus.isInitialized) return
        batteryStatus.text = if (isBatteryExempt()) {
            getString(R.string.battery_exempt)
        } else {
            getString(R.string.battery_body)
        }
    }

    /**
     * One sentence per toggle about its last finished run. Never means no run ever finished
     * for it, empty means the last run finished and found nothing, and the day count is what
     * makes a silent gap visible after Doze stops the background run.
     */
    private fun statusText(key: String, nowMs: Long): String {
        val last = prefs().getLong(SyncStatus.lastKey(key), 0L)
        if (last <= 0L) return getString(R.string.status_never)
        val empty = prefs().getBoolean(SyncStatus.emptyKey(key), false)
        val days = SyncStatus.daysSince(last, nowMs)
        val base = if (empty) {
            if (days < 1L) getString(R.string.status_empty_today)
            else resources.getQuantityString(R.plurals.status_empty_days, days.toInt(), days.toInt())
        } else {
            if (days < 1L) getString(R.string.status_sent_today)
            else resources.getQuantityString(R.plurals.status_sent_days, days.toInt(), days.toInt())
        }
        return getString(R.string.status_at, base, SyncStatus.formatAt(last))
    }

    /**
     * The run as last painted, which holds why a type failed.
     *
     * The status line has two writers, this screen's own tick and the run's paint, and before this
     * they fought: paint set the reason, refreshSyncStatus overwrote the words from the prefs a
     * moment later and left the colour behind, so a row ended up red and still saying "never
     * synced". One writer now, and this is what it needs that the prefs cannot tell it.
     */
    private var painted = SyncRunState.Status()

    private fun refreshSyncStatus() {
        if (rowStatus.isEmpty()) return
        val nowMs = System.currentTimeMillis()
        for ((key, view) in rowStatus) {
            // A reason outranks the prefs sentence. The prefs know when a type last succeeded,
            // which stays true and stays useless while the reason it does not go now is unsaid.
            // Except for a skip the type has synced since (SyncRunState.Status.reasonOver). The
            // skip comes from the prefs too, so it is there after a restart or a background run.
            val lastSyncMs = prefs().getLong(SyncStatus.lastKey(key), 0L)
            view.text = painted.reasonOver(key, lastSyncMs, SyncStatus.skipOf(prefs(), key)) { getString(sentenceFor(it)) }
                ?: statusText(key, nowMs)
            // A skip's reason is no failure, so it keeps the colour every other sentence has.
            view.setTextColor(getColor(if (painted.hasFailed(key)) R.color.negative else R.color.text_secondary))
        }
    }

    /**
     * The tick and the sentence both answer one question: is there anything left to ask for.
     * [afterRequest] only changes the wording, because a request that granted everything and a
     * screen that was already complete read differently to somebody who just tapped.
     */
    private fun showPermissions(missing: Set<String>, afterRequest: Boolean = false) {
        if (!::permStatus.isInitialized) return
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
        pendingRouteId?.let { outState.putString(STATE_PENDING_ROUTE, it) }
    }

    // ---- Withheld routes: released one workout at a time, from the one screen that can ----

    private fun engineSession() = SyncEngine.Session(server, personId, cookie)

    /** The count comes from RouteLedger, which every run updates; nothing here keeps its own. */
    private fun refreshRoutes() {
        if (!::routesBlock.isInitialized) return
        val count = RouteLedger.load(prefs(), RouteLedger.ownerOf(engineSession())).withheld.size
        routesBlock.visibility = if (count > 0) View.VISIBLE else View.GONE
        routesStatus.text = resources.getQuantityString(R.plurals.routes_withheld, count, count)
    }

    /**
     * Walks the withheld list until it meets a route only the household can release, asks for
     * that one, and stops there until the answer comes back to [answerRoute].
     *
     * Each id is read again first, in the foreground, because the answer may have changed since
     * the sync that filed it: after one "Always allow" every other route in the list reads as
     * `Data` here and goes without a dialog, and a workout deleted from Health Connect since is
     * dropped rather than asked about. That read is also what keeps a stale id from blocking the
     * walk: Health Connect's route screen finishes cancelled for a session it cannot find, which
     * would look exactly like the household saying no.
     */
    private suspend fun releaseNext() {
        releasing = true
        val client = healthClient()
        if (client == null) {
            finishRelease()
            return
        }
        val owner = RouteLedger.ownerOf(engineSession())
        val ready = mutableListOf<Pair<ExerciseSessionRecord, ExerciseRoute?>>()
        val ledger = RouteLedger.load(prefs(), owner)
        for (id in ledger.withheld.sorted()) {
            val read = readSession(client, id)
            when (val step = RouteLedger.stepFor(id, read.forTriage(), ledger.sent)) {
                is RouteLedger.Step.Send -> ready += (read as SessionRead.Found).record to step.route
                RouteLedger.Step.SendWithoutRoute -> ready += (read as SessionRead.Found).record to null
                RouteLedger.Step.Forget -> RouteLedger.forget(prefs(), owner, id)
                // Not gone, only unreadable right now: left in the list for the next walk rather
                // than forgotten, and not allowed to stop this one.
                RouteLedger.Step.Skip -> continue
                RouteLedger.Step.MarkNone -> RouteLedger.record(prefs(), owner, mapOf(id to RouteLedger.Seen.NONE))
                RouteLedger.Step.Ask -> {
                    // What is already in hand goes first, so a dialog the household walks away
                    // from does not also cost the routes that needed none.
                    if (!sendReleased(ready)) {
                        finishRelease()
                        return
                    }
                    pendingRouteId = id
                    routeLauncher.launch(id)
                    return
                }
            }
        }
        sendReleased(ready)
        finishRelease()
    }

    /** Starts [sendReadableRoutes] unless a walk is going or a route dialog is waiting on an answer. */
    private fun startReadableRoutes() {
        if (releasing || pendingRouteId != null) return
        releasing = true
        scope.launch { sendReadableRoutes() }
    }

    /**
     * The walk a finished run of this screen makes on its own: every withheld route Health Connect
     * now hands over in the foreground goes, so after one "Always allow" the routes arrive with the
     * next sync and nobody has to find the release button. That includes the edits a change-feed
     * drain refused for delivered workouts, which wait in the same list.
     *
     * A route only the household can release stays in the list: a dialog nobody tapped for is the
     * app asking out of nowhere. A send that fails leaves every id where it was, as the tap does.
     */
    private suspend fun sendReadableRoutes() {
        releasing = true
        val client = healthClient(silent = true)
        if (client == null) {
            finishRelease()
            return
        }
        val owner = RouteLedger.ownerOf(engineSession())
        val ready = mutableListOf<Pair<ExerciseSessionRecord, ExerciseRoute?>>()
        val ledger = RouteLedger.load(prefs(), owner)
        for (id in ledger.withheld.sorted()) {
            val read = readSession(client, id)
            when (val step = RouteLedger.stepFor(id, read.forTriage(), ledger.sent)) {
                is RouteLedger.Step.Send -> ready += (read as SessionRead.Found).record to step.route
                RouteLedger.Step.SendWithoutRoute -> ready += (read as SessionRead.Found).record to null
                RouteLedger.Step.Forget -> RouteLedger.forget(prefs(), owner, id)
                RouteLedger.Step.MarkNone -> RouteLedger.record(prefs(), owner, mapOf(id to RouteLedger.Seen.NONE))
                RouteLedger.Step.Ask, RouteLedger.Step.Skip -> Unit
            }
        }
        sendReleased(ready)
        finishRelease()
    }

    /**
     * Health Connect's answer for [id]. Null is every way of not releasing it - "Don't allow",
     * the back button, a dialog that never drew - and all of them stop the walk: asking about the
     * next workout straight after the household declined this one would be the app arguing.
     */
    private suspend fun answerRoute(id: String?, route: ExerciseRoute?) {
        releasing = true
        if (id == null || route == null) {
            if (route == null) Toast.makeText(this, R.string.routes_stopped, Toast.LENGTH_SHORT).show()
            finishRelease()
            return
        }
        val client = healthClient()
        if (client == null) {
            finishRelease()
            return
        }
        when (val read = readSession(client, id)) {
            SessionRead.Gone -> RouteLedger.forget(prefs(), RouteLedger.ownerOf(engineSession()), id)
            SessionRead.Failed -> {
                finishRelease()
                return
            }
            is SessionRead.Found -> if (!sendReleased(listOf(read.record to route))) {
                finishRelease()
                return
            }
        }
        releaseNext()
    }

    private fun finishRelease() {
        releasing = false
        refreshRoutes()
    }

    /**
     * [RouteLedger.Read] with the record kept, which sending the route needs. The ledger's own
     * shape holds only the result, because a test cannot build a record that carries
     * ConsentRequired.
     */
    private sealed interface SessionRead {
        data class Found(val record: ExerciseSessionRecord) : SessionRead
        data object Gone : SessionRead
        data object Failed : SessionRead
    }

    private fun SessionRead.forTriage(): RouteLedger.Read = when (this) {
        is SessionRead.Found -> RouteLedger.Read.Found(record.exerciseRouteResult)
        SessionRead.Gone -> RouteLedger.Read.Gone
        SessionRead.Failed -> RouteLedger.Read.Failed
    }

    /**
     * One session by its id, telling "the workout is gone" apart from "it could not be read now":
     * only the first may cost an id the household may still want released.
     *
     * Gone has one spelling per client. On Android 14 and later connect-client reads by id and,
     * finding nothing, throws `RemoteException("No records")` itself
     * (HealthConnectClientUpsideDownImpl.readRecord, connect-client 1.1.0) - the same class a
     * provider that died mid-call throws, so the message is what tells them apart. The platform's
     * own ERROR_INVALID_ARGUMENT arrives as an IllegalArgumentException (ExceptionConverter), which
     * is an id Health Connect refuses outright. Everything else - a revoked permission, a
     * restarting provider - is Failed.
     */
    private suspend fun readSession(
        client: androidx.health.connect.client.HealthConnectClient,
        id: String,
    ): SessionRead = withContext(Dispatchers.IO) {
        try {
            SessionRead.Found(client.readRecord(ExerciseSessionRecord::class, id).record)
        } catch (e: IllegalArgumentException) {
            SessionRead.Gone
        } catch (e: android.os.RemoteException) {
            if (e.message == "No records") SessionRead.Gone else SessionRead.Failed
        } catch (e: Exception) {
            Log.w(TAG, "route session $id not read: ${e.message ?: e.javaClass.simpleName}")
            SessionRead.Failed
        }
    }

    /** Posts released routes, a null one as a session without a route; false when they did not land, having said why. */
    private suspend fun sendReleased(released: List<Pair<ExerciseSessionRecord, ExerciseRoute?>>): Boolean {
        if (released.isEmpty()) return true
        // The exercise session's key includes its source, so the route must be filed under the
        // identity the sync gave the session, and that depends on the instance's cutover. One
        // cursors request per release is the cost of asking instead of remembering.
        val fetched = withContext(Dispatchers.IO) {
            SyncCursors.fetchOf(
                InstanceClient.get(server, SyncCursors.pathFor(personId), cookie) {
                    SyncCursors.answerOf(it.body, System.currentTimeMillis())
                },
            )
        }
        val cutoverMs = when (fetched) {
            is SyncCursors.Fetch.Ready -> fetched.answer.cutovers[SyncTypes.forKey("exercise").dataTypeId]
            is SyncCursors.Fetch.Expired -> return endSession()
            is SyncCursors.Fetch.Unavailable -> return releaseFailed(fetched.error)
        }
        val outcome = SyncEngine.uploadReleased(engineSession(), packageName, prefs(), released, cutoverMs) { path, payload ->
            withContext(Dispatchers.IO) { InstanceClient.ingest(server, path, payload, cookie) { } }
        }
        if (outcome is InstanceClient.Outcome.Failed) {
            val error = outcome.error
            if (error is InstanceClient.InstanceHttpException && error.status == 401) return endSession()
            return releaseFailed(error)
        }
        return true
    }

    /** The same end a run's 401 gets: the cookie is forgotten and login says why. */
    private fun endSession(): Boolean {
        SessionStore.clearSession(prefs())
        goLogin(expired = true)
        return false
    }

    private fun releaseFailed(error: Throwable): Boolean {
        Toast.makeText(this, getString(R.string.sync_failed, SyncRun.reasonFor(this, error)), Toast.LENGTH_LONG)
            .show()
        return false
    }

    /**
     * The screen goes; the run does not. The scope cancelled here is this screen's own work, the
     * permission read and the sign-out; the sync is not in it, because a rotation that cancelled
     * an upload would leave the instance's cursor ahead of what never landed.
     */
    override fun onDestroy() {
        SyncRun.detach(this)
        scope.cancel()
        super.onDestroy()
    }

    private fun prefs() = SessionStore.prefs(this)

    private fun isOn(key: String): Boolean = prefs().getBoolean("sync_$key", true)

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun buildRows(container: LinearLayout, options: List<SyncOption>) {
        for (option in options) {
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
                text = getString(option.titleRes)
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
                isChecked = isOn(option.key)
                contentDescription = getString(option.titleRes)
                setOnCheckedChangeListener { _, checked ->
                    prefs().edit().putBoolean("sync_${option.key}", checked).apply()
                }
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
        val session = SessionStore.prefs(app)
        // Read before the session is cleared: the POST names the session it ends.
        val instance = server
        val ending = cookie
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            signOutInOrder(
                io = Dispatchers.IO,
                // The last glance is health data on the device; it leaves with the session. Every
                // open glance is closed first (forgetGlances), so a read still in flight on the
                // glance screen underneath cannot write the glance back after the delete.
                forgetGlances = { forgetGlances(GlanceRegistry.app) { GlanceStore.encrypted(app).delete() } },
                clearSession = { SessionStore.clearSession(session) },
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

    private suspend fun healthClient(silent: Boolean = false): HealthConnectClient? {
        val availability = HealthConnectClient.getSdkStatus(this)
        if (availability != HealthConnectClient.SDK_AVAILABLE) {
            if (!silent) Toast.makeText(this, R.string.perm_unavailable, Toast.LENGTH_LONG).show()
            return null
        }
        return HealthConnectClient.getOrCreate(this)
    }

    private suspend fun checkProviderThen(block: suspend () -> Unit) {
        if (healthClient() == null) return
        block()
    }

    // ---- The sync on screen: the run belongs to SyncRun, and this screen draws it ----

    /**
     * Set when a run met a 401 while this screen could not act on it. Nothing resets it: the
     * screen that reads it is on its way to login.
     */
    private var sessionEnded = false

    /** This screen has painted the current run as going, so the end it paints next is that run's. */
    private var watchingRun = false

    /** The latest run threw, since this screen last resumed: not a run that ended Ok. */
    private var runThrew = false

    /**
     * The tap. The toggles say what travels, the run belongs to [SyncRun] - which no rotation
     * cancels - and this only refuses the taps that cannot start one.
     */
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
    private val onOpenGapMs = 15L * 60L * 1000L

    /**
     * A run when the screen comes back and the last one that counts is a while ago. Silent either
     * way: this is not a tap, so a screen that decides against it says nothing, and one that
     * decides for it draws the run it already knows how to draw.
     */
    private suspend fun syncIfStale() {
        // No check for a run already going: SyncRun.start refuses a second one itself, because
        // SyncRunState.begin owns that rule. Repeating it here would be a second place to get it
        // wrong.
        val sending = (activityOptions + bodyOptions + heartOptions).filter { isOn(it.key) }
        if (sending.isEmpty()) return
        val lastRun = SyncStatus.lastRunMs(prefs(), sending.map { it.key })
        if (System.currentTimeMillis() - lastRun < onOpenGapMs) return
        startSync()
    }

    private suspend fun startSync() {
        val sending = (activityOptions + bodyOptions + heartOptions).filter { isOn(it.key) }
        if (sending.isEmpty()) {
            Toast.makeText(this, R.string.sync_none, Toast.LENGTH_SHORT).show()
            return
        }
        val client = healthClient() ?: return
        SyncRun.start(this, client, SyncEngine.Session(server, personId, cookie), sending.map { it.key }.toSet())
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
                withContext(Dispatchers.IO) { InstanceClient.runApiSync(server, cookie) }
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
     * The run, as this screen draws it: the button, the three bars and the box at the end of each
     * row. Called whenever the run changes and once when this activity attaches, so a screen
     * created by a rotation shows the run that is still going instead of an idle button.
     */
    override fun paint(status: SyncRunState.Status) {
        // Handed to the one writer of the status line rather than written here, so a tick landing
        // a moment later cannot overwrite the words and leave the colour.
        painted = status
        refreshSyncStatus()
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
        for (group in groups.values.toSet()) {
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
        refreshSyncStatus()
        // A finished run may have met new withheld routes, or delivered some the list still named.
        if (!status.running) refreshRoutes()
        if (status.running) {
            if (!watchingRun) runThrew = false
            watchingRun = true
        } else if (watchingRun) {
            watchingRun = false
            val granted = grantedDuringRun
            grantedDuringRun = null
            // Only while the screen is in front: a run outlives a stopped screen, and a pass from
            // there could post, then meet a 401 and open the login, or toast over another app.
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                // A run started here ends here too, and the routes wait for that end. None starts
                // after one that threw: it would likely fail the same way, and the stored skip
                // asks again on the next resume.
                val again = granted != null && !sessionEnded && !runThrew && sendNewlyAllowed(granted)
                if (!again && endedOk(status)) startReadableRoutes()
            }
        }
    }

    /**
     * A run that ended Ok: it neither threw nor met a 401, which only this screen was told, and
     * its own marks say the rest (SyncRunState.Status.endedOk).
     */
    private fun endedOk(status: SyncRunState.Status): Boolean =
        !runThrew && !sessionEnded && status.endedOk

    /**
     * The session is over. The cookie is already forgotten by the run that met the 401, so this
     * only says so, and only while this screen is up to say it: a run that outlives the screen can
     * meet the 401 while it is stopped, and that case waits in [onResume].
     */
    override fun sessionExpired() {
        sessionEnded = true
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) goLogin(expired = true)
    }

    /** The run threw, which is not one type's failure: the screen says so once, and that is all. */
    override fun runFailed(error: Throwable) {
        runThrew = true
        Toast.makeText(this, getString(R.string.sync_failed, SyncRun.reasonFor(this, error)), Toast.LENGTH_LONG)
            .show()
    }
}
