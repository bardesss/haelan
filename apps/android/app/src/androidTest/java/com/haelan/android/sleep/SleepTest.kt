package com.haelan.android.sleep

import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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
import com.haelan.android.app.webPathOf
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageStore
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

/** Sleep on a real Android, with the answers the server really gives (apps/server/test/android-sleep-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class SleepTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "sleep-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null

    /** What the page asked for, and what it opened. */
    private val asked = CopyOnWriteArrayList<String>()
    private val opened = CopyOnWriteArrayList<AppRoute>()

    /** The days the + was pressed for; null is today. */
    private val logged = CopyOnWriteArrayList<String?>()

    /** The day the app was last told is today, which may change under an open page. */
    private var today by mutableStateOf<String?>(null)

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open("sleep/$name").bufferedReader().use { it.readText() }

    private val night by lazy { fixture("night.json") }
    private val month by lazy { fixture("period-30days.json") }

    /** A server with these pages; any other night is one nobody slept. */
    private fun server(vararg pages: Pair<String, String>): (String) -> InstanceClient.Outcome<InstanceClient.Reply> = { path ->
        val body = pages.toMap()[path]
        if (body != null) InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap())) else refused("no_such_night")
    }

    private fun refused(code: String) =
        InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, """{"error":{"code":"$code","message":"none"}}"""))

    private val full = server("night/$TODAY" to night, "$SLEEP_PERIOD?range=30days&anchor=$TODAY" to month, "$SLEEP_PERIOD?range=7days&anchor=$TODAY" to month)

    /** The page of [route] in the app's own frame, as [answer] fills it. */
    private fun sleep(
        answer: (String) -> InstanceClient.Outcome<InstanceClient.Reply>,
        route: AppRoute = AppRoute.Tab(AppTab.SLEEP),
        language: String = "en",
        fontScale: Float = 1f,
        today: String? = TODAY,
        glance: PageState<Glance> = PageState(null, null, reachable = true, loading = true, problem = null),
    ) {
        loader?.close()
        asked.clear()
        opened.clear()
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            path.removePrefix("/api/v1/p/p1/").let { asked += it; answer(it) }
        })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        this.today = today
        fun context(today: String?, glance: PageState<Glance>) = PageContext(
            loader = reads, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = { logged += it }, website = { Text("The website's page") }, signedOut = {},
            glance = glance,
        )
        show(language, fontScale) { Framed(route, context(this.today, glance)) }
    }

    @Composable
    private fun Framed(route: AppRoute, context: PageContext) =
        AppFrame(AppNav.start().press(AppTab.SLEEP), emptyMap(), null, {}) { checkNotNull(pageFor(route)).content(route, context) }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    /** What [read] finds, further down the page if need be: what is scrolled away is in no accessibility tree. */
    private fun <T : Any> reach(what: String, read: () -> T?): T = await(what) { read() ?: null.also { scrollOn() } }

    private fun button(text: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> node.isClickable && node.within().any { it.text?.toString() == text || it.contentDescription?.toString() == text } }

    private fun press(text: String) = assertTrue(reach(text) { button(text) }.performAction(AccessibilityAction.ACTION_CLICK.id))

    @Test
    fun theLastNightIsAskedByTheServersDate() {
        sleep(full, today = null)
        await("the page without a day") { find("Sleep") }
        today = TODAY
        await("last night") { find("Last night") }
        assertEquals(listOf("night/$TODAY"), asked.filter { it.startsWith("night/") })
    }

    @Test
    fun aPageLeftOpenGoesOnToTheNewNight() {
        sleep(full, today = YESTERDAY)
        await("a night nobody slept") { find("No night recorded") }
        today = TODAY
        await("last night") { find("Last night") }
        assertNotNull(find("7h\u00A050m"))
    }

    @Test
    fun aStoredNightThatIsOverIsNotCalledLastNight() {
        val yesterday = System.currentTimeMillis() - 24 * 3_600_000L
        sleep(full, glance = PageState(null, yesterday, reachable = false, loading = false, problem = null))
        await("the night by its date") { find("Thu, Aug 20") }
        assertNull(find("Last night"))
        press("Log")
        assertEquals(TODAY, await("the day to log on") { logged.firstOrNull() })
    }

    @Test
    fun aNightThatIsOverPickedInTheCalendarStaysThatNight() {
        val yesterday = System.currentTimeMillis() - 26 * 3_600_000L
        sleep(
            server("night/$TODAY" to night, "glance/calendar?month=${TODAY.take(7)}" to calendarOf(TODAY)),
            glance = PageState(null, yesterday, reachable = false, loading = false, problem = null),
        )
        await("the night by its date") { find("Thu, Aug 20") }
        press("Pick a date")
        pickInCalendar("August 20")
        instrumentation.runOnMainSync { today = "2026-08-21" }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNotNull("still the night that was picked", find("Thu, Aug 20"))
        press("Log")
        assertEquals(TODAY, await("the day to log on") { logged.firstOrNull() })
    }

    @Test
    fun aNightOpenedByItsDateStaysThatNight() {
        val pages = server("night/$YESTERDAY" to night.replaceFirst(TODAY, YESTERDAY), "night/$TODAY" to night)
        sleep(pages, AppRoute.Day(AppTab.SLEEP, Span.DAY, YESTERDAY), today = YESTERDAY)
        await("the night") { find("Last night") }
        today = TODAY
        await("the same night, by its date") { find("Wed, Aug 19") }
    }

    @Test
    fun theNightHasItsFigures() {
        sleep(full)
        await("last night") { find("Last night") }
        assertNotNull("when it was", nodes().firstOrNull { it.contentDescription?.toString() == "Bedtime 23:22, Wake time 07:30" })
        val texts = mutableSetOf<String>()
        do texts += nodes().mapNotNull { it.text?.toString() } while (scrollOn())
        for (text in listOf("7h\u00A050m", "Above your usual", "Deep", "0h\u00A040m", "Efficiency", "96\u00A0%", "Lowest heart rate", "42\u00A0bpm", "Skin temperature", "+0.3\u00A0°C")) {
            assertTrue("$text in $texts", text in texts)
        }
    }

    @Test
    fun aRowOpensItsChartOnTheSevenDaysUpToTheNight() {
        sleep(full)
        reach("the row without a chart") { find("Lowest heart rate") }
        assertNull(button("Lowest heart rate"))
        press("Breathing")
        val chart = AppRoute.Chart(PageKey("$SLEEP_PERIOD?range=7days&anchor=$TODAY"), "sleep_respiratory_rate", Span.DAYS_7)
        assertEquals(chart, await("the chart") { opened.firstOrNull() })
    }

    @Test
    fun theChartOpensTheNightThatIsRead() {
        sleep(full, AppRoute.Chart(sleepKey(Span.DAYS_30, TODAY), "sleep_asleep_minutes", Span.DAYS_30))
        await("the title") { find("Time asleep") }
        picture("sleep-chart")
        press("Open this night")
        assertEquals(AppRoute.Day(AppTab.SLEEP, Span.DAY, TODAY), await("the night") { opened.firstOrNull() })
    }

    @Test
    fun anotherSpanIsAsked() {
        sleep(full)
        await("last night") { find("Last night") }
        press("30 days")
        await("the average") { find("Average a night") }
        press("Efficiency")
        val chart = AppRoute.Chart(sleepKey(Span.DAYS_30, TODAY), "sleep_efficiency", Span.DAYS_30)
        assertEquals(chart, await("the chart") { opened.firstOrNull() })
    }

    @Test
    fun allFiguresOpensTheWebsitesPageOfTheSameNight() {
        sleep(full)
        press("All figures")
        assertEquals(AppRoute.Web("/sleep/night/$TODAY", "Sleep"), await("the website's page") { opened.firstOrNull() })
    }

    /** The dashboard as it was stored a day ago: its today is over. */
    private fun dashboardOfYesterday() =
        PageState<Glance>(null, System.currentTimeMillis() - 26 * 3_600_000L, reachable = false, loading = false, problem = null)

    @Test
    fun allFiguresOfAMonthThatIsOverSaysWhichMonth() {
        val route = AppRoute.Day(AppTab.SLEEP, Span.DAYS_30, null)
        sleep(full, route, glance = dashboardOfYesterday())
        await("the average") { find("7h\u00A013m") }
        press("All figures")
        assertEquals(AppRoute.Web(webPathOf(route.copy(anchor = TODAY)), "Sleep"), await("the website's page") { opened.firstOrNull() })
        gone()
        sleep(full, route)
        await("the average") { find("7h\u00A013m") }
        press("All figures")
        assertEquals(AppRoute.Web(webPathOf(route), "Sleep"), await("the website's page") { opened.firstOrNull() })
    }

    @Test
    fun anEmptyMonthThatIsOverSaysNothingAboutTheNewOne() {
        val empty = JSONObject(month).apply { getJSONObject("hero").put("value", JSONObject.NULL) }.toString()
        store.save(owner, sleepKey(Span.DAYS_30, TODAY), PageStore.Kept(empty, null, System.currentTimeMillis()))
        sleep({ InstanceClient.Outcome.Failed(IOException("no route")) }, AppRoute.Day(AppTab.SLEEP, Span.DAYS_30, null), glance = dashboardOfYesterday())
        await("that it needs a connection") { find("This page needs a connection the first time you open it.") }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNull(find("No nights in this period"))
    }

    @Test
    fun twoNightsOver12MonthsAreOneShortChart() {
        val key = sleepKey(Span.MONTHS_12, TODAY)
        sleep(server(key.path to fixture("thin-period-12months.json")), AppRoute.Day(AppTab.SLEEP, Span.MONTHS_12, null))
        await("the average") { find("6h\u00A033m") }
        await("the two nights") { nodes().firstOrNull { it.contentDescription?.startsWith("Time asleep, Aug 19 to Aug 20") == true } }
        assertTrue("no verdict", nodes().none { it.text?.contains("usual") == true || it.contentDescription?.contains("usual") == true })
        picture("sleep-thin-12-months")
        gone()

        sleep(server("night/$TODAY" to fixture("thin-night.json")))
        await("last night") { find("6h\u00A045m") }
        assertNull(find("Deep"))
        assertNull("no hypnogram", nodes().firstOrNull { it.contentDescription?.startsWith("Bedtime ") == true })
        picture("sleep-thin-night")
    }

    @Test
    fun aNightNobodySleptSaysSoAndStaysAPage() {
        sleep(server())
        await("the sentence") { find("No night recorded") }
        assertNotNull(find("30 days"))
        picture("sleep-no-night")
    }

    @Test
    fun withoutAConnectionTheStoredNightIsShown() {
        store.save(owner, PageKey("night/$TODAY"), PageStore.Kept(night, null, System.currentTimeMillis()))
        sleep({ InstanceClient.Outcome.Failed(IOException("no route")) })
        await("the night") { find("Last night") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("sleep-offline")
    }

    @Test
    fun anOldServerOpensTheWebsitesPageInstead() {
        sleep({ refused("not_found") })
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", find("30 days"))
        gone()

        sleep(full, today = null, glance = PageState(null, null, reachable = true, loading = false, problem = PageState.Problem.ServerTooOld))
        await("the website's page without a day") { find("The website's page") }
    }

    @Test
    fun sleepIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
                val names = if (language == "en") listOf("Last night", "Average a night") else listOf("Afgelopen nacht", "Gemiddeld per nacht")
                for ((part, route, title) in listOf(Triple("night", AppRoute.Tab(AppTab.SLEEP), names[0]), Triple("month", AppRoute.Day(AppTab.SLEEP, Span.DAYS_30, null), names[1]))) {
                    sleep(full, route, language, fontScale)
                    await("the page") { find(title) }
                    val name = "sleep-$part-${if (dark) "dark" else "light"}-$fontScale-$language"
                    wrong += faultsOnScreen().map { "$name: $it" }
                    if (fontScale == 1f && wholeHeight() > LONGEST) wrong += "$name: ${wholeHeight()} dp is longer than a page should be"
                    var piece = 1
                    do picture("$name-${piece++}") while (scrollOn())
                    gone()
                }
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private companion object {
        const val TODAY = "2026-08-20"
        const val YESTERDAY = "2026-08-19"

        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
