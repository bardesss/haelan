package com.haelan.android.weight

import android.graphics.Color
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

/** Weight on a real Android, with the answers the server really gives (apps/server/test/android-weight-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class WeightTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "weight-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null

    /** The day the app knows, which it can learn while the page is open. */
    private var day by mutableStateOf<String?>(null)

    /** What the page asked for, and what it opened. */
    private val asked = CopyOnWriteArrayList<String>()
    private val opened = CopyOnWriteArrayList<AppRoute>()

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open("weight/$name").bufferedReader().use { it.readText() }

    private val month by lazy { fixture("30days.json") }
    private val year by lazy { fixture("12months.json") }

    private fun server(vararg pages: Pair<String, String>): (String) -> InstanceClient.Outcome<InstanceClient.Reply> = { path ->
        val body = pages.toMap()[path]
        if (body != null) InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap())) else refused("not_found")
    }

    private fun refused(code: String) =
        InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, """{"error":{"code":"$code","message":"none"}}"""))

    private fun path(span: Span) = weightKey(span, TODAY).path

    private val full = server(path(Span.DAYS_30) to month, path(Span.DAYS_90) to month, path(Span.MONTHS_12) to year)

    /** The page of [route] in the app's own frame, as [answer] fills it. */
    private fun weight(
        answer: (String) -> InstanceClient.Outcome<InstanceClient.Reply> = full,
        route: AppRoute = AppRoute.Weight,
        language: String = "en",
        fontScale: Float = 1f,
        today: String? = TODAY,
        glance: PageState<Glance> = PageState(null, null, reachable = true, loading = false, problem = null),
    ) {
        loader?.close()
        asked.clear()
        opened.clear()
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            path.removePrefix("/api/v1/p/p1/").let { asked += it; answer(it) }
        })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        day = today
        fun context() = PageContext(
            loader = reads, nav = { opened += it }, back = {}, today = day, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = {}, website = { Text("The website's page") }, signedOut = {}, glance = glance,
        )
        show(language, fontScale) { Framed(route, context()) }
    }

    @Composable
    private fun Framed(route: AppRoute, context: PageContext) =
        AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) { checkNotNull(pageFor(route)).content(route, context) }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun press(text: String) {
        val button = await(text) { nodes().firstOrNull { node -> (node.isClickable || node.isSelected) && node.within().any { it.text?.toString() == text } } }
        assertTrue(button.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    private fun chart(starts: String): AccessibilityNodeInfo = await("a chart of $starts") {
        nodes().firstOrNull { it.contentDescription?.startsWith(starts) == true }
    }

    @Test
    fun theLast30DaysAreAskedByTheServersToday() {
        weight(server("glance" to """{"today":"$TODAY"}""", path(Span.DAYS_30) to month), today = null)
        await("the weight") { find("Smoothed weight") }
        assertEquals(listOf(path(Span.DAYS_30)), asked.filter { it.startsWith("weight") })
    }

    @Test
    fun anEmptyCopyOfADayThatIsOverSaysNothingAboutTheNewOne() {
        val yesterday = System.currentTimeMillis() - 26 * 3_600_000L
        store.save(owner, weightKey(Span.DAYS_30, TODAY), PageStore.Kept(fixture("nothing.json"), null, yesterday))
        weight({ InstanceClient.Outcome.Failed(IOException("no route")) }, glance = PageState(null, yesterday, reachable = false, loading = false, problem = null))
        await("that it needs a connection") { find("This page needs a connection the first time you open it.") }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertNull(find("No weight yet"))
    }

    @Test
    fun theWeightHasItsDirectionAndItsParts() {
        weight()
        await("the weight") { find("Smoothed weight") }
        val texts = nodes().mapNotNull { it.text?.toString() }
        for (text in listOf("84.1\u00A0kg", "Going down: 0.3\u00A0kg in 30 days", "Body fat", "20.6\u00A0%", "Lean mass", "65.9\u00A0kg", "Bone mass", "Steady")) {
            assertTrue("$text in $texts", text in texts)
        }
        chart("Weight, Jul 23 to Aug 20, lowest 83.")
    }

    @Test
    fun allYearsHaveNoDirection() {
        weight()
        await("the weight") { find("Going down: 0.3\u00A0kg in 30 days") }
        press("All")
        await("what a point is") { find("Each point: a month's average") }
        chart("Weight, Aug 2024 to Aug 2026, lowest 84.1")
        assertNull("no direction", find("Going down: 0.3\u00A0kg in 30 days"))
        assertNull("nor of a part", find("Steady"))
        assertNotNull(find("84.1\u00A0kg"))
        assertEquals("the longest period has them", listOf(path(Span.DAYS_30), path(Span.MONTHS_12)), asked.toList())
        picture("weight-all")
        press("Lean mass")
        assertEquals(AppRoute.Chart(weightKey(Span.MONTHS_12, TODAY), "lean_mass", Span.MONTHS_12), await("the chart") { opened.firstOrNull() })
        press("12 months")
        await("the year") { find("Going down: 2.5\u00A0kg since Feb 3") }
        picture("weight-12-months")
    }

    @Test
    fun aFewMonthsAreNamedAsMonths() {
        val body = JSONObject(year)
        body.put("months", JSONArray(List(8) { JSONObject().put("month", "2026-0${it + 1}").put("mean", 84_000 + it * 100).put("readings", 3) }))
        weight(server(path(Span.DAYS_30) to month, path(Span.MONTHS_12) to body.toString()))
        press("All")
        chart("Weight, Jan 2026 to Aug 2026")
        assertNotNull(find("Each point: a month's average"))
        picture("weight-all-8-months")
    }

    @Test
    fun aFirstWeighInHasItsDate() {
        val body = JSONObject(fixture("two-days-12months.json"))
        val figure = body.getJSONObject("weight")
        figure.put("points", JSONArray().put(figure.getJSONArray("points").getJSONObject(1)))
        weight(server(path(Span.DAYS_30) to body.toString()))
        chart("Weight, Aug 20, lowest")
        picture("weight-first")
    }

    @Test
    fun learningTheDayKeepsTheChosenSpan() {
        weight(server("glance" to """{"today":"$TODAY"}""", path(Span.DAYS_30) to month, path(Span.MONTHS_12) to year), today = null)
        await("the weight") { find("Smoothed weight") }
        press("12 months")
        await("the year") { find("Going down: 2.5\u00A0kg since Feb 3") }
        instrumentation.runOnMainSync { day = TODAY }
        instrumentation.waitForIdleSync()
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        await("still the year") { find("Going down: 2.5\u00A0kg since Feb 3") }
    }

    @Test
    fun aChartLeftOpenOvernightAsksForToday() {
        weight(route = AppRoute.Chart(weightKey(Span.DAYS_30, "2026-08-19"), "weight", Span.DAYS_30))
        await("the last weigh-in") { find("Thu, Aug 20") }
        assertEquals(listOf(path(Span.DAYS_30)), asked.toList())
    }

    @Test
    fun aPartOpensItsChart() {
        weight()
        press("Lean mass")
        assertEquals(AppRoute.Chart(weightKey(Span.DAYS_30, TODAY), "lean_mass", Span.DAYS_30), await("the chart") { opened.firstOrNull() })
        gone()

        weight(route = AppRoute.Chart(weightKey(Span.DAYS_30, TODAY), "lean_mass", Span.DAYS_30))
        await("the title") { find("Lean mass") }
        await("the last weigh-in") { find("Thu, Aug 20") }
        assertNotNull("the spans of Weight", find("90 days"))
        assertNull("and not those of other pages", find("7 days"))
        assertNull("no page of a day shows a weigh-in", find("Open this day"))
        picture("weight-chart")
    }

    @Test
    fun theWeighInsAndAllFiguresOpenTheWebsite() {
        weight()
        await("the weight") { find("Smoothed weight") }
        while (scrollOn()) Unit
        press("Weigh-ins")
        await("the weigh-ins") { opened.firstOrNull() }
        press("All figures")
        await("the figures") { opened.getOrNull(1) }
        assertEquals(listOf(AppRoute.Web("/weight", "Weight"), AppRoute.Web("/weight?range=month", "Weight")), opened.toList())
    }

    @Test
    fun somebodyWithoutAScaleReadsWhatFillsThePage() {
        weight(server(path(Span.DAYS_30) to fixture("nothing.json")))
        await("that there is none") { find("No weight yet") }
        assertNotNull(find("This page fills in once a scale, Google Health or the phone app sends your weight or body fat."))
        assertNull(find("All figures"))
        picture("weight-nothing")
    }

    @Test
    fun twoWeighInsOver12MonthsAreOneShortChart() {
        weight(server(path(Span.DAYS_30) to month, path(Span.MONTHS_12) to fixture("two-days-12months.json")))
        press("12 months")
        await("the reason") { find("Too few weigh-ins yet to say whether anything is changing") }
        chart("Weight, Aug 19 to Aug 20")
        assertNull(find("Body fat"))
        picture("weight-two-days")
    }

    @Test
    fun withoutAConnectionTheStoredWeightIsShown() {
        store.save(owner, weightKey(Span.DAYS_30, TODAY), PageStore.Kept(month, null, System.currentTimeMillis()))
        weight({ InstanceClient.Outcome.Failed(IOException("no route")) })
        await("the weight") { find("Smoothed weight") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("weight-offline")
    }

    @Test
    fun anOldServerOpensTheWebsitesPageInstead() {
        weight(server())
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", find("30 days"))
    }

    @Test
    fun nothingOnThePageIsGreenOrRed() {
        val verdicts = listOf(R.color.positive, R.color.negative)
        for (dark in listOf(false, true)) {
            dark(dark)
            for (route in listOf(AppRoute.Weight, AppRoute.Chart(weightKey(Span.DAYS_30, TODAY), "weight", Span.DAYS_30))) {
                weight(route = route)
                await("the page") { find("Weight") }
                chart("Weight, ")
                instrumentation.uiAutomation.waitForIdle(500, 10_000)
                val shot = checkNotNull(instrumentation.uiAutomation.takeScreenshot()).copy(android.graphics.Bitmap.Config.ARGB_8888, false)
                val pixels = IntArray(shot.width * shot.height).also { shot.getPixels(it, 0, shot.width, 0, 0, shot.width, shot.height) }
                for (color in verdicts) {
                    val verdict = checkNotNull(activity).getColor(color)
                    assertTrue("a verdict's colour with dark $dark on $route", pixels.none { near(it, verdict) })
                }
                gone()
            }
        }
    }

    private fun near(one: Int, other: Int): Boolean =
        listOf<(Int) -> Int>(Color::red, Color::green, Color::blue).all { kotlin.math.abs(it(one) - it(other)) <= 6 }

    @Test
    fun weightIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
                weight(language = language, fontScale = fontScale)
                await("the page") { find(if (language == "en") "Smoothed weight" else "Afgevlakt gewicht") }
                val name = "weight-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                if (fontScale == 1f && wholeHeight() > LONGEST) wrong += "$name: ${wholeHeight()} dp is longer than a page should be"
                var piece = 1
                do picture("$name-${piece++}") while (scrollOn())
                gone()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private companion object {
        const val TODAY = "2026-08-20"

        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
