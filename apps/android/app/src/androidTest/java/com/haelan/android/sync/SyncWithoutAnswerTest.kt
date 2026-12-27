package com.haelan.android.sync

import android.content.ContextWrapper
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.health.connect.client.HealthConnectClient
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.work.ListenableWorker
import com.haelan.android.FakeInstance
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.R
import com.haelan.android.RouteLedger
import com.haelan.android.SessionStore
import com.haelan.android.SyncEngine
import com.haelan.android.SyncWorker
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.PageContext
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageStore
import com.haelan.android.start.BrokenHealthConnect
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.lang.reflect.Proxy
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList

/** The sync on a phone whose Health Connect throws: the app goes on, and says what is wrong. */
@RunWith(AndroidJUnit4::class)
class SyncWithoutAnswerTest : ReadTexts() {

    private val context = instrumentation.targetContext
    private val prefs = SessionStore.prefs(context)
    private val folder = File(context.cacheDir, "sync-without-answer-pages")
    private var loader: PageLoader? = null
    private val said = CopyOnWriteArrayList<Int>()

    private val instance = FakeInstance { path ->
        if ("cursors" in path) FakeInstance.Answer("200 OK", """{"items":[]}""") else FakeInstance.Answer("503 Service Unavailable")
    }

    private val screen = object : SyncScreen {
        override val inFront = true
        override fun say(text: Int, long: Boolean) {
            said += text
        }
        override fun failed(error: Throwable) = Unit
        override fun sessionOver() = Unit
        override fun runEndedOk() = Unit
        override fun askForRoute(id: String) = Unit
    }

    @Before
    fun signedIn() {
        prefs.edit().clear().commit()
        SessionStore.saveSession(prefs, instance.address, "robin", "p2", "cookie-2")
    }

    @After
    fun clean() {
        loader?.close()
        instance.close()
        folder.deleteRecursively()
        prefs.edit().clear().commit()
    }

    private fun session() = checkNotNull(SessionStore.loadSession(prefs))

    private fun engineSession() = session().let { SyncEngine.Session(it.server, it.personId, it.cookie) }

    /** The real page of the app, which finds its own way to Health Connect. */
    private fun page(route: AppRoute, language: String = "en", broken: Boolean = true, content: @Composable (PageContext) -> Unit): BrokenHealthConnect? {
        val owner = Owner(instance.address, "p2")
        val refused = GlanceClient.Transport { _, _, _, _ -> InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(503, "")) }
        val reads = PageLoader(
            PageClient(owner, "cookie-2", refused), PageStore(folder, KeystoreWrap, System::currentTimeMillis), owner, System::currentTimeMillis,
        )
        loader = reads
        val page = PageContext(
            loader = reads, nav = {}, back = {}, today = "2026-09-06", zone = ZoneId.of("Europe/Amsterdam"), locale = Locale.ENGLISH,
            logAllowed = false, log = {}, website = {}, signedOut = {},
        )
        var made: BrokenHealthConnect? = null
        show(language) {
            val drawn = LocalContext.current.resources
            val phone = remember {
                val here = object : ContextWrapper(checkNotNull(activity)) {
                    override fun getResources() = drawn
                }
                if (broken) BrokenHealthConnect(here).also { made = it } else here
            }
            CompositionLocalProvider(LocalContext provides phone) {
                AppFrame(AppNav.start().press(AppTab.MORE).open(route), emptyMap(), null, {}) { content(page) }
            }
        }
        return if (broken) await("Health Connect to be asked") { made?.takeIf { it.asked > 0 } } else null
    }

    private fun press(name: String) {
        val button = await(name) { nodes().firstOrNull { node -> node.isClickable && node.within().any { name == "${it.text}" } } }
        assertTrue(button.performAction(AccessibilityNodeInfo.ACTION_CLICK))
    }

    @Test
    fun phoneSyncOpensAndSaysWhatIsWrong() {
        val phone = checkNotNull(page(AppRoute.PhoneSync) { PhoneSyncPage(it) })
        await("what is wrong") { find(NOT_RESPONDING) }
        assertNull("nothing to install", find("Install"))
        picture("phone-sync-health-connect-throws-en")
        val before = phone.asked
        press("Sync now")
        await("Health Connect to be asked again") { phone.takeIf { it.asked > before } }
        assertNotNull("still there", await("the page") { find(NOT_RESPONDING) })
    }

    @Test
    fun phoneSyncSaysSoInDutch() {
        page(AppRoute.PhoneSync, language = "nl") { PhoneSyncPage(it) }
        await("what is wrong") { find("Health Connect reageert niet. Probeer het zo opnieuw.") }
        assertNull("nothing to install", find("Installeren"))
        picture("phone-sync-health-connect-throws-nl")
    }

    /** The emulator has no Health Connect, which is another thing than one that throws. */
    @Test
    fun withoutHealthConnectPhoneSyncOffersToInstallIt() {
        page(AppRoute.PhoneSync, broken = false) { PhoneSyncPage(it) }
        await("what is wrong") { find("Health Connect is missing or too old") }
        assertNotNull(find("Install"))
        assertNull(find(NOT_RESPONDING))
        picture("phone-sync-health-connect-missing-en")
    }

    @Test
    fun whatToSyncOpens() {
        page(AppRoute.WhatToSync) { WhatToSyncPage(it) }
        assertNotNull(await("the kinds") { find("Steps") })
    }

    @Test
    fun syncNowSaysSoAndThePermissionsAreUnknown() = onMain {
        val phone = BrokenHealthConnect(context)
        val controller = SyncController(phone, session(), screen)
        try {
            runBlocking {
                assertNull(controller.checkPermissions())
                assertEquals(NoAnswer.SILENT, controller.state.value.noAnswer)
                controller.syncNow()
            }
            assertEquals(listOf(R.string.perm_no_answer), said)
            assertFalse(controller.state.value.run.running)
            assertTrue("Health Connect was asked", phone.asked >= 2)
        } finally {
            controller.close()
        }
    }

    @Test
    fun aRouteThatWaitsSaysSoAndCanBeTriedAgain() {
        val owner = RouteLedger.ownerOf(engineSession())
        RouteLedger.record(prefs, owner, mapOf("w1" to RouteLedger.Seen.WITHHELD))
        val ended = CopyOnWriteArrayList<Unit>()
        lateinit var routes: RouteRelease
        onMain { routes = RouteRelease(BrokenHealthConnect(context), engineSession(), screen) { ended += Unit } }
        try {
            for (time in 1..2) {
                onMain { routes.release() }
                await("the end of walk $time") { ended.takeIf { it.size == time } }
            }
            assertEquals(listOf(R.string.perm_no_answer, R.string.perm_no_answer), said)
            assertEquals("the route still waits", setOf("w1"), RouteLedger.load(prefs, owner).withheld)
        } finally {
            onMain { routes.close() }
        }
    }

    @Test
    fun theSyncInTheBackgroundTriesAgainLater() = runBlocking {
        val phone = BrokenHealthConnect(context)
        assertEquals(ListenableWorker.Result.retry(), SyncWorker.sync(phone))
        assertTrue("Health Connect was asked", phone.asked > 0)
    }

    /** It was there, and throws once it is asked what it allows. */
    @Test
    fun theSyncInTheBackgroundTriesAgainLaterWhenOnlyTheQuestionThrows() = runBlocking {
        var asked = 0
        val client = Proxy.newProxyInstance(HealthConnectClient::class.java.classLoader, arrayOf(HealthConnectClient::class.java)) { _, _, _ ->
            asked++
            throw SecurityException("the provider is updating")
        } as HealthConnectClient
        assertEquals(ListenableWorker.Result.retry(), SyncWorker.sync(context) { client })
        assertEquals("the server answered, so Health Connect was asked", 1, asked)
    }

    private companion object {
        const val NOT_RESPONDING = "Health Connect is not responding. Try again in a moment."
    }
}
