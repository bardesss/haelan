package com.haelan.android

import android.content.Context
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.Instant

/**
 * The sync without a screen. Same engine the button runs, with a reporter that logs
 * instead of drawing rows: a worker cannot touch a view, and a sync that needs one open is
 * the manual sync this task stops depending on.
 *
 * Silent by design: no notification, no toast. A background attempt that fails is retried with
 * the schedule's backoff when the failure is transient (no network, instance asleep), and
 * filed as done when it is not (a refusal would answer the same on retry). Which types went
 * and which did not is visible in the app, not in the shade.
 */
class SyncWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {

    companion object {
        /**
         * The name this worker's periodic work is enqueued under, read by [SyncSchedule] rather
         * than typed out beside it. A rename that missed one of the two would leave the old
         * schedule running and add a second one, and nothing would fail loudly.
         */
        const val PERIODIC_WORK_NAME = "haelan-background-sync"
    }

    override suspend fun doWork(): Result {
        val context = applicationContext
        // Signed out is not a failure and has nothing to retry: the next sign-in enqueues again.
        val session = SessionStore.loadSession(SessionStore.prefs(context)) ?: return Result.success()
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            return Result.retry()
        }
        val client = HealthConnectClient.getOrCreate(context)
        val engineSession = SyncEngine.Session(session.server, session.personId, session.cookie)
        var transient = false
        var expired = false
        val runEnd = Instant.now()
        val prefs = SessionStore.prefs(context)
        // Same cursors the screen reads: a background run that cannot reach them retries later
        // rather than re-sending the full window, and 401 ends the session.
        val fetched = withContext(Dispatchers.IO) {
            SyncCursors.fetchOf(
                InstanceClient.get(engineSession.server, SyncCursors.pathFor(engineSession.personId), engineSession.cookie) {
                    SyncCursors.answerOf(it.body, runEnd.toEpochMilli())
                },
            )
        }
        val answer = when (fetched) {
            is SyncCursors.Fetch.Ready -> fetched.answer
            is SyncCursors.Fetch.Expired -> {
                SessionStore.clearSession(SessionStore.prefs(context))
                return Result.success()
            }
            is SyncCursors.Fetch.Unavailable -> {
                Log.w(SyncEngine.TAG, "cursors not read, retrying later: ${fetched.error.message}")
                return Result.retry()
            }
        }
        SyncEngine.syncAll(
            client = client,
            session = engineSession,
            packageName = context.packageName,
            prefs = prefs,
            end = runEnd,
            post = { path, payload ->
                withContext(Dispatchers.IO) {
                    InstanceClient.ingest(engineSession.server, path, payload, engineSession.cookie) { }
                }
            },
            cursorEnds = answer.ends,
            cutovers = answer.cutovers,
            knownTypes = answer.knownTypes,
            report = object : SyncEngine.Reporter {
                override fun typeStarted(key: String) = Unit
                override fun typeOk(key: String) {
                    // The same timestamp the screen reads, so a background run moves the rows
                    // even when nobody watched it go.
                    prefs.edit()
                        .putLong(SyncStatus.lastKey(key), runEnd.toEpochMilli())
                        .putBoolean(SyncStatus.emptyKey(key), false)
                        .apply()
                }
                override fun typeEmpty(key: String) {
                    prefs.edit()
                        .putLong(SyncStatus.lastKey(key), runEnd.toEpochMilli())
                        .putBoolean(SyncStatus.emptyKey(key), true)
                        .apply()
                }
                override fun typeFailed(key: String, error: Throwable) {
                    Log.w(SyncEngine.TAG, "${SyncTypes.forKey(key).dataTypeId} not sent: ${error.message}")
                    // A socket is weather; a refusal is an answer. Only weather is worth waking
                    // for again, because the answer would be the same on retry.
                    if (error is IOException) transient = true
                }
                override fun typeSkipped(key: String, why: SyncEngine.Skip) {
                    // Not transient: only a grant or an instance update changes this answer. And no
                    // timestamp, because nothing was read.
                    Log.i(SyncEngine.TAG, "${SyncTypes.forKey(key).dataTypeId} skipped: $why")
                }
                override fun sessionExpired() {
                    expired = true
                }
            },
        )
        if (expired) {
            // The cookie is dead and every later run would answer 401 the same way: forgetting
            // it stops the bleeding, and the next sign-in enqueues again. The screen does the
            // noisy half of this (back to login); here there is no screen.
            SessionStore.clearSession(SessionStore.prefs(context))
            return Result.success()
        }
        return if (transient) Result.retry() else Result.success()
    }
}
