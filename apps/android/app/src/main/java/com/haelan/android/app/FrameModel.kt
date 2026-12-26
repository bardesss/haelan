package com.haelan.android.app

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.haelan.android.InstanceClient
import com.haelan.android.SessionStore
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.GlanceRegistry
import com.haelan.android.glance.PersonZone
import com.haelan.android.more.MorePage
import com.haelan.android.more.SourceState
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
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

/** The numbers on More's tiles. */
private val MORE = PageKey("more")

/**
 * What the frame itself shows and no page owns: who is signed in, how the sources are doing, the
 * numbers on More, and the phone's own sync, which it only watches. It has the loader the native
 * pages read through. Kept across a rotation, as the dashboard's model is.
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

    private val mutableLoader = MutableStateFlow(newLoader())

    /** One for each session, since a loader keeps the cookie it was made with. */
    val loader: StateFlow<PageLoader> = mutableLoader.asStateFlow()

    private val mutableMore = MutableStateFlow<PageState<MorePage>?>(null)

    /** Without a value until there is one, and with a server from before this page. */
    val more: StateFlow<PageState<MorePage>?> = mutableMore.asStateFlow()

    private val mutableGlance = MutableStateFlow(WAITING)

    /**
     * Today's dashboard, open for as long as the app is: it tells the loader, and with it every
     * page, which day today is.
     */
    val glance: StateFlow<PageState<Glance>> = mutableGlance.asStateFlow()

    private var showing: Job? = null

    init {
        // Before anybody has opened More, so its numbers are there when they do, without a connection too.
        show()
        // A run that ends brought new readings, and may have cured a problem the server knew of, or met one.
        viewModelScope.launch {
            sync.map { it.run.running }.distinctUntilChanged().drop(1).filter { !it }.collect { refresh() }
        }
    }

    /** The app came to the front. */
    fun resumed() {
        controller.resumed()
        // Opening it has asked for More's numbers already.
        if (seen) refresh() else read()
        seen = true
    }

    private var seen = false

    /** Asks for all of it again: More is opened, or come back to from a page that may have changed something. */
    fun refresh() {
        read()
        viewModelScope.launch { mutableLoader.value.refresh(PageKey.GLANCE) }
        viewModelScope.launch { mutableLoader.value.refresh(MORE) }
    }

    private fun show() {
        val glance = mutableLoader.value.open(PageKey.GLANCE, GlanceParser::parse)
        val more = mutableLoader.value.open(MORE, MorePage::parse)
        showing = viewModelScope.launch {
            launch { glance.collect { mutableGlance.value = it.orStill(mutableGlance.value) } }
            launch { more.collect { mutableMore.value = it } }
        }
    }

    private fun newLoader() = PageLoader.of(getApplication(), Owner(session.server, session.personId), cookie)

    /** The same person signed in again, with a new session. */
    fun useCookie(newCookie: String) {
        if (newCookie == cookie) return
        cookie = newCookie
        val ended = mutableLoader.value
        showing?.cancel()
        mutableLoader.value = newLoader()
        show()
        GlanceRegistry.app.close(ended)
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

    override fun onCleared() {
        controller.close()
        GlanceRegistry.app.close(mutableLoader.value)
    }
}

/** Before the store has answered. */
private val WAITING = PageState<Glance>(null, null, reachable = true, loading = true, problem = null)

/**
 * This state, or [shown] for as long as this one has nothing to draw and is still being read: a new
 * session starts on a loader of its own, and the page on screen should not go away for that.
 */
internal fun <T> PageState<T>.orStill(shown: PageState<T>): PageState<T> =
    if (value == null && loading && shown.value != null) shown.copy(loading = true, problem = null) else this
