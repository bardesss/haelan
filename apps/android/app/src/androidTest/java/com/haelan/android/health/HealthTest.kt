package com.haelan.android.health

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
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageStore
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

/** The Health page over the server's own answers, as the JVM tests read them. */
@RunWith(AndroidJUnit4::class)
class HealthTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "health-pages")
    private val loaders = mutableListOf<PageLoader>()
    private val opened = CopyOnWriteArrayList<AppRoute>()
    private val asked = CopyOnWriteArrayList<String>()

    /** Which day the app says it is; a test can have it hear of the next one. */
    private var heard by mutableStateOf<String?>(null)

    private val today = "2026-09-06"
    private val saturday = "2026-09-05"

    @After
    fun clean() {
        loaders.forEach { it.close() }
        folder.deleteRecursively()
    }

    private fun answer(name: String) = instrumentation.context.assets.open("health/$name.json").bufferedReader().use { it.readText() }

    private fun dayOf(name: String, path: String) =
        answer(name).replace("\"localDate\":\"$today\",\"today\"", "\"localDate\":\"${path.substringAfterLast('/')}\",\"today\"")

    /** Somebody with years of every vital: each past day is today's under its own date. */
    private fun full(path: String): String? = when {
        path == "glance" -> """{"today":"$today"}"""
        path.startsWith("health/day/") -> dayOf("day", path)
        path.startsWith("health/period?") -> answer(path.substringAfter("range=").substringBefore('&'))
        else -> null
    }

    /** Somebody who started yesterday. */
    private fun thin(path: String): String? = when {
        path.startsWith("health/day/") -> dayOf("two-days-day", path)
        path.startsWith("health/period?range=30days") -> answer("third-month-30days")
        path.startsWith("health/period?") -> answer("two-days-12months")
        else -> null
    }

    private fun page(
        route: AppRoute = AppRoute.Health,
        language: String = "en",
        letters: Float = 1f,
        day: String? = today,
        dashboard: PageState<Glance> = PageState(null, null, reachable = true, loading = false, problem = null),
        stored: Boolean = false,
        server: (String) -> String? = ::full,
    ) {
        val owner = Owner("http://127.0.0.1:9", "p1")
        asked.clear()
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            try {
                val body = server(path.substringAfter("/p1/").also { asked += it })
                if (body != null) InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))
                else InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, """{"error":{"code":"not_found"}}"""))
            } catch (e: IOException) {
                InstanceClient.Outcome.Failed(e)
            }
        })
        if (!stored) folder.deleteRecursively()
        val loader = PageLoader(client, PageStore(folder, KeystoreWrap, System::currentTimeMillis), owner, System::currentTimeMillis)
        loaders += loader
        opened.clear()
        heard = day
        fun context(today: String?) = PageContext(
            loader = loader, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = {}, website = { Text("The website's page") }, signedOut = {}, glance = dashboard,
        )
        val screen = checkNotNull(pageFor(route)) { "no page for $route" }
        show(language, letters) {
            AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) { screen.content(route, context(heard)) }
        }
    }

    private fun button(text: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> (node.isClickable || node.isSelected) && node.within().any { it.text?.toString() == text || it.contentDescription?.toString() == text } }

    /** Presses what holds [text], further down the page if it has to. */
    private fun press(text: String) {
        val node = await("\"$text\"") { button(text) ?: null.also { scrollOn() } }
        assertTrue("\"$text\" can be pressed", node.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    private fun went(): AppRoute = await("another page") { opened.firstOrNull() }.also { opened.clear() }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    @Test
    fun todayHasItsCountItsVitalsAndWhatWasRecorded() {
        page()
        await("the count") { find("Outside your usual") }
        for (text in listOf("2\u00a0of 5", "Oxygen", "94.1\u00a0%", "Skin temperature", "+0.2\u00a0°C", "46\u00a0bpm", "55\u00a0ms", "13.6\u00a0breaths/min")) await(text) { find(text) }
        assertNotNull("the bar says where oxygen is", nodes().firstOrNull { it.contentDescription?.toString() == "Below your usual" })
        for (text in listOf("ECG", "Inconclusive", "Irregular rhythm", "Notification", "This is what your device recorded. Hælan does not assess it.")) {
            await(text) { find(text) ?: null.also { scrollOn() } }
        }
        for (text in listOf("130\u00a0mg/dL", "36.3\u00a0°C")) await(text) { find(text) ?: null.also { scrollOn() } }
        press("All figures")
        assertEquals(AppRoute.Web("/health", "Health"), went())
        press("ECG")
        assertEquals(AppRoute.Web("/health?range=month&on=2026-09-04", "Health"), went())
        assertEquals(listOf("health/day/$today"), asked.filter { it.startsWith("health/") })
    }

    @Test
    fun aPastDayOpensTheChartOfTheWeekUpToIt() {
        page(AppRoute.HealthDay(saturday))
        await("its date") { find("Sat, Sep 5 · Outside your usual") }
        press("Oxygen")
        assertEquals(AppRoute.Chart(healthKey(Span.DAYS_7, saturday), "daily_spo2", Span.DAYS_7), went())
        press("All figures")
        assertEquals(AppRoute.Web("/health?range=week&on=$saturday", "Health"), went())
    }

    @Test
    fun aMonthHasItsAverageAndItsDays() {
        page()
        await("the day") { find("Outside your usual") }
        press("30 days")
        await("the average") { find("On average 1.3 a day, within your usual") }
        assertNotNull(find("0\u00a0of 5"))
        press("Outside your usual")
        assertEquals(AppRoute.Chart(healthKey(Span.DAYS_30, today), "vitals_outside", Span.DAYS_30), went())
        press("All figures")
        assertEquals(AppRoute.Web("/health?range=month", "Health"), went())
    }

    @Test
    fun aMonthWithoutAUsualShowsItsDays() {
        page(server = ::thin)
        await("why today has no count") { find("Not enough history for a usual yet") }
        assertNull(find("Outside your usual"))
        press("30 days")
        await("the days' average") { find("1.4\u00a0a day") }
        assertNotNull(find("Not enough history for a usual yet"))
    }

    @Test
    fun thePageLearnsWhichDayItIsByItself() {
        page(day = null)
        await("the count") { find("2\u00a0of 5") }
        assertTrue("health/day/$today" in asked)
    }

    @Test
    fun aDayAndAPeriodWithNothingSaySo() {
        page { path -> answer(if (path.startsWith("health/day/")) "nothing-day" else "nothing-30days") }
        await("nothing today") { find("No health readings yet today") }
        press("30 days")
        await("nothing in the month") { find("No health readings for this period") }
    }

    @Test
    fun anOldEcgAloneSaysThatTodayHasNothingYet() {
        val latest = answer("day").substringAfter("\"latest\":").trim().removeSuffix("}")
        val body = answer("nothing-day").substringBefore("\"latest\":") + "\"latest\":$latest}"
        page { path -> if (path.startsWith("health/day/")) body else null }
        await("the ECG") { find("Inconclusive") }
        assertNotNull(find("No health readings yet today"))
    }

    @Test
    fun aPastPeriodWithoutACountSaysWhichItIs() {
        page(AppRoute.HealthDay(saturday), server = ::thin)
        await("the day") { find("Sat, Sep 5") }
        // The last period ended today, so this one is seen from a day later.
        gone()
        page(AppRoute.HealthDay(today), day = "2026-09-07", server = ::thin)
        await("the day") { find("Sun, Sep 6") }
        press("12 months")
        await("its months") { find("Sep 2025 – Sep 2026") }
        assertNotNull(find("Too few days so far for a verdict"))
    }

    @Test
    fun aServerFromBeforeThisPageGetsTheWebsitesPage() {
        page { null }
        await("the website's page") { find("The website's page") }
        assertNull("the page's own title is gone too", find("30 days"))
    }

    @Test
    fun withoutAConnectionThePageSaysWhatItNeeds() {
        page { throw IOException("no route") }
        await("the sentence") { find("This page needs a connection the first time you open it.") }
    }

    @Test
    fun theLargeChartReadsWhatTheDayCounts() {
        val asleep = { path: String -> if (path.startsWith("health/period?")) answer("asleep-7days") else null }
        page(AppRoute.Chart(healthKey(Span.DAYS_7, today), "sleep_respiratory_rate", Span.DAYS_7), server = asleep)
        await("the rate asleep") { find("17.0\u00a0breaths/min") }
        assertNotNull(find("Breathing"))
        press("Open this day")
        assertEquals(AppRoute.Health, went())
        assertNull("no average over two rates", find("Average"))
        gone()
        page(AppRoute.Chart(healthKey(Span.DAYS_7, today), "sleep_temperature", Span.DAYS_7))
        await("the skin temperature") { find("34.6\u00a0°C") }
        press("Open this night")
        assertEquals(AppRoute.Day(AppTab.SLEEP, Span.DAY, today), went())
    }

    @Test
    fun aDayInTheChartOfTheCountSaysOfHowMany() {
        page(AppRoute.Chart(healthKey(Span.DAYS_7, today), "vitals_outside", Span.DAYS_7))
        await("today's count") { find("2\u00a0of 5") }
        assertNotNull("the highest of the days", find("3\u00a0of 5"))
        press("12 months")
        await("an average over the week") { find("Aug 31 – Sep 6") }
        assertNull(nodes().firstOrNull { it.text?.endsWith("of 5") == true })
    }

    @Test
    fun aStoredDayThatIsOverIsNotCalledToday() {
        page(dashboard = dashboardOfYesterday())
        await("the day by its date") { find("Sun, Sep 6 · Outside your usual") }
        assertNull(find("Outside your usual"))
    }

    /** The dashboard as it was stored a day ago: its today is over. */
    private fun dashboardOfYesterday() =
        PageState<Glance>(null, System.currentTimeMillis() - 26 * 3_600_000L, reachable = false, loading = false, problem = null)

    @Test
    fun anEmptyCopyOfATodayThatIsOverSaysNothingAboutTheNewOne() {
        val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
        fun keep(page: PageKey, name: String) =
            store.save(Owner("http://127.0.0.1:9", "p1"), page, PageStore.Kept(answer(name), null, System.currentTimeMillis()))
        keep(healthKey(Span.DAY, today), "nothing-day")
        keep(healthKey(Span.DAYS_30, today), "nothing-30days")
        page(stored = true, dashboard = dashboardOfYesterday()) { throw IOException("no route") }
        for (span in listOf(null, "30 days")) {
            if (span != null) {
                press(span)
                await("$span is asked for") { asked.firstOrNull { "range=30days" in it } }
                instrumentation.uiAutomation.waitForIdle(500, 10_000)
            }
            await("that ${span ?: "the day"} needs a connection") { find("This page needs a connection the first time you open it.") }
            instrumentation.uiAutomation.waitForIdle(500, 10_000)
            assertNull(nodes().firstOrNull { it.text?.contains("No health readings") == true })
        }
    }

    @Test
    fun aDayThatIsOverPickedInTheCalendarStaysThatDay() {
        page(dashboard = dashboardOfYesterday()) { path -> if (path.startsWith("glance/calendar")) calendarOf(today) else full(path) }
        await("the day by its date") { find("Sun, Sep 6 · Outside your usual") }
        press("Pick a date")
        pickInCalendar("September 6")
        instrumentation.runOnMainSync { heard = "2026-09-07" }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        await("the same day, now a past one") { find("Sun, Sep 6 · Outside your usual") }
        assertTrue("the new day is not asked for", "health/day/2026-09-07" !in asked)
    }

    @Test
    fun theLargeChartOpensATodayThatIsOverByItsDate() {
        page(AppRoute.Chart(healthKey(Span.DAYS_7, today), "vitals_outside", Span.DAYS_7), dashboard = dashboardOfYesterday())
        await("the last day's count") { find("2\u00a0of 5") }
        press("Open this day")
        assertEquals(AppRoute.HealthDay(today), went())
    }

    @Test
    fun aPageIsAboutOneScreen() {
        page()
        await("today") { find("Outside your usual") }
        for ((span, average) in listOf(null to null, "7 days" to "1.6", "30 days" to "1.3", "12 months" to "1.5")) {
            if (span != null) {
                press(span)
                await("the averages of $span") { nodes().firstOrNull { it.text?.startsWith("On average $average") == true } }
            }
            await("the end of $span") { button("All figures") ?: null.also { scrollOn() } }
            // 1.3 times a screen of 892 dp.
            assertTrue("$span is ${wholeHeight()} dp tall", wholeHeight() <= 892 * 1.3f)
        }
    }

    @Test
    fun everyPageIsReadableAtEverySizeInBothLanguages() {
        val spans = mapOf("7days" to ("7 days" to "7 dagen"), "30days" to ("30 days" to "30 dagen"), "12months" to ("12 months" to "12 maanden"))
        val chart = { metric: String -> AppRoute.Chart(healthKey(Span.DAYS_30, today), metric, Span.DAYS_30) }
        val pages = listOf<Triple<String, AppRoute, (String) -> String?>>(
            Triple("day", AppRoute.Health, ::full),
            Triple("past-day", AppRoute.HealthDay(saturday), ::full),
            Triple("7days", AppRoute.Health, ::full),
            Triple("30days", AppRoute.Health, ::full),
            Triple("12months", AppRoute.Health, ::full),
            Triple("chart", chart("sleep_temperature"), ::full),
            Triple("chart-outside", chart("vitals_outside"), ::full),
            Triple("thin-day", AppRoute.HealthDay(saturday), ::thin),
            Triple("thin-30days", AppRoute.Health, ::thin),
            Triple("thin-12months", AppRoute.Health, ::thin),
        )
        val figure = Regex("[-+]?[\\d.,]+(\u00a0.+)?")
        val wrong = mutableListOf<String>()
        for ((language, letters) in listOf("en" to 1f, "nl" to 2f)) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for ((name, route, server) in pages) {
                    page(route, language, letters, server = server)
                    spans[name.removePrefix("thin-")]?.let { (en, nl) ->
                        press(if (language == "en") en else nl)
                        await("$name is asked for") { asked.firstOrNull { name.removePrefix("thin-") in it } }
                    }
                    await("the figures of $name") { nodes().firstOrNull { it.text?.toString()?.let(figure::matches) == true } }
                    instrumentation.waitForIdleSync()
                    val picture = "health-$name-$theme-$language-${letters.toInt()}"
                    wrong += faultsOnScreen().map { "$picture: $it" }
                    picture(picture)
                    var part = 2
                    while (scrollOn()) picture("$picture-${part++}")
                    gone()
                }
            }
        }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
    }
}
