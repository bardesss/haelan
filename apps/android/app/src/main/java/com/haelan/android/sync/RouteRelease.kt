package com.haelan.android.sync

import android.content.Context
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.ExerciseRoute
import androidx.health.connect.client.records.ExerciseSessionRecord
import com.haelan.android.InstanceClient
import com.haelan.android.R
import com.haelan.android.RouteLedger
import com.haelan.android.SessionStore
import com.haelan.android.SyncCursors
import com.haelan.android.SyncEngine
import com.haelan.android.SyncTypes
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Withheld routes, released one workout at a time from a screen in the foreground, which is the only
 * place that can. [onChanged] is told when a walk through the list has ended. Every method is called
 * on the main thread.
 */
class RouteRelease(
    private val context: Context,
    private val session: SyncEngine.Session,
    private val screen: SyncScreen,
    private val onChanged: () -> Unit,
) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val permissions = PermissionState(context)

    /**
     * The workout the route request was launched for. The contract answers with the route alone, not
     * the id it was asked about, and the answer can arrive in a new instance of the screen when the
     * phone turned while Health Connect's dialog was up - so the screen keeps it in its saved state
     * and puts it back here.
     */
    var pendingId: String? = null

    /**
     * A walk through the withheld routes is going, the tap's or the one after a run: a second walk
     * would read and send the same ids. Set and checked on the main thread before any walk
     * launches, so it is the one lock both kinds take.
     */
    private var releasing = false

    /** The tap. */
    fun release() {
        if (releasing) return
        releasing = true
        scope.launch { releaseNext() }
    }

    /** What Health Connect's dialog answered, null for every way of not releasing the route. */
    fun answered(route: ExerciseRoute?) {
        val id = pendingId
        // Held across the launch below: between the dialog closing and answerRoute starting, a
        // finished run must not start a walk of its own.
        releasing = true
        pendingId = null
        scope.launch { answerRoute(id, route) }
    }

    /** Starts [sendReadableRoutes] unless a walk is going or a route dialog is waiting on an answer. */
    fun sendReadable() {
        if (releasing || pendingId != null) return
        releasing = true
        scope.launch { sendReadableRoutes() }
    }

    fun close() = scope.cancel()

    private fun prefs() = SessionStore.prefs(context)

    /** Health Connect, or null after saying there is none. */
    private fun clientOrSaySo(): HealthConnectClient? =
        permissions.client().also { if (it == null) screen.say(R.string.perm_unavailable, long = true) }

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
        val client = clientOrSaySo()
        if (client == null) {
            finishRelease()
            return
        }
        val owner = RouteLedger.ownerOf(session)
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
                    pendingId = id
                    screen.askForRoute(id)
                    return
                }
            }
        }
        sendReleased(ready)
        finishRelease()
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
        val client = permissions.client()
        if (client == null) {
            finishRelease()
            return
        }
        val owner = RouteLedger.ownerOf(session)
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
            if (route == null) screen.say(R.string.routes_stopped, long = false)
            finishRelease()
            return
        }
        val client = clientOrSaySo()
        if (client == null) {
            finishRelease()
            return
        }
        when (val read = readSession(client, id)) {
            SessionRead.Gone -> RouteLedger.forget(prefs(), RouteLedger.ownerOf(session), id)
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
        onChanged()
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
        client: HealthConnectClient,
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
                InstanceClient.get(session.server, SyncCursors.pathFor(session.personId), session.cookie) {
                    SyncCursors.answerOf(it.body, System.currentTimeMillis())
                },
            )
        }
        val cutoverMs = when (fetched) {
            is SyncCursors.Fetch.Ready -> fetched.answer.cutovers[SyncTypes.forKey("exercise").dataTypeId]
            is SyncCursors.Fetch.Expired -> return endSession()
            is SyncCursors.Fetch.Unavailable -> return releaseFailed(fetched.error)
        }
        val outcome = SyncEngine.uploadReleased(session, context.packageName, prefs(), released, cutoverMs) { path, payload ->
            withContext(Dispatchers.IO) { InstanceClient.ingest(session.server, path, payload, session.cookie) { } }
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
        screen.sessionOver()
        return false
    }

    private fun releaseFailed(error: Throwable): Boolean {
        screen.failed(error)
        return false
    }

    private companion object {
        const val TAG = "haelan-sync"
    }
}
