package com.haelan.android.recovery

import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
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
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageStore
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Recovery on a real Android, with the answers the server really gives (apps/server/test/android-recovery-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class RecoveryTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "recovery-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null
    private val opened = CopyOnWriteArrayList<AppRoute>()

    /** The days the + was pressed for; null is today. */
    private val logged = CopyOnWriteArrayList<String?>()

    /** The day the app last heard is today. */
    private var heard by mutableStateOf<String?>(null)

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open("recovery/$name.json").bufferedReader().use { it.readText() }

    private fun period(span: Span, day: String = TODAY) = recoveryKey(span, day).path

    /** A server with these pages, by the name of their fixture, and nothing else. */
    private fun server(vararg pages: Pair<String, String>): (String) -> InstanceClient.Outcome<InstanceClient.Reply> {
        val bodies = pages.toMap().mapValues { fixture(it.value) }
        return { path -> bodies[path]?.let { ok(it) } ?: refused(404, """{"error":{"code":"not_found","message":"none"}}""") }
    }

    private fun ok(body: String) = InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))

    /** A fixture as the answer for another day. */
    private fun dated(name: String, today: String) = JSONObject(fixture(name)).put("today", today).toString()

    private fun refused(status: Int, body: String) = InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(status, body))

    private val full by lazy {
        server(
            "glance" to "today", period(Span.DAYS_7) to "7days", period(Span.DAYS_30) to "30days", period(Span.MONTHS_12) to "12months",
        )
    }

    private fun recovery(
        answer: (String) -> InstanceClient.Outcome<InstanceClient.Reply>,
        route: AppRoute = AppRoute.Tab(AppTab.RECOVERY),
        language: String = "en",
        fontScale: Float = 1f,
        today: String? = TODAY,
    ) {
        loader?.close()
        opened.clear()
        heard = today
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ -> answer(path.removePrefix("/api/v1/p/p1/")) })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        fun context(today: String?) = PageContext(
            loader = reads, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = { logged += it }, website = { Text("The website's page") }, signedOut = {},
        )
        show(language, fontScale) {
            AppFrame(AppNav.start().press(AppTab.RECOVERY), emptyMap(), null, {}) { checkNotNull(pageFor(route)).content(route, context(heard)) }
        }
    }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun AccessibilityNodeInfo.says(text: String) = this.text?.toString() == text || contentDescription?.toString() == text

    /** The button or row that says [text], scrolled to when it is below the screen. */
    private fun button(text: String) = await(text) {
        nodes().firstOrNull { node -> node.isClickable && node.within().any { it.says(text) } } ?: null.also { scrollOn() }
    }

    private fun press(text: String) = assertTrue(button(text).performAction(AccessibilityAction.ACTION_CLICK.id))

    private fun spoken(start: String) = nodes().firstOrNull { it.contentDescription?.startsWith(start) == true }

    private fun openedFirst() = await("another page") { opened.firstOrNull() }

    private fun assertShown(vararg texts: String) {
        val shown = nodes().mapNotNull { it.text?.toString() }
        for (text in texts) assertTrue("$text in $shown", text in shown)
    }

    @Test
    fun todayHasItsScoreAndWhatItIsMadeFrom() {
        recovery(full)
        await("the ring") { spoken("Recovery index 84") }
        assertShown("Today", "Well above your usual", "HRV", "52\u00A0ms", "Resting heart rate", "47\u00A0bpm", "Sleep this week", "Breathing", "Last 7 days")
        // Lower than usual, and good: the row says the first and is coloured by the server.
        val row = nodes().first { it.isClickable && "Resting heart rate" in it.texts() }
        assertTrue("its range says so", row.within().any { it.says("Below your usual") })
    }

    @Test
    fun aNewDayTheAppHasNotHeardOfIsTheOneShown() {
        recovery(
            server("glance" to "today", period(Span.DAYS_7) to "7days", period(Span.DAYS_7, "2026-09-05") to "7days"), today = "2026-09-05",
        )
        await("the ring") { spoken("Recovery index 84") }
        assertShown("Today")
    }

    @Test
    fun yesterdayIsOpenedAlsoWhileTheAppThinksThatIsToday() {
        val known = server("glance" to "today", period(Span.DAYS_7) to "7days", period(Span.DAYS_7, "2026-09-05") to "7days")
        recovery(
            { if (it == "glance?day=2026-09-05") ok(dated("yesterday", "2026-09-05")) else known(it) },
            AppRoute.Day(AppTab.RECOVERY, Span.DAY, "2026-09-05"), today = "2026-09-05",
        )
        await("the ring") { spoken("Recovery index 66") }
        assertShown("Yesterday")
    }

    @Test
    fun pastMidnightThePageGoesOnToTheNewDay() {
        val known = server("glance" to "today", period(Span.DAYS_7) to "7days", period(Span.DAYS_7, "2026-09-05") to "7days")
        val midnight = AtomicBoolean(false)
        recovery({ if (it == "glance" && !midnight.get()) ok(dated("yesterday", "2026-09-05")) else known(it) }, today = "2026-09-05")
        await("the old day") { spoken("Recovery index 66") }
        midnight.set(true)
        instrumentation.runOnMainSync { heard = TODAY }
        await("the new day") { spoken("Recovery index 84") }
        assertShown("Today")
    }

    @Test
    fun aScoreThatWasNotReadLeavesTheDayAndItsFigures() {
        recovery({ if (it == "glance") InstanceClient.Outcome.Failed(IOException("no route")) else full(it) })
        await("the figures") { find("52\u00A0ms") }
        assertShown("Today")
        assertNull(spoken("Score"))
        assertNull(spoken("Recovery index 84"))
    }

    @Test
    fun aPastPeriodWithoutAScoreHasItsDates() {
        val body = JSONObject(fixture("two-days-7days"))
        body.getJSONObject("period").put("from", "2026-08-24").put("to", "2026-08-30")
        val known = server("glance" to "two-days")
        recovery(
            { if (it == period(Span.DAYS_7, "2026-08-30")) ok(body.toString()) else known(it) },
            AppRoute.Day(AppTab.RECOVERY, Span.DAYS_7, "2026-08-30"),
        )
        await("the sentence") { find("No recovery index for this period") }
        assertShown("Aug 24 – Aug 30 · Average a day")
    }

    @Test
    fun aPageOpenedFirstLearnsTheDayFromTheServer() {
        recovery(full, today = null)
        await("the ring") { spoken("Recovery index 84") }
    }

    @Test
    fun yesterdaysScoreSaysSoAndHasYesterdaysFigures() {
        recovery(server("glance" to "yesterday", period(Span.DAYS_7) to "yesterday-7days"))
        await("the ring") { spoken("Recovery index 66") }
        assertShown("Yesterday", "Above your usual", "48\u00A0ms", "51\u00A0bpm")
        assertNull(find("Today"))
        picture("recovery-yesterday")
    }

    @Test
    fun aPastDayIsAskedByItsDate() {
        recovery(server("glance" to "today", "glance?day=2026-09-03" to "past-day", period(Span.DAYS_7, "2026-09-03") to "7days"), AppRoute.Day(AppTab.RECOVERY, Span.DAY, "2026-09-03"))
        await("the ring") { spoken("Recovery index 22") }
        assertShown("Thu, Sep 3", "Below your usual", "35\u00A0ms", "Sleep over 7 nights", "The 7 days up to that day")
    }

    @Test
    fun aServerThatAnswersAPastDayWithTodayIsAnOldOne() {
        recovery(server("glance" to "today", "glance?day=2026-09-03" to "today", period(Span.DAYS_7, "2026-09-03") to "7days"), AppRoute.Day(AppTab.RECOVERY, Span.DAY, "2026-09-03"))
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", find("30 days"))
        assertNull(spoken("Recovery index 84"))
    }

    @Test
    fun aDayWithoutAnythingIsNotScored() {
        val known = server("glance" to "two-days", period(Span.DAYS_7, "2026-09-03") to "two-days-7days")
        // Between two days with data, and before the first one, which the server words in English.
        for (answer in listOf(
            refused(404, """{"nearest":"2026-09-05"}"""),
            refused(400, """{"error":{"code":"bad_request","message":"day is before the first day with data"}}"""),
        )) {
            recovery({ if (it.startsWith("glance?")) answer else known(it) }, AppRoute.Day(AppTab.RECOVERY, Span.DAY, "2026-09-03"))
            await("the sentence") { find("Not enough readings to score.") }
            assertShown("Thu, Sep 3", "All figures")
            assertTrue("nothing of the server's own", nodes().none { it.text?.contains("first day") == true })
            gone()
        }
    }

    @Test
    fun rowsAndChartsOpenOnTheSevenDaysUpToTheDay() {
        val week = PageKey(period(Span.DAYS_7))
        for ((pressed, metric) in listOf("Sleep this week" to "sleep_week_minutes", "Last 7 days" to "recovery_index")) {
            recovery(full)
            press(pressed)
            assertEquals(AppRoute.Chart(week, metric, Span.DAYS_7), openedFirst())
            gone()
        }
    }

    @Test
    fun theLowestDayOpens() {
        recovery(full, AppRoute.Day(AppTab.RECOVERY, Span.DAYS_30, null))
        press("Lowest")
        assertEquals(AppRoute.Day(AppTab.RECOVERY, Span.DAY, "2026-08-12"), openedFirst())
    }

    @Test
    fun allFiguresOpensTheWebsitesPage() {
        recovery(full)
        press("All figures")
        assertEquals("Recovery", (openedFirst() as AppRoute.Web).also { assertTrue(it.path, it.path.startsWith("/recovery")) }.title)
    }

    @Test
    fun theChartHasItsNameAndOpensADay() {
        recovery(full, AppRoute.Chart(PageKey(period(Span.DAYS_30)), "resting_heart_rate", Span.DAYS_30))
        await("the title") { find("Resting heart rate") }
        await("the reading") { find("Sun, Sep 6") }
        assertShown("47\u00A0bpm")
        picture("recovery-chart")
        press("Open this day")
        assertEquals(AppRoute.Day(AppTab.RECOVERY, Span.DAY, TODAY), openedFirst())
    }

    @Test
    fun sleepOnItsChartIsOfSevenNightsAndOpensADay() {
        recovery(full, AppRoute.Chart(PageKey(period(Span.DAYS_7)), "sleep_week_minutes", Span.DAYS_7))
        await("the title") { find("Sleep over 7 nights") }
        button("Open this day")
    }

    @Test
    fun twoDaysOfDataHaveNoScoreAndNoVerdict() {
        val thin = server("glance" to "two-days", period(Span.DAYS_7) to "two-days-7days", period(Span.MONTHS_12) to "two-days-12months")
        recovery(thin)
        await("the sentence") { find("Not enough readings to score yet.") }
        assertShown("Today", "HRV", "41\u00A0ms")
        assertNull(find("Sleep this week"))
        assertNull(find("Last 7 days"))
        assertNoVerdict()
        picture("recovery-thin-day")
        gone()

        recovery(thin, AppRoute.Day(AppTab.RECOVERY, Span.MONTHS_12, null))
        await("the sentence") { find("No recovery index for this period") }
        assertShown("45\u00A0ms")
        assertNull(find("Highest"))
        assertNoVerdict()
        picture("recovery-thin-12-months")
        press("HRV")
        assertEquals(AppRoute.Chart(PageKey(period(Span.MONTHS_12)), "daily_hrv", Span.MONTHS_12), openedFirst())
    }

    private fun assertNoVerdict() =
        assertTrue("no verdict", nodes().none { it.text?.contains("usual") == true || it.contentDescription?.contains("usual") == true })

    @Test
    fun withoutAConnectionTheStoredDayIsShown() {
        store.save(owner, PageKey.GLANCE, PageStore.Kept(fixture("today"), null, System.currentTimeMillis()))
        store.save(owner, PageKey(period(Span.DAYS_7)), PageStore.Kept(fixture("7days"), null, System.currentTimeMillis()))
        recovery({ InstanceClient.Outcome.Failed(IOException("no route")) })
        await("the ring") { spoken("Recovery index 84") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("recovery-offline")
    }

    @Test
    fun aStoredDayThatIsOverIsNotCalledToday() {
        val yesterday = System.currentTimeMillis() - 24 * 3_600_000L
        store.save(owner, PageKey.GLANCE, PageStore.Kept(fixture("today"), null, yesterday))
        store.save(owner, PageKey(period(Span.DAYS_7)), PageStore.Kept(fixture("7days"), null, yesterday))
        recovery({ InstanceClient.Outcome.Failed(IOException("no route")) })
        await("the ring") { spoken("Recovery index 84") }
        assertShown("Sun, Sep 6", "Sleep over 7 nights")
        assertNull(find("Today"))
        press("Log")
        assertEquals(TODAY, await("the day to log on") { logged.firstOrNull() })
        press("Pick a date")
        await("the row its Today is on") { find("Grey: no data") }
        assertNull("no way to a today that is over", find("Today"))
    }

    @Test
    fun allFiguresOfADayThatIsOverSaysWhichDay() {
        val yesterday = System.currentTimeMillis() - 26 * 3_600_000L
        store.save(owner, PageKey.GLANCE, PageStore.Kept(fixture("today"), null, yesterday))
        store.save(owner, PageKey(period(Span.DAYS_7)), PageStore.Kept(fixture("7days"), null, yesterday))
        recovery({ InstanceClient.Outcome.Failed(IOException("no route")) })
        await("the day by its date") { find("Sun, Sep 6") }
        press("All figures")
        assertEquals(AppRoute.Web(webPathOf(AppRoute.Day(AppTab.RECOVERY, Span.DAY, TODAY)), "Recovery"), openedFirst())
    }

    @Test
    fun aDayThatIsOverPickedInTheCalendarStaysThatDay() {
        val yesterday = System.currentTimeMillis() - 26 * 3_600_000L
        store.save(owner, PageKey.GLANCE, PageStore.Kept(fixture("today"), null, yesterday))
        store.save(owner, PageKey(period(Span.DAYS_7)), PageStore.Kept(fixture("7days"), null, yesterday))
        recovery({ path -> if (path.startsWith("glance/calendar")) ok(calendarOf(TODAY)) else InstanceClient.Outcome.Failed(IOException("no route")) })
        await("the day by its date") { find("Sun, Sep 6") }
        press("Pick a date")
        pickInCalendar("September 6")
        instrumentation.runOnMainSync { heard = "2026-09-07" }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        press("Log")
        await("the log") { logged.takeIf { it.isNotEmpty() } }
        assertEquals("the day that was picked", TODAY, logged.first())
    }

    @Test
    fun todaysScoreNeverStandsOverAnEarlierWeek() {
        store.save(owner, PageKey.GLANCE, PageStore.Kept(fixture("today"), null, System.currentTimeMillis()))
        store.save(owner, PageKey(period(Span.DAYS_7, "2026-09-05")), PageStore.Kept(fixture("7days"), null, System.currentTimeMillis()))
        // Which day is today is known once the stored score is read, so the week fails after that.
        val scoreRead = CountDownLatch(1)
        recovery({ path ->
            if (path == "glance") scoreRead.countDown() else scoreRead.await(10, TimeUnit.SECONDS)
            InstanceClient.Outcome.Failed(IOException("no route"))
        })
        await("that there is nothing") { find("Try again") }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNull(find("52\u00A0ms"))
    }

    @Test
    fun twelveMonthsAreReadable() {
        recovery(full, AppRoute.Day(AppTab.RECOVERY, Span.MONTHS_12, null))
        await("the average") { find("Average a day") }
        assertEquals(emptyList<String>(), faultsOnScreen())
        picture("recovery-12-months")
    }

    @Test
    fun recoveryIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for ((language, fontScale) in listOf("en" to 1f, "nl" to 1f, "en" to 2f, "nl" to 2f)) {
                val (day, average) = if (language == "en") "Today" to "Average a day" else "Vandaag" to "Gemiddeld per dag"
                for ((part, route, title) in listOf(
                    Triple("day", AppRoute.Tab(AppTab.RECOVERY), day),
                    Triple("month", AppRoute.Day(AppTab.RECOVERY, Span.DAYS_30, null), average),
                )) {
                    recovery(full, route, language, fontScale)
                    await("the page") { find(title) }
                    val name = "recovery-$part-${if (dark) "dark" else "light"}-$fontScale-$language"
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
        const val TODAY = "2026-09-06"

        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
