package com.haelan.android.app

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.haelan.android.InstanceClient
import com.haelan.android.SessionStore
import com.haelan.android.glance.PersonZone
import com.haelan.android.more.SourceState
import com.haelan.android.sync.SyncController
import com.haelan.android.sync.SyncUi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/** Who is signed in, as `/api/auth/me` says it. */
data class Person(val name: String, val quickLog: Boolean) {
    companion object {
        /** Null when [json] is not that answer. */
        fun parse(json: String): Person? = try {
            val body = JSONObject(json)
            val name = if (body.isNull("displayName")) "" else body.getString("displayName")
            Person(name.ifBlank { body.getString("username") }, body.optBoolean("quickLogEnabled"))
        } catch (e: JSONException) {
            null
        }
    }
}

/**
 * What the frame itself shows and no page owns: who is signed in, how the sources are doing, and the
 * phone's own sync, which it only watches. Kept across a rotation, as the dashboard's model is.
 *
 * A read that fails leaves the last answer standing. A session the server refuses is the
 * dashboard's to act on, whose read goes out at the same moments.
 */
class FrameModel(app: Application, private val session: SessionStore.Session) : AndroidViewModel(app) {

    companion object {
        /** Builds the model for [session]; a rotation gets the existing one back instead. */
        fun factory(app: Application, session: SessionStore.Session): ViewModelProvider.Factory =
            viewModelFactory { initializer { FrameModel(app, session) } }
    }

    private var cookie = session.cookie

    private val controller = SyncController(app, session)

    val sync: StateFlow<SyncUi> = controller.state

    // Until the server has said, the name typed at sign-in, and no quick logging.
    private val mutablePerson = MutableStateFlow(Person(session.username, quickLog = false))
    val person: StateFlow<Person> = mutablePerson.asStateFlow()

    private val mutableSources = MutableStateFlow<SourceState?>(null)

    /** Null until the server has said. */
    val sources: StateFlow<SourceState?> = mutableSources.asStateFlow()

    private var reading: Job? = null

    init {
        // A run that ends may have cured a problem the server knew of, or met one.
        viewModelScope.launch {
            sync.map { it.run.running }.distinctUntilChanged().drop(1).filter { !it }.collect { read() }
        }
    }

    /** The app came to the front. */
    fun resumed() {
        controller.resumed()
        read()
    }

    /** The same person signed in again, with a new session. */
    fun useCookie(newCookie: String) {
        if (newCookie == cookie) return
        cookie = newCookie
        read()
    }

    private fun read() {
        val cookieNow = cookie
        reading?.cancel()
        reading = viewModelScope.launch {
            launch { get(PersonZone.ME_PATH, cookieNow)?.let(Person::parse)?.let { mutablePerson.value = it } }
            launch { get("/api/status", cookieNow)?.let(SourceState::parse)?.let { mutableSources.value = it } }
        }
    }

    private suspend fun get(path: String, cookie: String): String? = withContext(Dispatchers.IO) {
        (InstanceClient.get(session.server, path, cookie) { it.body } as? InstanceClient.Outcome.Ok)?.value
    }

    override fun onCleared() = controller.close()
}
