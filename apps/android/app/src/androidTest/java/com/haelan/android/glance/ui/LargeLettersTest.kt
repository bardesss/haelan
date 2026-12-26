package com.haelan.android.glance.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RectF
import android.text.StaticLayout
import android.text.TextPaint
import android.view.View
import android.view.ViewGroup
import android.view.inspector.WindowInspector
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.Hyphens
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.CalendarDay
import com.haelan.android.glance.CalendarMonth
import com.haelan.android.glance.CalendarSleep
import com.haelan.android.glance.CalendarSteps
import com.haelan.android.glance.CalendarUiState
import com.haelan.android.glance.DayLog
import com.haelan.android.glance.EditProblem
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceNav
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.GlanceUiState
import com.haelan.android.glance.LogSheetActions
import com.haelan.android.glance.LogSheetState
import com.haelan.android.glance.PresetEdit
import com.haelan.android.glance.SheetProblem
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.lang.reflect.Proxy
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * The whole overview, the calendar and the log panel at the phone's normal, larger and double letter
 * sizes, in both languages: no word is split over two lines without a hyphen, no text is cut off, and
 * no two texts lie over each other. Every page is saved as a picture before anything is judged.
 *
 * What a chart writes on its own canvas (a gauge's number, the ring's, a strip's usual) is not a
 * text the screen knows of, so that is for the pictures.
 */
@RunWith(AndroidJUnit4::class)
class LargeLettersTest : DrawnScreen() {

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val now = ZonedDateTime.of(2026, 8, 20, 11, 45, 0, 0, zone).toInstant().toEpochMilli()

    /** Today with everything on it: the strip's four kinds, a reading from another day, workouts with long names. */
    private val today: Glance = previewGlance.let { glance ->
        val run = glance.day.workouts.single()
        glance.copy(
            worthNoting = previewNotingAll,
            recovery = glance.recovery.copy(
                restingHeartRate = glance.recovery.restingHeartRate.copy(value = 104.0, standing = GlanceStanding.ABOVE),
                hrv = glance.recovery.hrv.copy(asOfDate = "2026-08-19"),
                respiratoryRate = glance.recovery.index.copy(metric = "respiratory_rate", value = 17.4, standing = GlanceStanding.ABOVE),
            ),
            day = glance.day.copy(
                steps = glance.day.steps.copy(value = 12345.0),
                workouts = listOf(
                    run,
                    run.copy(id = "body", summary = run.summary.copy(exerciseType = "BODY_WEIGHT", distanceMeters = null, paceSecondsPerKm = null)),
                    run.copy(id = "strength", summary = run.summary.copy(exerciseType = "FUNCTIONAL_STRENGTH_TRAINING"), excluded = true),
                ),
            ),
            log = DayLog(LogSheetState.SEED_KINDS, mood = 4, counts = mapOf("caffeine" to 2), note = null, today = "2026-08-20"),
        )
    }

    /** A finished day without a night: recovery has the page's width and its strip, no score, and no resting heart rate. */
    private val past: Glance = previewGlance.copy(
        sleep = null,
        finished = true,
        recovery = previewGlance.recovery.copy(
            index = previewGlance.recovery.index.copy(value = null, strip = previewGlance.day.steps.strip.map { it.copy(value = it.value?.div(200)) }),
            band = null,
            restingHeartRate = previewGlance.recovery.restingHeartRate.copy(value = null),
        ),
        nav = GlanceNav(previous = "2026-08-19", next = "2026-08-21"),
    )

    private val calendar = CalendarUiState(
        month = "2026-08", selected = "2026-08-19", today = "2026-08-20", firstDay = "2026-06-01",
        loaded = CalendarMonth(
            "2026-08", "2026-06-01",
            (1..20).map {
                CalendarDay(
                    "2026-08-%02d".format(it),
                    listOf(CalendarSleep.WITHIN, CalendarSleep.OUTSIDE, null)[it % 3],
                    listOf(CalendarSteps.REACHED, CalendarSteps.BELOW)[it % 2],
                )
            },
        ),
    )

    private val log = LogSheetState.open(
        "2026-08-12", "2026-08-20",
        DayLog(LogSheetState.SEED_KINDS, mood = 3, counts = mapOf("caffeine" to 2, "reading" to 1), note = null, today = "2026-08-20"),
    ).copy(moodProblem = SheetProblem.Unreachable)

    private val edit = log.copy(
        moodProblem = null,
        edit = PresetEdit(LogSheetState.SEED_KINDS.drop(5), draft = "", problem = EditProblem.Duplicate("reading")),
    )

    /** Every gesture of the log panel, going nowhere. */
    private val noActions = Proxy.newProxyInstance(
        LogSheetActions::class.java.classLoader, arrayOf(LogSheetActions::class.java),
    ) { proxy, method, args ->
        when (method.name) {
            "equals" -> proxy === args[0]
            "hashCode" -> 0
            else -> null
        }
    } as LogSheetActions

    @Composable
    private fun Page(glance: Glance, calendar: CalendarUiState? = null, log: LogSheetState? = null) = GlanceScreen(
        GlanceUiState(
            shownDay = if (glance.finished) glance.today else null,
            glance = glance, fetchedAtMs = now, reachable = true, loading = false, problem = null,
            today = "2026-08-20", confirmed = true,
        ),
        rememberCardText(zone),
        nowMs = now,
        onOpenSync = {},
        onOpenDay = {},
        onOpenPage = { _, _ -> },
        calendar = calendar,
        logSheet = log,
        logActions = noActions,
    )

    /** A text as it is laid out: its words, and where each of its lines is in its window. */
    private class Drawn(val layout: TextLayoutResult, val lines: List<RectF>, val scrolls: Boolean) {
        val text = layout.layoutInput.text.text
    }

    /** The windows on screen, the newest (a sheet) last, each as the semantics of what Compose drew in it. */
    private fun windows(): List<SemanticsNode> {
        fun View.roots(): List<SemanticsNode> =
            if (this is ViewRootForTest) listOf(semanticsOwner.unmergedRootSemanticsNode)
            else (this as? ViewGroup)?.let { group -> (0 until group.childCount).flatMap { group.getChildAt(it).roots() } }.orEmpty()
        return WindowInspector.getGlobalWindowViews().flatMap { it.roots() }
    }

    /** Every text under this node, those a card describes in other words to a screen reader included. */
    private fun SemanticsNode.texts(scrolls: Boolean = false): List<Drawn> {
        val inScroll = scrolls || SemanticsProperties.VerticalScrollAxisRange in config
        val results = mutableListOf<TextLayoutResult>()
        config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(results)
        val own = results.filter { it.layoutInput.text.isNotBlank() }.map { layout ->
            val at = positionInWindow
            Drawn(
                layout,
                (0 until layout.lineCount).map {
                    RectF(at.x + layout.getLineLeft(it), at.y + layout.getLineTop(it), at.x + layout.getLineRight(it), at.y + layout.getLineBottom(it))
                },
                inScroll,
            )
        }
        return own + children.flatMap { it.texts(inScroll) }
    }

    /** What is wrong with these texts of one window [height] pixels tall. */
    private fun faults(texts: List<Drawn>, height: Int): List<String> = buildList {
        for (drawn in texts) {
            val layout = drawn.layout
            for (line in 1 until layout.lineCount) {
                val start = layout.getLineStart(line)
                val broken = drawn.text.getOrNull(start - 1)?.isLetterOrDigit() == true && drawn.text.getOrNull(start)?.isLetterOrDigit() == true
                val hyphens = layout.layoutInput.style.hyphens == Hyphens.Auto
                if (broken && !hyphens) add("\"${drawn.text}\" breaks before \"${drawn.text.substring(start)}\"")
            }
            // Not hasVisualOverflow, which also counts the part of a pixel a width is rounded by.
            val short = layout.multiParagraph.height > layout.size.height + 1
            if (short || (0 until layout.lineCount).any { layout.isLineEllipsized(it) || layout.getLineRight(it) - layout.getLineLeft(it) > layout.size.width + 1 }) add("\"${drawn.text}\" is cut off")
            if (!drawn.scrolls && drawn.lines.any { it.bottom > height }) add("\"${drawn.text}\" is off the screen, with nothing to scroll")
        }
        for (i in texts.indices) for (j in i + 1 until texts.size) {
            val over = texts[i].lines.any { a -> texts[j].lines.any { b -> RectF(a).apply { inset(1f, 1f) }.intersect(b) } }
            if (over) add("\"${texts[i].text}\" and \"${texts[j].text}\" lie over each other")
        }
    }

    private fun <T> onMain(read: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(read) }
        return checkNotNull(result).getOrThrow()
    }

    /** Scrolls the newest window down by most of a screen; false when it was at its end. */
    private fun scrollOn(): Boolean {
        fun SemanticsNode.scrollable(): SemanticsNode? =
            takeIf { SemanticsProperties.VerticalScrollAxisRange in it.config && SemanticsActions.ScrollBy in it.config }
                ?: children.firstNotNullOfOrNull { it.scrollable() }
        fun at() = onMain { windows().last().scrollable()?.config?.get(SemanticsProperties.VerticalScrollAxisRange)?.let { it.value() to it.maxValue() } }
        val (start, end) = at() ?: return false
        if (start >= end) return false
        onMain {
            val node = checkNotNull(windows().last().scrollable())
            node.config[SemanticsActions.ScrollBy].action?.invoke(0f, node.size.height * 0.85f)
        }
        // The scroll is animated: it has landed once it has moved and stands still.
        var last = start
        await("the next page") {
            val here = at()?.first ?: start
            (here != start && here == last).also { last = here }.takeIf { it }
        }
        return true
    }

    /** [lines] in black on white. */
    private fun written(lines: List<String>): Bitmap {
        val paint = TextPaint().apply { textSize = 22f }
        val text = lines.joinToString("\n")
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, 1500).build()
        return Bitmap.createBitmap(1500, layout.height, Bitmap.Config.ARGB_8888).also {
            it.eraseColor(Color.WHITE)
            layout.draw(Canvas(it))
        }
    }

    @Test
    fun everyTextIsWholeAndClearOfTheOthers() {
        val wrong = mutableListOf<String>()
        dark(true)

        fun read(name: String, language: String, fontScale: Float, content: @Composable () -> Unit) {
            show(language, fontScale, content)
            await("something to read") { onMain { windows().flatMap { it.texts() } }.ifEmpty { null } }
            instrumentation.uiAutomation.waitForIdle(500, 10_000)
            // Read before anything scrolls: after it, a page's first texts lie under the bar above them.
            wrong += onMain { faults(windows().last().texts(), instrumentation.targetContext.resources.displayMetrics.heightPixels) }
                .map { "$name $fontScale $language: $it" }
            var page = 1
            do picture("large-letters-$name-$fontScale-$language-${page++}") while (scrollOn())
        }

        /** One page that cannot be read is one more fault, and the others are still looked at. */
        fun look(name: String, language: String, fontScale: Float, content: @Composable () -> Unit) {
            try {
                read(name, language, fontScale, content)
            } catch (e: Throwable) {
                wrong += "$name $fontScale $language cannot be read: ${e.stackTraceToString().lines().take(6).joinToString("\n")}"
            }
            instrumentation.runOnMainSync { activity?.finish() }
            instrumentation.waitForIdleSync()
        }

        for (fontScale in listOf(1f, 1.3f, 2f)) for (language in listOf("nl", "en")) {
            phoneSettings(language, fontScale)
            look("today", language, fontScale) { Page(today) }
            look("finished-day", language, fontScale) { Page(past) }
            look("calendar", language, fontScale) { Page(today, calendar = calendar) }
            look("log", language, fontScale) { Page(today, log = log) }
            look("log-edit", language, fontScale) { Page(today, log = edit) }
        }
        // The runner keeps a failed test's message to itself and uploads only pictures, so it is one.
        if (wrong.isNotEmpty()) save(written(wrong), "large-letters-faults")
        assertEquals("", wrong.joinToString("\n"))
    }
}
