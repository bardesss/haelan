package com.haelan.android.dashboard

import android.view.MotionEvent
import android.view.Window
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.pageFor
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageStore
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean

private typealias Answer = InstanceClient.Outcome<InstanceClient.Reply>

/** The dashboard on a real Android, with the answers the server really gives. */
@RunWith(AndroidJUnit4::class)
class DashboardTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "dashboard-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null

    private val opened = CopyOnWriteArrayList<AppRoute>()

    /** The days the log sheet was asked for, "today" for null. */
    private val logged = CopyOnWriteArrayList<String>()

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open(name).bufferedReader().use { it.readText() }

    private val today by lazy { fixture("glance/today.json") }
    private val past by lazy { fixture("glance/past-day.json") }
    private val bodyAge by lazy { fixture("dashboard/body-age.json") }

    private fun server(vararg pages: Pair<String, String>): (String) -> Answer = { path ->
        when (val body = pages.toMap()[path]) {
            null -> InstanceClient.Outcome.Failed(
                InstanceClient.InstanceHttpException(404, """{"error":{"code":"no_such_day","message":"none"},"nearest":"2026-08-18"}"""),
            )
            else -> InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))
        }
    }

    private val full by lazy { server("glance" to today, "body-age" to bodyAge, "glance?day=2026-08-18" to past) }
    private val offline: (String) -> Answer = { InstanceClient.Outcome.Failed(IOException("no route")) }

    /** The page as the frame draws it, with today's dashboard kept open as the frame keeps it. */
    private fun dashboard(answer: (String) -> Answer, language: String = "en", fontScale: Float = 1f, quickLog: Boolean = true) {
        loader?.close()
        opened.clear()
        logged.clear()
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ -> answer(path.removePrefix("/api/v1/p/p1/")) })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        val glance = reads.open(PageKey.GLANCE, GlanceParser::parse)
        show(language, fontScale) {
            val state by remember { glance }.collectAsState()
            val route = AppRoute.Tab(AppTab.DASHBOARD)
            AppFrame(AppNav.start(), emptyMap(), null, {}) {
                checkNotNull(pageFor(route)).content(
                    route,
                    PageContext(
                        loader = reads, nav = { opened += it }, back = {}, today = state.value?.today, zone = ZoneId.of("Europe/Amsterdam"),
                        locale = Locale.forLanguageTag(language), logAllowed = quickLog, log = { logged += it ?: "today" },
                        website = { Text("The website's page") }, signedOut = {}, glance = state,
                    ),
                )
            }
        }
    }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun named(text: String): AccessibilityNodeInfo? = nodes().firstOrNull { node ->
        (node.isClickable || node.isSelected) && node.within().any { it.text?.toString() == text || it.contentDescription?.toString() == text }
    }

    /** Scrolls down to [text]: what lies below the screen is not among the nodes. */
    private fun reach(text: String): AccessibilityNodeInfo {
        await("the day") { find("Recovery") ?: find("HRV") }
        while (find(text) == null && scrollOn()) Unit
        return await(text) { find(text) }
    }

    private fun press(text: String) = assertTrue(await(text) { named(text) }.performAction(AccessibilityAction.ACTION_CLICK.id))

    private fun swipe(toEarlier: Boolean) {
        val screen = instrumentation.targetContext.resources.displayMetrics
        val (left, right) = screen.widthPixels / 5 to screen.widthPixels * 4 / 5
        val y = screen.heightPixels / 2
        if (toEarlier) swipe(left to y, right to y, 200) else swipe(right to y, left to y, 200)
    }

    @Test
    fun everyPartOpensThePageWithMoreOfIt() {
        dashboard(full)
        for ((part, route) in listOf(
            "Recovery" to AppRoute.Tab(AppTab.RECOVERY),
            "Sleep" to AppRoute.Tab(AppTab.SLEEP),
            "Steps" to AppRoute.Tab(AppTab.ACTIVITY),
            "Heart rate" to AppRoute.Tab(AppTab.ACTIVITY),
            "Active" to AppRoute.Tab(AppTab.ACTIVITY),
            "Body age" to AppRoute.BodyAge,
            "Running" to AppRoute.Workout("run-1"),
        )) {
            // The tab in the bar has the same name for some; the part comes before it.
            reach(part)
            press(part)
            assertEquals(route, await("the page behind $part") { opened.firstOrNull() })
            opened.clear()
        }
    }

    @Test
    fun anotherDayComesFromTheStripAndTheTitleSaysWhich() {
        dashboard(full)
        await("today") { find("Today") }
        press("Tuesday, August 18")
        await("that day") { find("Tue, Aug 18") }
        await("its steps") { find("9,000") }
        assertNull("the server knows a body age for today only", find("Body age"))

        press("Sleep")
        assertEquals(AppRoute.Day(AppTab.SLEEP, Span.DAY, "2026-08-18"), await("that night") { opened.firstOrNull() })
        press("Log")
        assertEquals("2026-08-18", await("the log of that day") { logged.firstOrNull() })

        press("Thursday, August 20")
        await("today again") { find("Today") }
        logged.clear()
        press("Log")
        assertEquals("today", await("the log of today") { logged.firstOrNull() })
    }

    @Test
    fun aDayThatIsOverPressedInTheStripStaysThatDay() {
        store.save(owner, PageKey.GLANCE, PageStore.Kept(today, null, System.currentTimeMillis() - 26 * 3_600_000L))
        val tomorrow = JSONObject(today).put("today", "2026-08-21").toString()
        val finished = JSONObject(past).put("today", "2026-08-20").toString()
        val pages = server("glance" to tomorrow, "body-age" to bodyAge, "glance?day=2026-08-18" to past, "glance?day=2026-08-20" to finished)
        val heard = AtomicBoolean(false)
        val asked = CopyOnWriteArrayList<String>()
        dashboard({ path ->
            asked += path
            if (path == "glance" && !heard.get()) offline(path) else pages(path)
        })
        await("the day by its date") { find("Thu, Aug 20") }
        press("Tuesday, August 18")
        await("the day in between") { find("9,000") }
        press("Thursday, August 20")
        await("its steps, from the stored copy") { find("4,000") }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        heard.set(true)
        runBlocking { checkNotNull(loader).refresh(PageKey.GLANCE) }
        await("the day, now a past one") { asked.firstOrNull { it == "glance?day=2026-08-20" } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNotNull(find("Thu, Aug 20"))
        assertNull(find("Today"))
    }

    @Test
    fun aSwipePassesOverTheDaysWithoutAnything() {
        val nav = JSONObject(today).apply { getJSONObject("nav").put("previous", "2026-08-18") }.toString()
        dashboard(server("glance" to nav, "body-age" to bodyAge, "glance?day=2026-08-18" to past))
        await("the steps of today") { find("4,000") }
        swipe(toEarlier = true)
        await("the last day with something") { find("Tue, Aug 18") }
        await("its steps") { find("9,000") }
    }

    @Test
    fun aSwipeCountsWhenThePageIsBusyAsTheFingerLands() {
        dashboard(full)
        await("the steps of today") { find("4,000") }
        val window = checkNotNull(activity).window
        val page = window.callback
        onMain {
            window.callback = object : Window.Callback by page {
                override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                    if (event.actionMasked == MotionEvent.ACTION_DOWN) Thread.sleep(500)
                    return page.dispatchTouchEvent(event)
                }
            }
        }
        swipe(toEarlier = true)
        await("the last day with something") { find("Tue, Aug 18") }
    }

    @Test
    fun aSwipeForwardsPassesOverThemToo() {
        // The day between has nothing, and the server names the one it was swiped from as the nearest.
        val nav = JSONObject(past).apply { getJSONObject("nav").put("next", JSONObject.NULL) }.toString()
        dashboard(server("glance" to today, "body-age" to bodyAge, "glance?day=2026-08-18" to nav))
        press("Tuesday, August 18")
        await("its steps") { find("9,000") }
        swipe(toEarlier = false)
        await("today") { find("Today") }
        await("the steps of today") { find("4,000") }
    }

    @Test
    fun aSwipeBeforeTheFirstDayStaysThere() {
        val first = JSONObject(past).apply { getJSONObject("nav").put("previous", JSONObject.NULL) }.toString()
        val pages = server("glance" to today, "body-age" to bodyAge, "glance?day=2026-08-18" to first)
        val asked = CopyOnWriteArrayList<String>()
        dashboard({ path ->
            asked += path
            if (path != "glance?day=2026-08-17") pages(path)
            else InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(400, """{"error":{"code":"invalid_day","message":"Too early"}}"""))
        })
        press("Tuesday, August 18")
        await("its steps") { find("9,000") }
        swipe(toEarlier = true)
        await("the question about the day before") { asked.firstOrNull { it.endsWith("2026-08-17") } }
        // Long enough for the swipe to come to rest and the page to go wherever it would.
        Thread.sleep(2_000)
        assertTrue("still the first day", find("Tue, Aug 18") != null && find("9,000") != null)
    }

    @Test
    fun anEmptyDayMakesWayForTheNearest() {
        dashboard(full)
        await("the steps of today") { find("4,000") }
        press("Sunday, August 16")
        await("the nearest day") { find("Tue, Aug 18") }
    }

    @Test
    fun thePlusIsThereOnlyWithQuickLoggingOn() {
        dashboard(full, quickLog = false)
        await("the steps") { find("4,000") }
        assertNull(named("Log"))
        gone()
        dashboard(full)
        await("the +") { named("Log") }
    }

    @Test
    fun worthNotingOpensAllOfIt() {
        dashboard(full)
        press("+1")
        await("the sheet") { find("WORTH NOTING") }
        picture("dashboard-noting")
    }

    @Test
    fun withoutAnythingToNoteThereIsNoRow() {
        val plain = JSONObject(today).put("worthNoting", JSONArray()).toString()
        dashboard(server("glance" to plain, "body-age" to bodyAge))
        await("the steps") { find("4,000") }
        assertNull(find("+1"))
    }

    @Test
    fun aNewPersonIsShownTheWayToTheFirstSync() {
        dashboard(server("glance" to fixture("glance/empty.json"), "body-age" to """{"current":null}"""))
        await("nothing yet") { find("Nothing here yet") }
        picture("dashboard-empty")
        press("Sync now")
        assertEquals(AppRoute.PhoneSync, await("the sync") { opened.firstOrNull() })
    }

    @Test
    fun withoutAConnectionTheStoredDayStaysWithWhenItWas() {
        dashboard(full)
        reach("Body age")
        gone()
        dashboard(offline)
        await("the line") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("dashboard-offline")
        reach("4,000")
        reach("Body age")
    }

    @Test
    fun aFullDayFitsAboutOneScreen() {
        dashboard(full)
        reach("Body age")
        val whole = wholeHeight()
        assertTrue("$whole dp", whole <= 892 * 1.3f)
    }

    @Test
    fun theDashboardIsReadableAtEverySizeInBothLanguages() {
        val thin = server("glance" to fixture("dashboard/two-days.json"), "body-age" to fixture("dashboard/two-days-body-age.json"))
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) for ((day, answer) in listOf("full" to full, "thin" to thin)) {
                dashboard(answer, language, fontScale)
                // Of the card at the top: the steps are below the screen in large letters.
                val top = if (day == "full") "HRV" else if (language == "nl") "6u\u00a040m" else "6h\u00a040m"
                await(top) { find(top) }
                val name = "dashboard-$day-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                var part = 1
                do picture("$name-${part++}") while (scrollOn())
                gone()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }
}
