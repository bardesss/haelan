package com.haelan.android.start

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.haelan.android.InstanceAddress
import com.haelan.android.R
import com.haelan.android.SessionStore
import com.haelan.android.SignOut
import com.haelan.android.SyncSchedule
import com.haelan.android.WebData
import com.haelan.android.sync.PermissionState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Sign-in and what follows it, kept across a rotation. The password is in [password] and nowhere
 * else: not in what Android saves of the screen, and not in anything that is printed.
 */
class StartModel(app: Application) : AndroidViewModel(app) {

    var step by mutableStateOf(StartStep.SIGN_IN)

    var server by mutableStateOf("")
    var username by mutableStateOf("")
    var password by mutableStateOf("")

    var working by mutableStateOf(false)
        private set

    /** Why the last attempt failed, or null. */
    var error by mutableStateOf<Int?>(null)
        private set

    /** Counts the passwords the server refused: each sends the person back to that field. */
    var refusals by mutableIntStateOf(0)
        private set

    /** Somebody pressed Sign in, which is when a notice about the last session has done its work. */
    var tried by mutableStateOf(false)
        private set

    /** Health Connect gave nothing, or is not there. */
    var connectProblem by mutableStateOf<Int?>(null)

    /** The first sync was started from here. */
    var syncStarted by mutableStateOf(false)

    /** Why the first sync could not go on. */
    var syncProblem by mutableStateOf<String?>(null)

    private suspend fun signedIn(server: String, username: String, result: SignInResult.Ok) {
        val app = getApplication<Application>()
        val stored = SessionStore.prefs(app)
        val newHere = WebData.changesHands(SessionStore.loadWebOwner(stored), server, result.personId)
        if (newHere) {
            // The stored pages, and what the website's pages left, were somebody else's. They go
            // before the session is saved, so nothing of it is ever drawn for this person.
            withContext(Dispatchers.IO) { SignOut.forgetPages(app) }
            WebData.clear(app)
        }
        SessionStore.saveWebOwner(stored, WebData.owner(server, result.personId))
        SessionStore.saveSession(stored, server, username, result.personId, result.cookie)
        password = ""
        // Here, where every sign-in passes: the screens after this one may never be finished.
        SyncSchedule.enqueue(app)
        val phone = if (newHere) usesPhone(server, result.cookie) else null
        step = stepAfterSignIn(newHere, phone, PermissionState(app).granted())
    }

    /** Signs in with what is typed, unless that is going on already. */
    fun submit() {
        if (working) return
        tried = true
        // Repaired here and only here, before it is saved: every later request is built from this form.
        val address = InstanceAddress.normalize(server)
        val name = username.trim()
        error = when {
            address == null -> R.string.start_server_invalid
            name.isEmpty() || password.isEmpty() -> R.string.start_fill_in
            else -> null
        }
        if (address == null || error != null) return
        working = true
        viewModelScope.launch {
            // The screen may go meanwhile, and this with it: then nobody is signed in and nothing cleared.
            when (val result = signIn(address, name, password)) {
                is SignInResult.Ok -> signedIn(address, name, result)
                is SignInResult.Failed -> {
                    error = result.message
                    if (result.clears) {
                        password = ""
                        refusals++
                    }
                }
            }
            working = false
        }
    }
}
