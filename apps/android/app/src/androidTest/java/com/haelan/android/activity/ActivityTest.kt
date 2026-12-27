package com.haelan.android.activity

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

/** The Activity page over the server's own answers, as the JVM tests read them. */
@RunWith(AndroidJUnit4::class)
class ActivityTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "activity-pages")
    private val loaders = mutableListOf<PageLoader>()
    private val opened = CopyOnWriteArrayList<AppRoute>()

    /** The days the + was pressed for; null is today. */
    private val logged = CopyOnWriteArrayList<String?>()

    /** The day the app last heard is today, which may change under an open page. */
    private var heard by mutableStateOf<String?>(null)

    private val today = "2026-09-06"
    private val saturday = "2026-09-05"

    @After
    fun clean() {
        loaders.forEach { it.close() }
        folder.deleteRecursively()
    }

    private fun answer(name: String) = instrumentation.context.assets.open("activity/$name.json").bufferedReader().use { it.readText() }

    /** Somebody with years of days: every past day is the same Saturday under its own date. */
    private fun full(path: String): String? = when {
        path == "glance" -> answer("glance-today")
        path.startsWith("glance?day=") -> answer("glance-saturday").replace("\"today\":\"$saturday\"", "\"today\":\"${path.substringAfter('=')}\"")
        path == "activity/day/$today" -> answer("day-today")
        path.startsWith("activity/day/") -> answer("day-saturday")
        path.startsWith("activity/period?") -> answer(path.substringAfter("range=").substringBefore('&'))
        else -> null
    }

    /** Somebody who started yesterday. */
    private fun thin(path: String): String? = when {
        path == "glance" -> answer("two-days-glance")
        path == "glance?day=$saturday" -> answer("two-days-yesterday")
        path.startsWith("activity/day/") -> answer("two-days-day")
        path.startsWith("activity/period?range=12months") -> answer("two-days-12months")
        path.startsWith("activity/period?") -> answer("two-days-30days")
        else -> null
    }

    private fun page(
        route: AppRoute,
        language: String = "en",
        letters: Float = 1f,
        refusal: String = """{"error":{"code":"not_found"}}""",
        dashboard: PageState<Glance> = PageState(null, null, reachable = true, loading = false, problem = null),
        stored: Boolean = false,
        named: String? = today,
        server: (String) -> String? = ::full,
    ) {
        val owner = Owner("http://127.0.0.1:9", "p1")
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            try {
                val body = server(path.substringAfter("/p1/"))
                if (body != null) InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))
                else InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, refusal))
            } catch (e: IOException) {
                InstanceClient.Outcome.Failed(e)
            }
        })
        if (!stored) folder.deleteRecursively()
        val loader = PageLoader(client, PageStore(folder, KeystoreWrap, System::currentTimeMillis), owner, System::currentTimeMillis)
        loaders += loader
        opened.clear()
        heard = named
        fun context(today: String?) = PageContext(
            loader = loader, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = { logged += it }, website = { Text("The website's page") }, signedOut = {}, glance = dashboard,
        )
        val screen = checkNotNull(pageFor(route)) { "no page for $route" }
        show(language, letters) {
            AppFrame(AppNav(AppTab.ACTIVITY, emptyMap()), emptyMap(), null, {}) { screen.content(route, context(heard)) }
        }
    }

    private fun day(date: String?) = AppRoute.Day(AppTab.ACTIVITY, Span.DAY, date)
    private fun period(span: Span) = AppRoute.Day(AppTab.ACTIVITY, span, null)

    private fun button(text: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> node.isClickable && node.within().any { it.text?.toString() == text || it.contentDescription?.toString() == text } }

    /** Presses what holds [text], further down the page if it has to. */
    private fun press(text: String) {
        val node = await("\"$text\"") { button(text) ?: null.also { scrollOn() } }
        assertTrue("\"$text\" can be pressed", node.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    private fun went(): AppRoute = await("another page") { opened.firstOrNull() }.also { opened.clear() }

    @Test
    fun aDayHasItsStepsZonesAndActivities() {
        page(day(saturday))
        await("the steps") { find("Sat, Sep 5 · Steps") }
        for (text in listOf("10,320", "Above your usual", "7.4\u00a0km", "412\u00a0kcal", "47\u00a0min")) await(text) { find(text) }
        for (text in listOf("Active Zone Minutes", "Fat burn", "20\u00a0min")) await(text) { find(text) }
        press("Distance")
        assertEquals(AppRoute.Chart(PageKey("activity/period?range=7days&anchor=$saturday"), "distance", Span.DAYS_7), went())
        press("Walking")
        assertEquals(AppRoute.Workout("walk-1"), went())
        press("All figures")
        assertEquals(AppRoute.Web("/activity?range=week&on=$saturday", "Activity"), went())
    }

    /** The dashboard as it was stored a day ago: its today is over. */
    private fun dashboardOfYesterday() =
        PageState<Glance>(null, System.currentTimeMillis() - 26 * 3_600_000L, reachable = false, loading = false, problem = null)

    private fun store(page: PageKey, json: String) = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
        .save(Owner("http://127.0.0.1:9", "p1"), page, PageStore.Kept(json, null, System.currentTimeMillis()))

    @Test
    fun anEmptyCopyOfATodayThatIsOverSaysNothingAboutTheNewOne() {
        val bare = JSONObject(answer("two-days-glance")).apply { getJSONObject("day").getJSONObject("steps").put("value", JSONObject.NULL) }
        store(PageKey.GLANCE, bare.toString())
        store(
            PageKey("activity/day/$today"),
            JSONObject(answer("two-days-day")).apply { getJSONObject("distance").put("value", JSONObject.NULL) }.toString(),
        )
        store(PageKey("activity/period?range=30days&anchor=$today"), withoutSteps { it.put("figures", JSONArray()) })
        for ((route, nothing) in listOf(
            AppRoute.Tab(AppTab.ACTIVITY) to "Nothing was recorded on this day.",
            period(Span.DAYS_30) to "Nothing was recorded in this period.",
        )) {
            page(route, stored = true, dashboard = dashboardOfYesterday()) { throw IOException("no route") }
            await("that $route needs a connection") { find("This page needs a connection the first time you open it.") }
            instrumentation.uiAutomation.waitForIdle(500, 10_000)
            assertNull(find(nothing))
            instrumentation.runOnMainSync { activity?.finish() }
            instrumentation.waitForIdleSync()
        }
    }

    @Test
    fun aStoredDayThatIsOverIsNotCalledToday() {
        page(AppRoute.Tab(AppTab.ACTIVITY), dashboard = dashboardOfYesterday())
        await("the day by its date") { find("Sun, Sep 6 · Steps") }
        assertNull(find("Today · Steps"))
        press("Log")
        assertEquals(today, await("the day to log on") { logged.firstOrNull() })
    }

    @Test
    fun aDayThatIsOverPickedInTheCalendarStaysThatDay() {
        page(AppRoute.Tab(AppTab.ACTIVITY), dashboard = dashboardOfYesterday()) { path ->
            if (path.startsWith("glance/calendar")) calendarOf(today) else full(path)
        }
        await("the day by its date") { find("Sun, Sep 6 · Steps") }
        press("Pick a date")
        pickInCalendar("September 6")
        instrumentation.runOnMainSync { heard = "2026-09-07" }
        await("the same day, now a past one") { find("Sun, Sep 6 · Steps") }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        press("Log")
        assertEquals(today, await("the day to log on") { logged.firstOrNull() })
    }

    @Test
    fun todaysStepsNeverStandBesideAnEarlierDaysDistance() {
        page(day(saturday))
        await("yesterday's distance") { find("7.4\u00a0km") }
        val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
        await("it on disk") { store.load(Owner("http://127.0.0.1:9", "p1"), PageKey("activity/day/$saturday")) }
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
        page(AppRoute.Tab(AppTab.ACTIVITY), stored = true) { path ->
            if (path.startsWith("activity/day/")) throw IOException("no route") else full(path)
        }
        await("today") { find("Today · Steps") }
        await("that not all of it was reached") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNull(find("7.4\u00a0km"))
    }

    @Test
    fun aDayWithoutZonesLeavesThatCardOut() {
        page(AppRoute.Tab(AppTab.ACTIVITY))
        await("today") { find("Today · Steps") }
        await("the pace") { find("On your usual pace") }
        await("the second answer") { find("1.4\u00a0km") }
        assertNull(find("Active Zone Minutes"))
        assertNull(find("Above your usual"))
        press("All figures")
        assertEquals(AppRoute.Web("/activity", "Activity"), went())
    }

    @Test
    fun theBusiestDayOpensThatDay() {
        page(period(Span.DAYS_30))
        await("the month") { find("Steps a day") }
        press("Busiest day")
        await("that day") { find("Fri, Aug 21 · Steps") }
        assertTrue("the page stays where it is", opened.isEmpty())
    }

    @Test
    fun aBusiestDayThatIsOverStaysThatDay() {
        page(period(Span.DAYS_30), dashboard = dashboardOfYesterday()) { path ->
            if (path.startsWith("activity/period?")) JSONObject(answer("30days")).apply { getJSONObject("high").put("localDate", today) }.toString() else full(path)
        }
        press("Busiest day")
        await("that day") { find("Sun, Sep 6 · Steps") }
        instrumentation.runOnMainSync { heard = "2026-09-07" }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        press("Log")
        assertEquals(today, await("the day to log on") { logged.firstOrNull() })
    }

    @Test
    fun aSportOpensTheWebsitesActivityPage() {
        page(period(Span.DAYS_30))
        await("the month") { find("Steps a day") }
        await("VO2 max") { find("Steady") }
        press("Walking")
        assertEquals(AppRoute.Web("/activity?range=month", "Activity"), went())
    }

    @Test
    fun aServerThatIgnoresTheDayGetsTheWebsitesPage() {
        page(day(saturday)) { path -> if (path.startsWith("glance")) answer("glance-today") else full(path) }
        await("the website's page") { find("The website's page") }
        assertNull("the page's own title is gone too", find("30 days"))
    }

    @Test
    fun aDayWithNothingSaysSo() {
        page(day("2026-09-01"), refusal = """{"nearest":"$saturday"}""") { null }
        await("nothing") { find("Nothing was recorded on this day.") }
        assertNotNull("another span can still be chosen", button("30 days"))
    }

    /** Somebody new without any steps; [change] does the rest. */
    private fun withoutSteps(change: (JSONObject) -> Unit = {}) = JSONObject(answer("two-days-30days")).apply {
        getJSONObject("hero").put("value", JSONObject.NULL)
        put("high", JSONObject.NULL)
        change(this)
    }.toString()

    @Test
    fun aPeriodWithNothingSaysSo() {
        page(period(Span.DAYS_30)) { withoutSteps { it.put("figures", JSONArray()) } }
        await("nothing") { find("Nothing was recorded in this period.") }
    }

    @Test
    fun anEmptyCopyOfYesterdaysMonthSaysNothingAboutTodays() {
        store(PageKey("activity/period?range=30days&anchor=$saturday"), withoutSteps { it.put("figures", JSONArray()) })
        // Not named by the app, so the page reads the glance and the loader hears which day it is.
        page(period(Span.DAYS_30), stored = true, named = null) { path -> if (path == "glance") full(path) else throw IOException("no route") }
        await("that this month was never read") { find("This page needs a connection the first time you open it.") }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNull(find("Nothing was recorded in this period."))
    }

    @Test
    fun aPeriodWithOnlyADistanceShowsIt() {
        page(period(Span.DAYS_30)) { withoutSteps() }
        await("the distance") { find("4.6\u00a0km") }
        assertNotNull(find("per day"))
        assertNull(find("Nothing was recorded in this period."))
        press("Distance")
        assertEquals(AppRoute.Chart(PageKey("activity/period?range=30days&anchor=$today"), "distance", Span.DAYS_30), went())
        press("All figures")
        assertEquals(AppRoute.Web("/activity?range=month", "Activity"), went())
    }

    @Test
    fun aPeriodWithOnlyFloorsShowsThem() {
        page(period(Span.DAYS_30)) {
            withoutSteps {
                it.getJSONArray("figures").getJSONObject(0).put("metric", "floors").put("unit", "count").put("value", 12)
            }
        }
        await("the floors") { find("Floors") }
        assertNotNull(find("12"))
        press("Floors")
        assertEquals(AppRoute.Chart(PageKey("activity/period?range=30days&anchor=$today"), "floors", Span.DAYS_30), went())
    }

    @Test
    fun aPeriodWithOnlyWhatTheWebsiteShowsSaysWhere() {
        page(period(Span.DAYS_30)) {
            withoutSteps {
                it.put("figures", JSONArray())
                it.put("more", JSONArray("""[{"metric":"sedentary_minutes","value":540,"total":null}]"""))
            }
        }
        await("where they are") { find("All figures of this period are on the website.") }
        assertNull(find("Nothing was recorded in this period."))
        assertNotNull(button("All figures"))
    }

    /** [name] with nothing before today in the strip of the figure that [figure] finds. */
    private fun withoutEarlierDays(name: String, figure: JSONObject.() -> JSONObject): String = JSONObject(answer(name)).apply {
        val strip = figure().getJSONArray("strip")
        for (day in 0 until strip.length()) strip.getJSONObject(day).run { if (getString("localDate") != today) put("value", JSONObject.NULL) }
    }.toString()

    @Test
    fun aTileOpensNoChartWithoutAnEarlierDayOfItsOwn() {
        val steps = withoutEarlierDays("two-days-glance") { getJSONObject("day").getJSONObject("steps") }
        val distance = withoutEarlierDays("two-days-day") { getJSONObject("distance") }
        fun server(glance: String, day: String): (String) -> String? =
            { path -> if (path == "glance") glance else if (path.startsWith("activity/day/")) day else thin(path) }

        page(AppRoute.Tab(AppTab.ACTIVITY), server = server(steps, JSONObject(distance).put("stepsDays", JSONArray().put(today)).toString()))
        await("the second answer") { find("Distance") }
        assertNotNull(find("Today · Steps"))
        assertNull("the first day ever", button("Today · Steps"))
        assertNull(button("Distance"))
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()

        page(AppRoute.Tab(AppTab.ACTIVITY), server = server(answer("two-days-glance"), distance))
        await("the second answer") { find("Distance") }
        assertNotNull("yesterday has steps", button("Today · Steps"))
        assertNull("but no distance", button("Distance"))
    }

    @Test
    fun aDayBarelyWornOpensNoEmptyChartOfItsSteps() {
        page(day(saturday)) { path ->
            if (path.startsWith("activity/day/")) JSONObject(answer("day-saturday")).put("stepsDays", JSONArray()).toString() else full(path)
        }
        await("the second answer") { find("Active Zone Minutes") }
        assertNotNull(find("Sat, Sep 5 · Steps"))
        assertNull(button("Sat, Sep 5 · Steps"))
        assertNotNull("the distance has its days", button("Distance"))
    }

    @Test
    fun aTileWithoutAPointToDrawIsNoButton() {
        page(period(Span.MONTHS_12)) {
            JSONObject(answer("12months")).apply {
                val figures = getJSONArray("figures")
                val active = (0 until figures.length()).map(figures::getJSONObject).first { it.getString("metric") == "active_minutes" }
                val weeks = active.getJSONArray("weekly")
                for (week in 0 until weeks.length()) weeks.getJSONObject(week).put("value", JSONObject.NULL)
            }.toString()
        }
        await("the tile") { find("Active") }
        assertNotNull("the steps still open theirs", button("Steps a day"))
        assertNull(button("Active"))
    }

    @Test
    fun withoutAConnectionThePageSaysWhatItNeeds() {
        page(day(saturday)) { throw IOException("no route") }
        await("the sentence") { find("This page needs a connection the first time you open it.") }
    }

    @Test
    fun theLargeChartIsThisPagesOwnFigure() {
        page(AppRoute.Chart(PageKey("activity/period?range=30days&anchor=$today"), "distance", Span.DAYS_30))
        await("the last day") { find("Sat, Sep 5") }
        await("its distance") { find("7.4\u00a0km") }
        assertNotNull(find("Distance"))
        press("Open this day")
        assertEquals(day(saturday), went())
    }

    @Test
    fun theLargeChartOpensATodayThatIsOverByItsDate() {
        val chart = AppRoute.Chart(PageKey("activity/period?range=30days&anchor=$saturday"), "distance", Span.DAYS_30)
        page(chart, named = saturday)
        press("Open this day")
        assertEquals("the page goes along with today", day(null), went())
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
        page(chart, named = saturday, dashboard = dashboardOfYesterday())
        press("Open this day")
        assertEquals("the chosen day stays", day(saturday), went())
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
        page(chart, named = null)
        press("Open this day")
        assertEquals("nobody has said yet which day it is", day(saturday), went())
    }

    @Test
    fun aPageIsAboutOneScreen() {
        for (route in listOf(day(saturday), period(Span.DAYS_30), period(Span.MONTHS_12))) {
            page(route)
            if (route == day(saturday)) await("the second answer") { find("Active Zone Minutes") }
            await("the end of $route") { button("All figures") ?: null.also { scrollOn() } }
            // 1.3 times a screen of 892 dp.
            assertTrue("$route is ${wholeHeight()} dp tall", wholeHeight() <= 892 * 1.3f)
            instrumentation.runOnMainSync { activity?.finish() }
        }
    }

    @Test
    fun everyPageIsReadableAtEverySizeInBothLanguages() {
        val pages = listOf<Triple<String, AppRoute, (String) -> String?>>(
            Triple("day", day(saturday), ::full),
            Triple("today", AppRoute.Tab(AppTab.ACTIVITY), ::full),
            Triple("7days", period(Span.DAYS_7), ::full),
            Triple("30days", period(Span.DAYS_30), ::full),
            Triple("12months", period(Span.MONTHS_12), ::full),
            Triple("chart", AppRoute.Chart(PageKey("activity/period?range=30days&anchor=$today"), "active_minutes", Span.DAYS_30), ::full),
            Triple("thin-day", day(saturday), ::thin),
            Triple("thin-12months", period(Span.MONTHS_12), ::thin),
        )
        val wrong = mutableListOf<String>()
        for ((language, letters) in listOf("en" to 1f, "nl" to 2f)) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for ((name, route, server) in pages) {
                    page(route, language, letters, server = server)
                    val figure = Regex("[\\d.,]+(\u00a0\\S+)?")
                    await("the figures of $name") { nodes().firstOrNull { it.text?.toString()?.let(figure::matches) == true } }
                    val picture = "activity-$name-$theme-$language-${letters.toInt()}"
                    wrong += faultsOnScreen().map { "$picture: $it" }
                    picture(picture)
                    var part = 2
                    while (scrollOn()) picture("$picture-${part++}")
                    instrumentation.runOnMainSync { activity?.finish() }
                    instrumentation.waitForIdleSync()
                }
            }
        }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
    }
}
