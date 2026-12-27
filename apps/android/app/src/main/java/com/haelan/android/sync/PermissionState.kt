package com.haelan.android.sync

import android.content.Context
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import com.haelan.android.SyncEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * What this app asks Health Connect for, and what it holds. One that throws, because it is being
 * updated or was just removed, counts as one that is not there: no reason for the app to stop.
 */
class PermissionState(private val context: Context) {

    /** Health Connect, or null on a phone without a usable one. */
    fun client(): HealthConnectClient? =
        try {
            if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) null
            else HealthConnectClient.getOrCreate(context)
        } catch (e: RuntimeException) {
            Log.w(SyncEngine.TAG, "Health Connect could not be reached: $e")
            null
        }

    /** What is granted now, or null without Health Connect. */
    suspend fun granted(): Set<String>? = allowedNow {
        client()?.let { withContext(Dispatchers.IO) { it.permissionController.getGrantedPermissions() } }
    }

    companion object {
        /**
         * One set for the whole app (SyncEngine.readPermissions): the screen that asks and the
         * worker that relies on the answer read the same strings.
         */
        val ASKED: Set<String> = SyncEngine.readPermissions()
    }
}

/** What Health Connect allows, as [ask] reads it, or null when it is not there or throws. */
internal suspend fun allowedNow(log: (String) -> Unit = { Log.w(SyncEngine.TAG, it) }, ask: suspend () -> Set<String>?): Set<String>? = try {
    ask()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    log("Health Connect did not say what it allows: $e")
    null
}

/** Opens a screen of Health Connect with [open]. It can be gone by now, or updating: then [otherwise]. */
internal fun openHealthConnect(log: (String) -> Unit = { Log.w(SyncEngine.TAG, it) }, otherwise: () -> Unit, open: () -> Unit) = try {
    open()
} catch (e: RuntimeException) {
    log("Health Connect opens nothing: $e")
    otherwise()
}
