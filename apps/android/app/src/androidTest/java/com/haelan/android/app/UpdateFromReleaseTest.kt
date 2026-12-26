package com.haelan.android.app

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.FakeInstance
import com.haelan.android.KeystoreWrap
import com.haelan.android.SealedPreferences
import com.haelan.android.SessionStore
import com.haelan.android.SignInActivity
import com.haelan.android.glance.SealedFileStorage
import com.haelan.android.glance.ui.DrawnScreen
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.KeyStore

/**
 * The update from app 0.16.0, the last one with a screen for every page: somebody who was signed in
 * opens the new app on their dashboard, with everything they had chosen and sent.
 *
 * Every name here is written out as that version wrote it, and not taken from the code, which would
 * follow a rename the phone's own files do not know of. The sealing itself is the app's own: its key
 * never leaves a phone, so no file of that version can be kept here.
 */
@RunWith(AndroidJUnit4::class)
class UpdateFromReleaseTest : DrawnScreen() {

    private val context: Context = instrumentation.targetContext
    private val glanceFile = File(context.noBackupFilesDir, "glance.sealed")

    /** Nothing listens there unless a test does, so the app is as it is without a connection. */
    private val server = "http://127.0.0.1:$PORT"

    private val kept: Map<String, Any> = mapOf(
        "server_url" to server,
        "username" to "sam",
        "person_id" to "p1",
        "cookie" to "cookie-1",
        "person_timezone" to "Europe/Amsterdam",
        "person_timezone_for" to "p1@$server",
        "web_owner" to "p1@$server",
        "sync_steps" to false,
        "sync_weight" to false,
        "last_sync_sleep" to 1_787_000_000_000L,
        "last_sync_empty_sleep" to false,
        "last_sync_hrv" to 1_787_000_000_000L,
        "last_sync_empty_hrv" to true,
        "skipped_why_glucose" to "NO_PERMISSION",
        "skipped_at_glucose" to 1_787_000_000_000L,
        "route_ledger_owner" to "$server|p1",
        "route_ledger_withheld" to setOf("w1", "w2"),
        "route_ledger_sent" to setOf("w3"),
    )

    private var app: Activity? = null

    @Before
    @After
    fun clean() {
        app?.let { instrumentation.runOnMainSync(it::finish) }
        app = null
        instrumentation.waitForIdleSync()
        listOf("haelan_sealed", "haelan").forEach(context::deleteSharedPreferences)
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(KeystoreWrap.ALIAS)
        glanceFile.delete()
        // The process has its store open already, and a phone that has just updated does not.
        SessionStore::class.java.getDeclaredField("cached").apply { isAccessible = true }.set(null, null)
    }

    private fun oldPhone() {
        SealedPreferences.create(context.getSharedPreferences("haelan_sealed", Context.MODE_PRIVATE), KeystoreWrap, kept)
        val glance = instrumentation.context.assets.open("glance/today.json").bufferedReader().use { it.readText() }
        val record = JSONObject().put("server", server).put("personId", "p1").put("etag", "\"e1\"")
            .put("fetchedAtMs", 1_787_000_000_000L).put("json", glance)
        SealedFileStorage(glanceFile, KeystoreWrap).write(record.toString().toByteArray())
    }

    /** The app as its icon opens it. */
    private fun open() {
        val opened = instrumentation.addMonitor(AppActivity::class.java.name, null, false)
        // By the name the icon already on the home screen has, which an update does not change.
        val icon = ComponentName(context.packageName, "com.haelan.android.LoginActivity")
        assertTrue("the home screen may not open it", context.packageManager.getActivityInfo(icon, 0).exported)
        context.startActivity(
            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setComponent(icon).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        app = checkNotNull(opened.waitForActivityWithTimeout(20_000)) { "the icon does not open the app" }
    }

    private fun said(text: String): AccessibilityNodeInfo? =
        // A figure keeps its parts together on a line, which reads the same as a space.
        nodes().firstOrNull { text in "${it.text} ${it.contentDescription}".replace('\u00a0', ' ') }

    @Test
    fun somebodySignedInKeepsEverything() {
        phoneSettings("en", 1f)
        oldPhone()
        // Sign-in, connecting the phone and the first sync are all in this one.
        val start = instrumentation.addMonitor(SignInActivity::class.java.name, null, false)
        open()
        // The night of the stored dashboard, with no server to have asked for it.
        await("the stored dashboard") { said("7h 00m") }
        picture("update-dashboard")
        assertEquals("the screens of a first time", 0, start.hits)

        val now = SessionStore.prefs(context).all
        assertEquals(kept, kept.keys.associateWith { now[it] })
        assertEquals(SessionStore.Session(server, "p1", "cookie-1", "sam"), SessionStore.loadSession(SessionStore.prefs(context)))
    }

    @Test
    fun aWebsitePageThatCannotBeReachedSaysSoInTheAppsOwnWords() {
        phoneSettings("en", 1f)
        oldPhone()
        open()
        await("the stored dashboard") { said("7h 00m") }
        press("More")
        // One of the pages that stay the website's.
        press("Settings")
        await("the app's own message") { find("This instance did not answer.") }
        picture("web-page-offline")
        // It has a page for every address, and no answers for the app itself.
        FakeInstance(PORT) { path ->
            if ("/api/" in path) FakeInstance.Answer("503 Service Unavailable")
            else FakeInstance.Answer("200 OK", "<p>A page</p>", type = "text/html")
        }.use {
            press("Try again")
            await("the page in place of the message") { said("A page") }
        }

        press("Dashboard")
        await("the dashboard as it was") { said("7h 00m") }
    }

    @Test
    fun theOldSyncScreensNameOpensPhoneSyncWithTheChoicesThatWereMade() {
        phoneSettings("en", 1f)
        oldPhone()
        val opened = instrumentation.addMonitor(AppActivity::class.java.name, null, false)
        val old = ComponentName(context.packageName, "com.haelan.android.MainActivity")
        context.startActivity(Intent().setComponent(old).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        app = checkNotNull(opened.waitForActivityWithTimeout(20_000)) { "the old name does not open the app" }

        await("Phone sync") { find("Phone sync") }
        assertNotNull("steps and weight are off", await("the count") { find("21 of 23") })
        assertNotNull(find("2 waiting"))
        press("What to sync")
        await("the kinds") { find("6 of 7") }
        press("Back")
        await("Phone sync again") { find("21 of 23") }
        press("Back")
        await("More") { find("Records") }
    }

    private fun press(name: String) {
        val button = await(name) {
            nodes().lastOrNull { it.isClickable && it.within().any { part -> name == "${part.text}" || name == "${part.contentDescription}" } }
        }
        assertTrue(button.performAction(AccessibilityNodeInfo.ACTION_CLICK))
    }

    private companion object {
        const val PORT = 27_235
    }
}
