package com.haelan.android

import android.content.Context
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.work.CoroutineWorker
import androidx.work.ListenableWorker.Result
import androidx.work.WorkerParameters
import com.haelan.android.sync.PermissionState
import kotlinx.coroutines.CancellationException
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

        /** One run. A Health Connect that is not there, or throws, is tried again later. */
        internal suspend fun sync(
            context: Context,
            healthConnect: () -> HealthConnectClient? = PermissionState(context)::client,
        ): Result {
            // Signed out is not a failure and has nothing to retry: the next sign-in enqueues again.
            val session = SessionStore.loadSession(SessionStore.prefs(context)) ?: return Result.success()
            val client = healthConnect() ?: return Result.retry()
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
                    SessionStore.endSession(prefs, engineSession.cookie)
                    return Result.success()
                }
                is SyncCursors.Fetch.Unavailable -> {
                    Log.w(SyncEngine.TAG, "cursors not read, retrying later: ${fetched.error.message}")
                    return Result.retry()
                }
            }
            try {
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
                            // Stored where the screen reads it, so a background run moves the rows
                            // even when nobody watched it go.
                            SyncStatus.finished(prefs, key, runEnd.toEpochMilli(), empty = false)
                        }
                        override fun typeEmpty(key: String) {
                            SyncStatus.finished(prefs, key, runEnd.toEpochMilli(), empty = true)
                        }
                        override fun typeFailed(key: String, error: Throwable) {
                            Log.w(SyncEngine.TAG, "${SyncTypes.forKey(key).dataTypeId} not sent: ${error.message}")
                            SyncStatus.failed(prefs, key)
                            // A socket is weather; a refusal is an answer. Only weather is worth waking
                            // for again, because the answer would be the same on retry.
                            if (error is IOException) transient = true
                        }
                        override fun typeSkipped(key: String, why: SyncEngine.Skip) {
                            // Not transient: only a grant or an instance update changes this answer. Stored,
                            // so the row can say why and a grant given later finds it.
                            Log.i(SyncEngine.TAG, "${SyncTypes.forKey(key).dataTypeId} skipped: $why")
                            SyncStatus.skipped(prefs, key, why, runEnd.toEpochMilli())
                        }
                        override fun sessionExpired() {
                            expired = true
                        }
                    },
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // One type's failure does not come here. This is Health Connect not saying what it allows.
                Log.w(SyncEngine.TAG, "sync stopped, retrying later: $e")
                return Result.retry()
            }
            if (expired) {
                // The cookie is dead and every later run would answer 401 the same way: forgetting
                // it stops the bleeding, and the next sign-in enqueues again. The screen does the
                // noisy half of this (back to login); here there is no screen.
                SessionStore.endSession(prefs, engineSession.cookie)
                return Result.success()
            }
            return if (transient) Result.retry() else Result.success()
        }
    }

    override suspend fun doWork(): Result = sync(applicationContext)
}
