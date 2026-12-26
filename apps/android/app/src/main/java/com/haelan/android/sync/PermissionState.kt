package com.haelan.android.sync

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import com.haelan.android.SyncEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** What this app asks Health Connect for, and what it holds. */
class PermissionState(private val context: Context) {

    /** Health Connect, or null on a phone without a usable one. */
    fun client(): HealthConnectClient? =
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) null
        else HealthConnectClient.getOrCreate(context)

    /** What is granted now, or null without Health Connect. */
    suspend fun granted(): Set<String>? {
        val client = client() ?: return null
        return withContext(Dispatchers.IO) { client.permissionController.getGrantedPermissions() }
    }

    companion object {
        /**
         * One set for the whole app (SyncEngine.readPermissions): the screen that asks and the
         * worker that relies on the answer read the same strings.
         */
        val ASKED: Set<String> = SyncEngine.readPermissions()
    }
}
