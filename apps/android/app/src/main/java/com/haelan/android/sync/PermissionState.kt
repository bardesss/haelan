package com.haelan.android.sync

import android.content.Context
import android.util.Log
import androidx.annotation.StringRes
import androidx.health.connect.client.HealthConnectClient
import com.haelan.android.R
import com.haelan.android.SyncEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Why Health Connect gives nothing, and the sentence for it. */
enum class NoAnswer(@StringRes val text: Int) {
    /** There is none on this phone, or it is too old. */
    MISSING(R.string.perm_unavailable),

    /** It is there and throws, as one that is being updated does. */
    SILENT(R.string.perm_no_answer),
}

/** What came of asking Health Connect something. */
sealed interface Answer<out T> {
    data class Got<T>(val value: T) : Answer<T>

    data class None(val why: NoAnswer) : Answer<Nothing>

    val orNull: T?
        get() = when (this) {
            is Got -> value
            is None -> null
        }
}

/**
 * What this app asks Health Connect for, and what it holds. One that throws, because it is being
 * updated or was just removed, gives no answer: no reason for the app to stop.
 */
class PermissionState(private val context: Context) {

    /** Health Connect, or why it cannot be used. */
    fun find(): Answer<HealthConnectClient> =
        try {
            if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) Answer.None(NoAnswer.MISSING)
            else Answer.Got(HealthConnectClient.getOrCreate(context))
        } catch (e: RuntimeException) {
            Log.w(SyncEngine.TAG, "Health Connect could not be reached: $e")
            Answer.None(NoAnswer.SILENT)
        }

    /** Health Connect, or null when it cannot be used. */
    fun client(): HealthConnectClient? = find().orNull

    /** Why one of its screens did not open: it can be gone since it was found. */
    fun whyNotOpened(): NoAnswer = (find() as? Answer.None)?.why ?: NoAnswer.SILENT

    /** What is granted now. */
    suspend fun granted(): Answer<Set<String>> = allowedNow {
        when (val found = find()) {
            is Answer.None -> found
            is Answer.Got -> Answer.Got(withContext(Dispatchers.IO) { found.value.permissionController.getGrantedPermissions() })
        }
    }

    companion object {
        /**
         * One set for the whole app (SyncEngine.readPermissions): the screen that asks and the
         * worker that relies on the answer read the same strings.
         */
        val ASKED: Set<String> = SyncEngine.readPermissions()
    }
}

/** What Health Connect allows, as [ask] reads it. One that throws gives no answer. */
internal suspend fun allowedNow(
    log: (String) -> Unit = { Log.w(SyncEngine.TAG, it) },
    ask: suspend () -> Answer<Set<String>>,
): Answer<Set<String>> = try {
    ask()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    log("Health Connect did not say what it allows: $e")
    Answer.None(NoAnswer.SILENT)
}

/** Opens a screen of Health Connect with [open]. It can be gone by now, or updating: then [otherwise]. */
internal fun openHealthConnect(log: (String) -> Unit = { Log.w(SyncEngine.TAG, it) }, otherwise: () -> Unit, open: () -> Unit) = try {
    open()
} catch (e: RuntimeException) {
    log("Health Connect opens nothing: $e")
    otherwise()
}
