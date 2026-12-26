package com.haelan.android.start

import android.util.Log
import androidx.annotation.StringRes
import com.haelan.android.InstanceClient
import com.haelan.android.InstanceError
import com.haelan.android.R
import com.haelan.android.SyncEngine
import com.haelan.android.SyncTypes
import com.haelan.android.sync.PermissionState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** What the server made of a username and a password. */
sealed interface SignInResult {
    data class Ok(val personId: String, val cookie: String) : SignInResult

    /** [clears] when the server looked at the password and refused it: only then is it to be typed again. */
    data class Failed(@param:StringRes val message: Int, val clears: Boolean = false) : SignInResult
}

/** Asks [server], an address in its one form, for a session. */
suspend fun signIn(server: String, username: String, password: String): SignInResult {
    val body = JSONObject().put("username", username).put("password", password).toString()
    // The person is in the answer's body and the session in a header, so both come out of one reply.
    val answer = withContext(Dispatchers.IO) {
        InstanceClient.post(server, "/api/auth/login", body) { reply ->
            val personId = JSONObject(reply.body).optString("personId").takeIf { it.isNotEmpty() }
            val cookie = reply.cookie(InstanceClient.SESSION_COOKIE)
            if (personId == null || cookie == null) null else SignInResult.Ok(personId, cookie)
        }
    }
    return when (answer) {
        is InstanceClient.Outcome.Ok -> answer.value ?: SignInResult.Failed(R.string.error_not_instance)
        is InstanceClient.Outcome.Failed -> refused(answer.error)
    }
}

/** The website's own words for each status (apps/web/src/auth/signInRequest.ts); without one, why there was no answer. */
internal fun refused(error: Throwable): SignInResult.Failed {
    val status = (error as? InstanceClient.InstanceHttpException)?.status
    return when {
        status == null -> SignInResult.Failed(InstanceError.forThrowable(error))
        // 423 is an account locked after too many tries. It gets no words of its own: they would say
        // that the username exists. The sentence they share names the wait.
        status == 401 || status == 423 -> SignInResult.Failed(R.string.start_failed, clears = true)
        // A proxy saying that the server behind it gave no answer.
        status == 404 || status > 500 -> SignInResult.Failed(R.string.start_unreachable)
        else -> SignInResult.Failed(R.string.start_broken)
    }
}

/** Whether the person chose the app as a source of their data; null when the server does not say. */
suspend fun usesPhone(server: String, cookie: String): Boolean? = withContext(Dispatchers.IO) {
    val answer = InstanceClient.get(server, "/api/auth/me", cookie) { usesPhoneIn(it.body) }
    (answer as? InstanceClient.Outcome.Ok)?.value
}

internal fun usesPhoneIn(json: String): Boolean? = try {
    JSONObject(json).let { if (it.has("usesPhone")) it.getBoolean("usesPhone") else null }
} catch (e: JSONException) {
    null
}

/**
 * What Health Connect allows, as [ask] reads it, or null when it is not there or throws: that must
 * not undo a sign-in, and connecting the phone meets it again.
 */
internal suspend fun allowedNow(log: (String) -> Unit = { Log.w("haelan-start", it) }, ask: suspend () -> Set<String>?): Set<String>? = try {
    ask()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    log("Health Connect did not say what it allows: $e")
    null
}

/** Where somebody is between opening the app for the first time and their dashboard. */
enum class StartStep { SIGN_IN, CONNECT, FIRST_SYNC, DASHBOARD }

/**
 * What follows a sign-in. Only somebody [newHere], whom this phone did not have before, connects it:
 * whoever signs in again has made that choice, and Phone sync says what is missing. [granted] is
 * what Health Connect allows now, or null without it.
 */
fun stepAfterSignIn(newHere: Boolean, usesPhone: Boolean?, granted: Set<String>?): StartStep = when {
    !newHere || usesPhone == false -> StartStep.DASHBOARD
    granted != null && granted.containsAll(PermissionState.ASKED) -> StartStep.FIRST_SYNC
    else -> StartStep.CONNECT
}

/** What follows Health Connect's answer: with nothing to read there is nothing to send either. */
fun stepAfterAsking(granted: Set<String>): StartStep =
    if (SyncTypes.KEYS.any { SyncEngine.readPermissionOf(it) in granted }) StartStep.FIRST_SYNC else StartStep.CONNECT
