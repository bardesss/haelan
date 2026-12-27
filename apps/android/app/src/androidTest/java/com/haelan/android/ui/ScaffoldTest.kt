package com.haelan.android.ui

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.ui.DrawnScreen
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageState.Problem
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate
import java.time.ZoneId

/** What a page says around its figures, and the page of one large chart. */
@RunWith(AndroidJUnit4::class)
class ScaffoldTest : DrawnScreen() {

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val here = PageState("figures", System.currentTimeMillis(), reachable = true, loading = false, problem = null)
    private val none = PageState<String>(null, null, reachable = true, loading = false, problem = null)

    private var state by mutableStateOf(here)
    private var refreshed = 0
    private var onRefresh: () -> Unit = {}

    private fun page(language: String = "en", letters: Float = 1f, onLog: (() -> Unit)? = null) = show(language, letters) {
        PageScaffold("Sleep", tab = true, state, { refreshed++; onRefresh() }, onBack = null, onLog, zone, Modifier.fillMaxSize().systemBarsPadding()) {
            Tile("Asleep", FigureText("7h\u00a011m"))
        }
    }

    private fun button(name: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> node.isClickable && node.within().any { it.contentDescription?.toString() == name || it.text?.toString() == name } }

    @Test
    fun thePlusIsThereOnlyWhenThereIsSomethingToLog() {
        page()
        await("the page") { find("Asleep") }
        assertNull(button("Log"))
        instrumentation.runOnMainSync { activity?.finish() }

        var logged = 0
        page(onLog = { logged++ })
        assertTrue(await("the +") { button("Log") }.performAction(AccessibilityAction.ACTION_CLICK.id))
        await("the panel") { (logged == 1).takeIf { it } }
    }

    @Test
    fun theLastRowIsAsWideAsTheCardsWithoutThePlus() {
        fun row(onLog: (() -> Unit)?): Rect {
            show("en") {
                PageScaffold("Sleep", tab = true, state, {}, onBack = null, onLog, zone, Modifier.fillMaxSize().systemBarsPadding()) { AllFigures({}) }
            }
            return await("the row") { button("All figures") }.bounds().also {
                instrumentation.runOnMainSync { activity?.finish() }
                instrumentation.waitForIdleSync()
            }
        }
        val screen = instrumentation.targetContext.resources.displayMetrics
        val whole = row(onLog = null)
        assertEquals("as far from either side", whole.left.toFloat(), (screen.widthPixels - whole.right).toFloat(), 2f)
        assertEquals("the + stands beside it", 72 * screen.density, (whole.right - row(onLog = {}).right).toFloat(), 2f)
    }

    @Test
    fun aPageSaysWhatIsWrongWithIt() {
        page()
        await("the figures") { find("Asleep") }
        assertNull(button("Try again"))

        state = here.copy(reachable = false)
        await("the offline line") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        assertNotNull("the figures stay", find("Asleep"))

        state = here.copy(problem = Problem.Refused("Ask for fewer days"))
        await("the refusal") { find("Ask for fewer days") }
        assertNotNull(find("Asleep"))

        state = here.copy(problem = Problem.ServerTooOld)
        await("the old server over old figures") { find("This page needs a newer version of your server.") }
        assertNotNull(find("Asleep"))

        state = none.copy(problem = Problem.Refused("Ask for fewer days"))
        await("the refusal instead of figures") { find("Ask for fewer days") }
        state = none.copy(problem = Problem.Refused("Ask for fewer days"), reachable = false)
        await("no connection after a refusal") { find("This page needs a connection the first time you open it.") }

        state = none.copy(reachable = false)
        await("the first time without a connection") { find("This page needs a connection the first time you open it.") }
        assertNull(find("Asleep"))
        val before = refreshed
        assertTrue(await("a way to ask again") { button("Try again") }.performAction(AccessibilityAction.ACTION_CLICK.id))
        await("the question") { (refreshed == before + 1).takeIf { it } }

        state = none.copy(problem = Problem.Nothing)
        await("nothing") { find("Nothing here yet") }
        assertNull("asking again brings nothing", button("Try again"))

        state = none.copy(problem = Problem.ServerTooOld)
        await("the old server") { find("This page needs a newer version of your server.") }

        state = none.copy(loading = true)
        await("the heart") { nodes().firstOrNull { it.contentDescription?.toString() == "Loading" } }
        assertNull(find("This page needs a newer version of your server."))
    }

    @Test
    fun pullingAPageAsksAgainUntilThereIsAnAnswer() {
        fun loading() = nodes().firstOrNull { "Loading" in listOf(it.contentDescription?.toString(), it.text?.toString()) }
        onRefresh = { state = here.copy(loading = true) }
        page()
        await("the page") { find("Asleep") }
        val screen = instrumentation.targetContext.resources.displayMetrics
        swipe(screen.widthPixels / 2 to screen.heightPixels * 2 / 5, screen.widthPixels / 2 to screen.heightPixels * 9 / 10, 500)
        await("the question") { (refreshed == 1).takeIf { it } }
        await("the heart") { loading() }
        state = here
        await("the heart to stop") { (loading() == null).takeIf { it } }
    }

    private fun day(back: Int) = LocalDate.parse("2026-09-06").minusDays(back.toLong()).toString()

    private val chart = ChartData(
        "Asleep", "sleep_asleep_minutes", "minutes", 0,
        (0 until 30).map { index ->
            val minutes = 380.0 + index * 47 % 150
            val (standing, judged) = when {
                minutes < 390 -> GlanceStanding.BELOW to GlanceJudgement.WORSE
                minutes > 490 -> GlanceStanding.ABOVE to GlanceJudgement.BETTER
                else -> GlanceStanding.WITHIN to null
            }
            day(29 - index).let { ChartPoint(it, it, if (index == 9) null else minutes, 390.0, 490.0, judged, standing) }
        },
        average = 451.0, zeroBased = false,
    )

    @Composable
    private fun Chart(data: ChartData, onOpenDay: (String) -> Unit = {}) =
        ChartScreen("Asleep", here.with(data), Span.DAYS_30, {}, {}, {}, onOpenDay, zone, Modifier.systemBarsPadding())

    private fun <T> PageState<*>.with(value: T) = PageState(value, fetchedAtMs, reachable, loading, problem)

    @Test
    fun theLargeChartOpensTheDayThatIsRead() {
        val opened = mutableListOf<String>()
        show("en") { Chart(chart) { opened += it } }
        await("the last night") { find("Sun, Sep 6") }
        val at = await("the chart") { nodes().firstOrNull { it.contentDescription?.startsWith("Asleep, ") == true } }.bounds()
        shell("input tap ${at.left + 2} ${at.centerY()}")
        await("the first night") { find("Sat, Aug 8") }
        val screen = instrumentation.targetContext.resources.displayMetrics
        swipe(screen.widthPixels / 2 to screen.heightPixels * 9 / 10, screen.widthPixels / 2 to screen.heightPixels / 2, 400)
        assertTrue(await("a way there") { button("Open this night") }.performAction(AccessibilityAction.ACTION_CLICK.id))
        await("the night") { opened.takeIf { it.isNotEmpty() } }
        assertEquals(listOf(day(29)), opened)
    }

    @Test
    fun aLargeChartWithoutReadingsSaysSo() {
        show("en") { Chart(chart.copy(points = chart.points.map { it.copy(value = null) }, average = null)) }
        await("nothing") { find("Nothing here yet") }
    }

    @Test
    fun picturesOfEveryState() {
        for (letters in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                val name = "$theme-$language-${letters.toInt()}"
                fun drawn(part: String) {
                    await(part) { nodes().firstOrNull { !it.text.isNullOrEmpty() } }
                    picture("$part-$name")
                    instrumentation.runOnMainSync { activity?.finish() }
                    instrumentation.waitForIdleSync()
                }
                show(language, letters) { Chart(chart) }
                drawn("chart-screen")
                state = here.copy(reachable = false)
                page(language, letters) {}
                drawn("page-offline")
                state = none.copy(reachable = false)
                page(language, letters) {}
                drawn("page-needs-connection")
            }
        }
        state = none.copy(loading = true)
        page()
        await("the heart") { nodes().firstOrNull { it.contentDescription?.toString() == "Loading" } }
        picture("page-loading")
    }
}
