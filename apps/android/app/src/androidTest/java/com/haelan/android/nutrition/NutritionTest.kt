package com.haelan.android.nutrition

import android.graphics.Bitmap
import android.graphics.Color
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.R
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
import kotlin.math.abs

/** Nutrition on a real Android, with the answers the server really gives (apps/server/test/android-nutrition-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class NutritionTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "nutrition-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null
    private val opened = CopyOnWriteArrayList<AppRoute>()

    private val noRoute: (String) -> String? = { throw IOException("no route") }

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun answer(name: String) = instrumentation.context.assets.open("nutrition/$name.json").bufferedReader().use { it.readText() }

    /** Two years of food. Every day but today and Thursday is the same Saturday under its own date. */
    private fun full(path: String): String? = when {
        path.startsWith("nutrition/period?") -> answer(path.substringAfter("range=").substringBefore('&'))
        path == "nutrition/day/$TODAY" -> answer("day-today")
        path == "nutrition/day/2026-09-03" -> answer("day-thursday")
        path.startsWith("nutrition/day/") -> answer("day-saturday").replace("\"localDate\":\"$SATURDAY\"", "\"localDate\":\"${path.takeLast(10)}\"")
        else -> null
    }

    /** Somebody who started yesterday. */
    private fun thin(path: String): String? = when {
        path.startsWith("nutrition/period?range=12months") -> answer("two-days-12months")
        path.startsWith("nutrition/period?") -> answer("two-days-7days")
        path == "nutrition/day/$TODAY" -> answer("nothing-saturday").replace(SATURDAY, TODAY)
        path.startsWith("nutrition/day/") -> answer("two-days-saturday")
        else -> null
    }

    private fun drinksOnly(path: String): String? = when {
        path.startsWith("nutrition/period?") -> answer("drinks-7days")
        path.startsWith("nutrition/day/") -> answer("drinks-saturday").replace(SATURDAY, path.takeLast(10))
        else -> null
    }

    private fun nutrition(
        server: (String) -> String? = ::full, route: AppRoute = AppRoute.Nutrition, language: String = "en", letters: Float = 1f,
        today: String? = TODAY, dashboard: PageState<Glance> = PageState(null, null, reachable = true, loading = false, problem = null),
    ) {
        loader?.close()
        opened.clear()
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            try {
                val body = server(path.removePrefix("/api/v1/p/p1/"))
                if (body != null) InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))
                else InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, """{"error":{"code":"not_found","message":"none"}}"""))
            } catch (e: IOException) {
                InstanceClient.Outcome.Failed(e)
            }
        })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        val context = PageContext(
            loader = reads, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = {}, website = { Text("The website's page") }, signedOut = {}, glance = dashboard,
        )
        val page = checkNotNull(pageFor(route)) { "no page for $route" }
        show(language, letters) { AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) { page.content(route, context) } }
    }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun button(text: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> (node.isClickable || node.isSelected) && node.within().any { it.text?.toString() == text } }

    /** Presses what holds [text], further down the page if it has to. */
    private fun press(text: String) {
        val node = await("\"$text\"") { button(text) ?: null.also { scrollOn() } }
        assertTrue("\"$text\" can be pressed", node.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    /** From today to yesterday, as a finger does it. */
    private fun dayBefore() {
        // A finger that comes before the page is there moves nothing.
        await("today's own page") { nodes().firstOrNull { it.text?.startsWith("Today · ") == true || it.text?.startsWith("Vandaag · ") == true } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        val screen = instrumentation.targetContext.resources.displayMetrics
        val y = screen.heightPixels / 2
        shell("input swipe ${screen.widthPixels / 5} $y ${screen.widthPixels * 4 / 5} $y 200")
        await("the day before") { nodes().firstOrNull { it.text?.contains("5 sep · ") == true || it.text?.contains("Sep 5 · ") == true } }
        // Until the page has come to rest.
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
    }

    private fun went(): AppRoute = await("another page") { opened.firstOrNull() }.also { opened.clear() }

    private fun chart(route: AppRoute = AppRoute.Chart(nutritionKey(Span.DAYS_30, TODAY), "nutrition", Span.DAYS_30)) = route

    @Test
    fun aWeekHasItsAverageAndWhatEachBarIs() {
        nutrition()
        await("the calories") { find("Calories a day") }
        for (text in listOf("2,280\u00a0kcal", "Above your usual · 5 logged days", "Protein", "96\u00a0g · 19\u00a0%")) await(text) { find(text) }
        await("what the bars are") { find("Striped: partly logged, not counted\nOutlined: today so far, 480\u00a0kcal") }
        await("the chart") { nodes().firstOrNull { it.contentDescription?.startsWith("Calories, Aug 31 to Sep 5, lowest 2,070") == true } }
        press("2,280\u00a0kcal")
        assertEquals(AppRoute.Chart(nutritionKey(Span.DAYS_7, TODAY), "nutrition", Span.DAYS_7), went())
        press("1.4\u00a0L")
        assertEquals(AppRoute.Chart(nutritionKey(Span.DAYS_7, TODAY), "hydration", Span.DAYS_7), went())
        assertNotNull(find("on 5 of 6 days"))
        assertNotNull(find("2,460\u00a0kcal"))
        press("All figures")
        assertEquals(AppRoute.Web("/nutrition?range=week", "Nutrition"), went())
    }

    @Test
    fun todaySaysSoFar() {
        nutrition()
        press("Day")
        await("today") { find("Today · Calories") }
        await("that it is not over") { find("So far") }
        press("All figures")
        assertEquals(AppRoute.Web("/nutrition?range=week", "Nutrition"), went())
    }

    @Test
    fun aSwipeBackIsTheDayBeforeWithItsMealsAndDrinks() {
        nutrition()
        press("Day")
        await("today") { find("Today · Calories") }
        dayBefore()
        for (text in listOf("Above your usual", "2,410\u00a0kcal", "Breakfast", "Oats, Banana, Milk", "No meal given", "Food without a name", "6 entries", "1.8\u00a0L")) {
            await(text) { find(text) ?: null.also { scrollOn() } }
        }
        press("All figures")
        assertEquals(AppRoute.Web("/nutrition?range=week&on=$SATURDAY", "Nutrition"), went())
    }

    @Test
    fun drinksOnlyHasNoCaloriesCard() {
        nutrition(::drinksOnly)
        await("the drinks") { find("Drinks a day") }
        await("their bars") { nodes().firstOrNull { it.contentDescription?.startsWith("Drinks, ") == true } }
        assertNull(find("Calories a day"))
        picture("nutrition-drinks-only")
    }

    @Test
    fun aPastPeriodOfDrinksAloneHasItsDates() {
        nutrition({ path ->
            drinksOnly(path)?.replace("\"today\":\"$TODAY\"", "\"today\":\"2026-09-20\"")
        }, today = "2026-09-20")
        await("the dates of what is shown") { find("Aug 31 – Sep 6") }
    }

    @Test
    fun excludedDrinksSaySoUnderTheirOwnName() {
        nutrition({ path ->
            if (path.startsWith("nutrition/period")) JSONObject(answer("drinks-7days")).apply {
                getJSONObject("drinks").getJSONObject("figure").put("value", JSONObject.NULL)
            }.toString() else null
        })
        await("the reason") { find("Every drink you logged is excluded, so there is no average") }
        assertNotNull(find("Drinks a day"))
        assertNull(find("Calories a day"))
    }

    @Test
    fun aDayOrWeekWithOnlyExcludedDrinksIsNotCalledEmpty() {
        nutrition({
            if (it.startsWith("nutrition/period")) answer("nothing-7days").replace("\"drinksToday\":null", "\"drinksToday\":{\"milliliters\":null}")
            else JSONObject(answer("drinks-saturday")).put("drinksMilliliters", JSONObject.NULL).toString()
        })
        await("the week") { find("Nothing logged that counts.") }
        press("Day")
        await("the day") { if (find("7 days") != null && button("Day")?.isSelected == true) find("Nothing logged that counts.") else null }
    }

    @Test
    fun anEmptyWeekOfSomebodyWhoLoggedBeforeIsNotANewStart() {
        nutrition({ if (it.startsWith("nutrition/period")) answer("nothing-7days").replace("\"lastLogged\":null", "\"lastLogged\":\"2026-08-20\"") else null })
        await("that the week is empty") { find("Nothing was logged.") }
    }

    @Test
    fun aWeekWithoutAnAverageSaysWhy() {
        nutrition({ path ->
            if (path.startsWith("nutrition/period")) JSONObject(answer("two-days-7days")).apply {
                put("drinks", JSONObject.NULL).getJSONArray("log").remove(1)
                val figure = getJSONObject("calories").put("loggedDays", 0).getJSONObject("figure").put("value", JSONObject.NULL)
                figure.getJSONArray("daily").getJSONObject(5).put("value", JSONObject.NULL)
            }.toString() else full(path)
        })
        await("why") { find("No finished day yet") }
        await("today in words") { find("Outlined: today so far, 480\u00a0kcal") }
        picture("nutrition-first-day")
    }

    @Test
    fun anExcludedDaySaysSoInsteadOfATotal() {
        nutrition({ if (it.startsWith("nutrition/day")) JSONObject(answer("day-saturday")).put("state", "excluded").toString() else full(it) })
        press("Day")
        await("that it is excluded") { find("The food of this day is excluded, so the averages leave it out.") }
        assertNull(find("2,410\u00a0kcal"))
        picture("nutrition-excluded-day")
    }

    @Test
    fun somebodyNewReadsThatThereIsNothingYet() {
        nutrition({ if (it.startsWith("nutrition/period")) answer("nothing-7days") else null })
        await("that there is nothing") { find("No food or drinks yet") }
        assertNotNull("another span can still be chosen", button("30 days"))
    }

    @Test
    fun aDayWithNothingSaysSo() {
        nutrition(::thin)
        press("Day")
        await("nothing") { find("Nothing was logged.") }
    }

    @Test
    fun todayIsAskedWhenTheAppDoesNotKnowItYet() {
        val glance = instrumentation.context.assets.open("activity/glance-today.json").bufferedReader().use { it.readText() }
        nutrition({ if (it == "glance") glance else full(it) }, today = null)
        await("the week that ends on it") { find("2,280\u00a0kcal") }
        await("without its dates, as it ends today") { find("Calories a day") }
    }

    @Test
    fun withoutAConnectionTheStoredWeekIsShown() {
        store.save(owner, nutritionKey(Span.DAYS_7, TODAY), PageStore.Kept(answer("7days"), null, System.currentTimeMillis()))
        nutrition(noRoute)
        await("the calories") { find("2,280\u00a0kcal") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("nutrition-offline")
        press("30 days")
        await("what was never opened") { find("This page needs a connection the first time you open it.") }
    }

    @Test
    fun aStoredDayThatIsOverIsNotCalledToday() {
        val yesterday = System.currentTimeMillis() - 24 * 3_600_000L
        nutrition(dashboard = PageState(null, yesterday, reachable = false, loading = false, problem = null))
        await("the week by its dates") { find("Aug 31 – Sep 6 · Calories a day") }
        await("the outlined bar by its date") { find("Striped: partly logged, not counted\nOutlined: Sun, Sep 6 so far, 480\u00a0kcal") }
        press("Day")
        await("the day by its date") { find("Sun, Sep 6 · Calories") }
        assertNull(find("Today · Calories"))
        press("All figures")
        assertEquals(AppRoute.Web("/nutrition?range=week&on=$TODAY", "Nutrition"), went())
    }

    @Test
    fun anEmptyCopyOfYesterdaySaysNothingAboutToday() {
        store.save(owner, nutritionDayKey(SATURDAY), PageStore.Kept(answer("nothing-saturday"), null, System.currentTimeMillis()))
        val glance = instrumentation.context.assets.open("activity/glance-today.json").bufferedReader().use { it.readText() }
        store.save(owner, PageKey.GLANCE, PageStore.Kept(glance, null, System.currentTimeMillis()))
        nutrition(noRoute, today = null)
        press("Day")
        await("that it was never read") { if (button("Day")?.isSelected == true) find("This page needs a connection the first time you open it.") else null }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNull(find("Nothing was logged."))
    }

    @Test
    fun anOldServerOpensTheWebsitesPageInstead() {
        nutrition({ null })
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", find("30 days"))
    }

    @Test
    fun theLargeChartIsThisPagesOwnFigure() {
        nutrition(route = AppRoute.Chart(nutritionKey(Span.DAYS_30, TODAY), "hydration", Span.DAYS_30))
        await("the last finished day") { find("Sat, Sep 5") }
        assertNotNull(find("Drinks"))
        assertNotNull(find("1.8\u00a0L"))
        assertNull("there is no route to a day", find("Open this day"))
    }

    @Test
    fun nothingOnThePageIsGreenOrRed() {
        val verdicts = listOf(R.color.positive, R.color.negative)
        for (dark in listOf(false, true)) {
            dark(dark)
            for (page in listOf("7 days", "Day", "chart")) {
                // Even if a server judged food.
                nutrition({ path -> full(path)?.replace("\"judged\":null", "\"judged\":\"worse\"") }, route = if (page == "chart") chart() else AppRoute.Nutrition)
                if (page == "Day") press("Day")
                await("the figures of $page") { nodes().firstOrNull { it.text?.endsWith("kcal") == true } }
                instrumentation.uiAutomation.waitForIdle(500, 10_000)
                val shot = checkNotNull(instrumentation.uiAutomation.takeScreenshot()).copy(Bitmap.Config.ARGB_8888, false)
                val pixels = IntArray(shot.width * shot.height).also { shot.getPixels(it, 0, shot.width, 0, 0, shot.width, shot.height) }
                for (color in verdicts) {
                    val verdict = checkNotNull(activity).getColor(color)
                    assertTrue("a verdict's colour with dark $dark on $page", pixels.none { near(it, verdict) })
                }
                gone()
            }
        }
    }

    private fun near(one: Int, other: Int): Boolean =
        listOf<(Int) -> Int>(Color::red, Color::green, Color::blue).all { abs(it(one) - it(other)) <= 6 }

    @Test
    fun everyPageIsReadableAtEverySizeInBothLanguages() {
        class Shown(val name: String, val pick: Pair<String, String>?, val route: AppRoute, val server: (String) -> String?, val back: Boolean = false)
        val pages = listOf(
            Shown("7days", null, AppRoute.Nutrition, ::full),
            Shown("30days", "30 days" to "30 dagen", AppRoute.Nutrition, ::full),
            Shown("12months", "12 months" to "12 maanden", AppRoute.Nutrition, ::full),
            Shown("today", "Day" to "Dag", AppRoute.Nutrition, ::full),
            Shown("day", "Day" to "Dag", AppRoute.Nutrition, ::full, back = true),
            Shown("chart", null, chart(), ::full),
            Shown("thin-7days", null, AppRoute.Nutrition, ::thin),
            Shown("thin-12months", "12 months" to "12 maanden", AppRoute.Nutrition, ::thin),
        )
        val wrong = mutableListOf<String>()
        for ((language, letters) in listOf("en" to 1f, "nl" to 2f)) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for (page in pages) {
                    nutrition(page.server, page.route, language, letters)
                    page.pick?.let { press(if (language == "en") it.first else it.second) }
                    if (page.back) dayBefore()
                    val name = "nutrition-${page.name}-$theme-$language-${letters.toInt()}"
                    // The last period or day is off the screen only once its successor has answered.
                    instrumentation.uiAutomation.waitForIdle(500, 10_000)
                    await("the figures of $name") { nodes().firstOrNull { it.text?.endsWith("kcal") == true } }
                    wrong += faultsOnScreen().map { "$name: $it" }
                    if (letters == 1f && wholeHeight() > LONGEST) wrong += "$name: ${wholeHeight()} dp is longer than a page should be"
                    picture(name)
                    var part = 2
                    while (scrollOn()) picture("$name-${part++}")
                    gone()
                }
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private companion object {
        const val TODAY = "2026-09-06"
        const val SATURDAY = "2026-09-05"

        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
