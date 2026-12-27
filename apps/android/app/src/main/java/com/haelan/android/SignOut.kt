package com.haelan.android

import android.content.Context
import android.content.Intent
import android.util.Log
import com.haelan.android.glance.GlanceRegistry
import com.haelan.android.glance.GlanceStore
import com.haelan.android.glance.forgetGlances
import com.haelan.android.pages.PageStore
import com.haelan.android.workout.StreetMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.coroutines.CoroutineContext

/**
 * **The sign-out, in the order that makes it final whatever interrupts it.** Everything on the
 * phone goes first: every open glance and page is closed and the stored ones deleted
 * ([SignOut.forgetPages], on [io], since the delete is disk), then the session, then the in-app page's web data. Only then
 * is the instance told ([sendLogout], which hands the POST to [SignOut.background] and returns at
 * once), and the person goes to sign-in ([goLogin]).
 *
 * The POST used to come first and the rest after it, all on the screen's scope. Back pressed
 * during a slow POST cancelled that scope once the IO block had closed every loader and
 * deleted the store, so the session was never cleared and the page underneath sat on a closed
 * loader with nothing left to end its spinner. Now nothing waits on the instance, and the whole
 * of it runs under [NonCancellable]: a screen that goes mid-way still ends signed out.
 *
 * Forgetting the glances may throw (the store's delete goes through the keystore, which can fail
 * on its own); that is logged ([log]) and the rest still runs, since a stored glance left behind
 * is keyed by server and person and never shown to anyone else, while a session left behind would
 * leave the person signed in after pressing Sign out.
 */
internal suspend fun signOutInOrder(
    io: CoroutineContext,
    forgetGlances: () -> Unit,
    clearSession: () -> Unit,
    clearWebData: () -> Unit,
    sendLogout: () -> Unit,
    goLogin: () -> Unit,
    log: (String) -> Unit = { Log.w("haelan-signout", it) },
) = withContext(NonCancellable) {
    try {
        withContext(io) { forgetGlances() }
    } catch (e: Exception) {
        log("the glance could not be forgotten at sign-out: $e")
    }
    clearSession()
    clearWebData()
    sendLogout()
    goLogin()
}

/** The parts of a sign-out that need no screen. */
internal object SignOut {
    /**
     * The logout POST's scope: the application's lifetime, never cancelled, so the instance hears of
     * the sign-out even when the screen that asked for it is gone. Best effort by construction: the
     * client returns a failure rather than throwing it, and the session is already gone either way.
     */
    val background = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /**
     * Closes every open page and deletes every stored one, the glance included, and the map tiles
     * under the routes, which say where somebody was. Off the main thread.
     */
    fun forgetPages(context: Context) = try {
        forgetGlances(
            GlanceRegistry.app,
            clearPages = { PageStore.of(context).clear() },
            deleteStore = { GlanceStore.encrypted(context).delete() },
        )
    } finally {
        StreetMap.forget(context)
    }
}

/**
 * Signs [session] out in [signOutInOrder]'s order, for whichever screen has the button. Started
 * undispatched in the screen's [scope], so a back press landing before the main thread gets round to
 * it cannot cancel it before it has begun; past that, NonCancellable holds.
 */
internal fun signOut(context: Context, scope: CoroutineScope, session: SessionStore.Session, goLogin: () -> Unit) {
    val app = context.applicationContext
    scope.launch(start = CoroutineStart.UNDISPATCHED) {
        signOutInOrder(
            io = Dispatchers.IO,
            // The stored pages are health data on the device; they leave with the session. Every open
            // one is closed first, so a read still in flight cannot write its page back after the
            // delete.
            forgetGlances = { SignOut.forgetPages(app) },
            clearSession = { SessionStore.clearSession(SessionStore.prefs(app)) },
            // The website pages inside the app keep the session as a cookie of their own, their
            // storage beside it and the view's cache; all of it leaves with the session. On the main
            // thread, where the web view's pieces want to be called.
            clearWebData = { WebData.clear(app) },
            // An instance that is unreachable must not be able to keep somebody signed in, nor hold
            // the screen: the POST goes on its own, and sign-in opens meanwhile.
            sendLogout = {
                SignOut.background.launch { InstanceClient.post(session.server, "/api/auth/logout", "{}", session.cookie) { } }
            },
            goLogin = goLogin,
        )
    }
}

/**
 * To sign-in, taking every open screen with it: back from there must not land on a page of a session
 * that is gone. Through the application's context, so a sign-out that finishes after its screen was
 * destroyed still lands there.
 */
internal fun openLogin(context: Context, expired: Boolean) {
    val app = context.applicationContext
    app.startActivity(Intent(app, SignInActivity::class.java).apply {
        putExtra(SignInActivity.EXTRA_EXPIRED, expired)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    })
}
