package com.haelan.android.ui

import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.ui.DrawnScreen
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.StackedPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate

/** The parts every page is made of, on a real Android: pictures of each, and what a finger and a screen reader do to them. */
@RunWith(AndroidJUnit4::class)
class PartsTest : DrawnScreen() {

    private fun day(back: Int) = LocalDate.parse(TODAY).minusDays(back.toLong()).toString()

    /** A week of sleep with one night missing, one judged worse and one better. */
    private val week = ChartData(
        "Asleep", "sleep_asleep_minutes", "minutes", 0,
        listOf(431.0, 402.0, 455.0, null, 318.0, 440.0, 512.0).mapIndexed { index, minutes ->
            val date = day(6 - index)
            val verdict = when {
                minutes == null -> null to null
                minutes < 390 -> GlanceStanding.BELOW to GlanceJudgement.WORSE
                minutes > 490 -> GlanceStanding.ABOVE to GlanceJudgement.BETTER
                else -> GlanceStanding.WITHIN to null
            }
            ChartPoint(date, date, minutes, 390.0, 490.0, verdict.second, verdict.first)
        },
        average = 426.0, zeroBased = false,
    )

    private val month = ChartData(
        "Steps", "steps", "count", 0,
        (0 until 30).map { index -> day(29 - index).let { ChartPoint(it, it, if (index == 11) null else 4200.0 + index * 1777 % 7300) } },
        average = 7712.0, zeroBased = true,
    )

    private val stages = (0 until 30).map { index ->
        day(29 - index).let { StackedPoint(it, it, if (index == 7) listOf(null, null, null, null) else listOf(60.0 + index % 5 * 8, 210.0 + index % 7 * 9, 80.0 + index % 3 * 14, 22.0)) }
    }

    @Composable
    private fun Parts(end: Boolean = false, content: @Composable ColumnScope.() -> Unit) = Column(
        Modifier
            .fillMaxSize()
            .background(colorResource(R.color.surface_page))
            .systemBarsPadding()
            .verticalScroll(rememberScrollState(if (end) Int.MAX_VALUE else 0))
            .padding(dimensionResource(R.dimen.space_4)),
        Arrangement.spacedBy(dimensionResource(R.dimen.space_3)),
        content = content,
    )

    /** The words of a page are the page's own, so the test has them in both languages. */
    private class Names(val asleep: String, val heart: String, val breathing: String, val efficiency: String, val bed: String, val below: String, val usual: String, val night: String)

    private val names = mapOf(
        "en" to Names("Asleep", "Resting heart rate", "Breathing", "Sleep efficiency", "In bed", "Below your usual", "within the usual range", "Night"),
        "nl" to Names("Geslapen", "Hartslag in rust", "Ademhaling", "Slaapefficiëntie", "In bed", "Onder je gebruikelijke bereik", "binnen het gebruikelijke bereik", "Nacht"),
    )

    @Composable
    private fun Figures(language: String, end: Boolean) = Parts(end) {
        val name = names.getValue(language)
        val text = rememberPartText()
        fun range(value: Double, low: Double, high: Double, judged: GlanceJudgement? = null) = RangeValues(value, low, high, judged, name.usual)
        SpanPicker(listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12), name.night, Span.DAY, {})
        Tile(
            name.asleep, text.figure("sleep_asleep_minutes", 318.0, "minutes", 0), detail = name.below, judged = GlanceJudgement.WORSE, large = true, onOpen = {},
            aside = { RangeBar(318.0, 390.0, 490.0, GlanceJudgement.WORSE, name.below) },
        )
        Tiles {
            Tile(name.heart, text.figure("daily_resting_heart_rate", 58.0, "bpm", 0)) { Bars(month.copy(points = month.points.takeLast(7)), 6, 32.dp) }
            Tile(name.breathing, text.figure("respiratory_rate", 13.6, "breaths_per_minute", 1), detail = name.usual)
        }
        FigureRows {
            FigureRow(name.efficiency, text.figure("sleep_efficiency", 94.0, "percent", 0), range(94.0, 84.0, 92.0, GlanceJudgement.BETTER), onOpen = {})
            FigureRow(name.heart, text.figure("daily_resting_heart_rate", 58.0, "bpm", 0), range(58.0, 55.0, 62.0))
            FigureRow(name.breathing, text.figure("respiratory_rate", 13.6, "breaths_per_minute", 1), range(13.6, 13.0, 14.8), onOpen = {})
            FigureRow(name.bed, FigureText("23:12"))
        }
        AllFigures({})
    }

    @Composable
    private fun Charts(language: String, end: Boolean) = Parts(end) {
        val name = names.getValue(language)
        PartCard {
            Text(name.asleep, color = colorResource(R.color.text_muted))
            LineChart(week, 4, 120.dp)
            ChartDates(week.points.map { it.from to it.to })
        }
        PartCard {
            Text(name.asleep, color = colorResource(R.color.text_muted))
            LineChart(week.copy(points = month.points, zeroBased = false), null, 90.dp)
            ChartDates(month.points.map { it.from to it.to })
        }
        PartCard {
            Bars(week.copy(zeroBased = true), 6, 80.dp)
            ChartDates(week.points.map { it.from to it.to })
        }
        PartCard {
            Bars(month, null, 60.dp)
            ChartDates(month.points.map { it.from to it.to })
        }
        PartCard {
            val colors = listOf(R.color.stage_deep, R.color.stage_light, R.color.stage_rem, R.color.stage_awake).map { colorResource(it) }
            StackedBars(name.asleep, stages, colors, 29, 100.dp)
            ChartDates(stages.map { it.from to it.to })
        }
    }

    @Test
    fun picturesOfEveryPart() {
        for (letters in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for (end in if (letters > 1f) listOf(false, true) else listOf(false)) {
                    val name = "$theme-$language-${letters.toInt()}${if (end) "-end" else ""}"
                    drawn("parts-figures-$name", language, letters) { Figures(language, end) }
                    drawn("parts-charts-$name", language, letters) { Charts(language, end) }
                }
            }
        }
    }

    private fun drawn(name: String, language: String, letters: Float, content: @Composable () -> Unit) {
        show(language, letters, content)
        await("something of $name") { nodes().firstOrNull { !it.text.isNullOrEmpty() } }
        picture(name)
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    @Test
    fun everyRangeBarSaysItsSentence() {
        show("en") {
            Parts {
                RangeBar(318.0, 390.0, 490.0, GlanceJudgement.WORSE, "Asleep is below your usual")
                FigureRows {
                    FigureRow("Efficiency", FigureText("94", "%"), RangeValues(94.0, 84.0, 92.0, null, "Efficiency is above your usual"), onOpen = {})
                    FigureRow("Breathing", FigureText("13.6"), RangeValues(13.6, 13.0, 14.8, null, "Breathing is within your usual"))
                    FigureRow("Bedtime", FigureText("23:12"), RangeValues(1392.0, null, null, null, "Bedtime has no usual"))
                }
            }
        }
        for (sentence in listOf("Asleep is below your usual", "Efficiency is above your usual", "Breathing is within your usual")) {
            await("\"$sentence\"") { said(sentence) }
        }
        assertNull("a bar without a range is not drawn", said("Bedtime has no usual"))
    }

    private fun said(sentence: String): AccessibilityNodeInfo? = nodes().firstOrNull { it.contentDescription?.toString() == sentence }

    @Test
    fun tilesStandUnderEachOtherWhenTheLettersAreLarge() {
        fun tiles(letters: Float, first: String, second: String): Pair<AccessibilityNodeInfo, AccessibilityNodeInfo> {
            show("en", letters) {
                Parts {
                    Tiles {
                        Tile(first, FigureText("58", "bpm"))
                        Tile(second, FigureText("86"), aside = { RangeBar(5.0, 0.0, 10.0, null, "usual") })
                    }
                }
            }
            val one = await(first) { find(first) }
            val other = await(second) { find(second) }
            instrumentation.runOnMainSync { activity?.finish() }
            return one to other
        }

        val (left, right) = tiles(1f, "Pulse", "Load")
        assertEquals("beside each other", left.bounds().top, right.bounds().top)
        assertTrue(left.bounds().right < right.bounds().left)
        val (top, under) = tiles(2f, "Heart", "Work")
        assertEquals("under each other", top.bounds().left, under.bounds().left)
        assertTrue(top.bounds().bottom < under.bounds().top)
        val (long, short) = tiles(1f, "Electroencephalographically", "Strain")
        assertEquals("a word too long for half the width", long.bounds().left, short.bounds().left)
    }

    @Test
    fun aTileWithoutAUsualRangeHasOnlyItsFigure() {
        show("en") {
            Parts {
                Tile("Asleep", FigureText("7h\u00a011m"), aside = { RangeBar(431.0, null, null, null, "no usual") })
                Tiles {
                    Tile("Pulse", FigureText("58", "bpm"), aside = { RangeBar(58.0, null, null, null, "no usual") })
                    Tile("Load", FigureText("86"))
                }
            }
        }
        for (label in listOf("Asleep", "Pulse", "Load")) await(label) { find(label) }
        assertNull(said("no usual"))
    }

    @Test
    fun aChartWithoutValuesIsNotThere() {
        val nothing = week.copy(title = "Nothing", points = week.points.map { it.copy(value = null) })
        show("en") {
            Parts {
                LineChart(nothing, 3, 100.dp) {}
                LineChart(nothing.copy(points = emptyList()), null, 100.dp)
                Bars(nothing, 3, 100.dp)
                StackedBars("Nothing", emptyList(), emptyList(), null, 100.dp)
                Text("After the charts")
                // One value is enough for each.
                LineChart(week.copy(title = "One line", points = week.points.take(1)), 0, 40.dp) {}
                Bars(week.copy(title = "One bar", points = week.points.take(1)), null, 40.dp)
            }
        }
        await("One line") { said("One line, Aug 31, lowest 7h\u00a011m, highest 7h\u00a011m") }
        await("One bar") { said("One bar, Aug 31, lowest 7h\u00a011m, highest 7h\u00a011m") }
        assertTrue(nodes().none { it.contentDescription?.startsWith("Nothing") == true })
    }

    private var anchor by mutableStateOf(TODAY)
    private var reading by mutableStateOf(6)

    /** A chart in a page that is swiped by the week, with a line of text to swipe it by. */
    private fun showWeeks() {
        show("en") {
            Column(Modifier.fillMaxSize().systemBarsPadding().background(colorResource(R.color.surface_page))) {
                WindowPager(anchor, TODAY, Span.DAYS_7, { anchor = it }) { end ->
                    Text("Week to $end", Modifier.fillMaxWidth().padding(vertical = 40.dp))
                    LineChart(week.copy(title = "Chart $end"), reading, 200.dp) { reading = it }
                }
            }
        }
        await("this week") { find("Week to $TODAY") }
    }

    private fun chart(end: String = TODAY) = await("the chart to $end") { nodes().firstOrNull { it.contentDescription?.startsWith("Chart $end") == true } }

    /** A finger over [node], from one share of its width to another. */
    private fun drag(node: AccessibilityNodeInfo, from: Float, to: Float) {
        val at = node.bounds()
        shell("input swipe ${(at.left + at.width() * from).toInt()} ${at.centerY()} ${(at.left + at.width() * to).toInt()} ${at.centerY()} 400")
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
    }

    @Test
    fun aFingerOnAChartReadsItAndLeavesThePageAlone() {
        showWeeks()
        drag(chart(), 0.9f, 0.02f)
        await("the first night") { (reading == 0).takeIf { it } }
        // To the right, where the page would go back a week.
        drag(chart(), 0.1f, 0.98f)
        await("the last night") { (reading == 6).takeIf { it } }
        assertEquals(TODAY, anchor)

        val at = chart().bounds()
        shell("input tap ${at.left + at.width() / 14} ${at.centerY()}")
        await("the first night") { (reading == 0).takeIf { it } }
        // The fourth night has no value: beside it is the third.
        shell("input tap ${at.left + at.width() * 13 / 28} ${at.centerY()}")
        await("the third night") { (reading == 2).takeIf { it } }
    }

    @Test
    fun aScreenReaderStepsThroughAChartAndOverAGap() {
        reading = 2
        showWeeks()
        assertEquals("Wed, Sep 2, 7h\u00a035m", chart().stateDescription.toString())
        assertTrue(chart().performAction(AccessibilityAction.ACTION_SCROLL_FORWARD.id))
        await("the fifth night") { (reading == 4).takeIf { it } }
        await("its words") { chart().takeIf { it.stateDescription.toString() == "Fri, Sep 4, 5h\u00a018m" } }
        assertTrue(chart().performAction(AccessibilityAction.ACTION_SCROLL_BACKWARD.id))
        await("the third night") { (reading == 2).takeIf { it } }
    }

    @Test
    fun aSwipeGoesOneWindowBackAndNeverPastToday() {
        showWeeks()
        drag(await("this week") { find("Week to $TODAY") }, 0.9f, 0.1f)
        assertEquals(TODAY, anchor)
        // One swipe back is a week back, so the swipe before it did not go on to an empty page.

        drag(await("this week") { find("Week to $TODAY") }, 0.1f, 0.9f)
        await("last week") { find("Week to 2026-08-30") }
        await("its date") { (anchor == "2026-08-30").takeIf { it } }

        // Back to where it started, as a button to today does.
        anchor = TODAY
        await("today, asked for") { find("Week to $TODAY")?.takeIf { it.isVisibleToUser } }

        // Another day from outside, as a calendar picks one: the next week is cut short by today.
        anchor = "2026-09-04"
        await("the week to the fourth") { find("Week to 2026-09-04")?.takeIf { it.isVisibleToUser } }
        drag(await("the fourth") { find("Week to 2026-09-04") }, 0.9f, 0.1f)
        await("today again") { (anchor == TODAY).takeIf { it } }
    }

    @Test
    fun aNewDayLeavesTheWindowOnScreenAsItWas() {
        var today by mutableStateOf(TODAY)
        anchor = "2026-08-30"
        show("en") {
            Column(Modifier.fillMaxSize().systemBarsPadding().background(colorResource(R.color.surface_page))) {
                Text("Today is $today")
                WindowPager(anchor, today, Span.DAYS_7, { anchor = it }) { end ->
                    val scroll = rememberScrollState()
                    Column(Modifier.fillMaxWidth().height(200.dp).verticalScroll(scroll)) {
                        Text("Week to $end, at ${scroll.value}", Modifier.fillMaxWidth().padding(vertical = 40.dp).height(600.dp))
                    }
                }
            }
        }
        fun week(end: String) = nodes().firstOrNull { it.isVisibleToUser && it.text?.startsWith("Week to $end") == true }
        val list = await("the page's own list") { nodes().firstOrNull { it.isScrollable && it.within().any { part -> part.text?.startsWith("Week to 2026-08-30") == true } && AccessibilityAction.ACTION_SCROLL_DOWN in it.actionList } }
        assertTrue(list.performAction(AccessibilityAction.ACTION_SCROLL_DOWN.id))
        await("scrolled") { week("2026-08-30")?.takeIf { !it.text.endsWith(" at 0") } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        val before = await("the week") { week("2026-08-30") }.text.toString()

        today = "2026-09-07"
        await("the new day") { find("Today is 2026-09-07") }
        assertEquals(before, await("the same week") { week("2026-08-30") }.text.toString())

        // The day that was added can be reached: a whole week, and then the one that ends today.
        drag(await("the week") { week("2026-08-30") }, 0.9f, 0.1f)
        await("the week after") { week("2026-09-06") }
        drag(await("the week after") { week("2026-09-06") }, 0.9f, 0.1f)
        await("the new day's own week") { week("2026-09-07") }
    }

    @Test
    fun aScreenReaderStepsBetweenTwoReadings() {
        reading = 1
        show("en") { Parts { LineChart(week.copy(title = "Chart $TODAY", points = week.points.takeLast(2)), reading, 100.dp) { reading = it } } }
        assertTrue(chart().performAction(AccessibilityAction.ACTION_SCROLL_BACKWARD.id))
        await("the one before") { (reading == 0).takeIf { it } }
        // The screen has to have heard of it before the next step.
        await("its place on the screen") { chart().takeIf { it.rangeInfo?.current == 0f } }
        assertTrue(chart().performAction(AccessibilityAction.ACTION_SCROLL_FORWARD.id))
        await("the last") { (reading == 1).takeIf { it } }
    }

    @Test
    fun aValueStaysClearOfItsBarWhenTheLettersAreLarge() {
        show("en", 2f) {
            Parts { FigureRows { FigureRow("Breathing", FigureText("13.6", "breaths/minute"), RangeValues(13.6, 13.0, 14.8, null, "within")) } }
        }
        val value = await("the value") { find("13.6\u00a0breaths/minute") }.bounds()
        val bar = await("the bar") { said("within") }.bounds()
        assertTrue("$bar is under $value", !Rect.intersects(bar, value))
    }

    @Test
    fun aSpanIsPicked() {
        var chosen by mutableStateOf(Span.DAY)
        val picked = mutableListOf<Span>()
        show("en") {
            Parts {
                SpanPicker(listOf(Span.DAY, Span.DAYS_7, Span.MONTHS_12), "Night", chosen, { picked += it; chosen = it })
            }
        }
        fun choice(text: String) = await(text) { nodes().firstOrNull { node -> node.isClickable && text in node.texts() || node.isSelected && text in node.texts() } }
        assertTrue("Night is the one that is on", choice("Night").isSelected)
        assertTrue(choice("7 days").performAction(AccessibilityAction.ACTION_CLICK.id))
        await("7 days to be on") { choice("7 days").takeIf { it.isSelected } }
        choice("7 days").performAction(AccessibilityAction.ACTION_CLICK.id)
        instrumentation.waitForIdleSync()
        assertEquals("the one that is on is not chosen again", listOf(Span.DAYS_7), picked)
    }

    private companion object {
        const val TODAY = "2026-09-06"
    }
}
