package com.haelan.android.glance.ui

import android.graphics.RectF
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inspector.WindowInspector
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.TextLayoutResult
import org.junit.Assert.assertTrue

/** A [DrawnScreen] that also reads how its texts are laid out: broken, cut off, or over each other. */
abstract class ReadTexts : DrawnScreen() {

    /**
     * A text as it is laid out: its words, where each of its lines is in its window, and what of them
     * shows: a line scrolled out of its page lies behind the bar, and not over it.
     */
    private class Drawn(val layout: TextLayoutResult, val lines: List<RectF>, val shown: List<RectF>, val scrolls: Boolean) {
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
        // A pager makes the next page ahead of time. Until it is swiped to it stands nowhere, all its texts at one point.
        if (!layoutInfo.isPlaced) return emptyList()
        val inScroll = scrolls || SemanticsProperties.VerticalScrollAxisRange in config
        val results = mutableListOf<TextLayoutResult>()
        config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(results)
        val own = results.filter { it.layoutInput.text.isNotBlank() }.map { layout ->
            val at = positionInWindow
            val lines = (0 until layout.lineCount).map {
                RectF(at.x + layout.getLineLeft(it), at.y + layout.getLineTop(it), at.x + layout.getLineRight(it), at.y + layout.getLineBottom(it))
            }
            val page = boundsInWindow
            // A text field is one node with its label in it, and does not say where in it the typed text
            // stands: at its corner, as every other text, that would lie over the label.
            val typed = SemanticsActions.SetText in config
            val shown = if (typed) emptyList() else if (!inScroll) lines else lines.mapNotNull { line ->
                RectF(line).takeIf { it.intersect(page.left, page.top, page.right, page.bottom) }
            }
            Drawn(layout, lines, shown, inScroll)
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
                if (broken) add("\"${drawn.text}\" breaks before \"${drawn.text.substring(start)}\"")
            }
            // Not hasVisualOverflow, which also counts the part of a pixel a width is rounded by.
            val short = layout.multiParagraph.height > layout.size.height + 1
            if (short || (0 until layout.lineCount).any { layout.isLineEllipsized(it) || layout.getLineRight(it) - layout.getLineLeft(it) > layout.size.width + 1 }) add("\"${drawn.text}\" is cut off")
            if (!drawn.scrolls && drawn.lines.any { it.bottom > height }) add("\"${drawn.text}\" is off the screen, with nothing to scroll")
        }
        for (i in texts.indices) for (j in i + 1 until texts.size) {
            val over = texts[i].shown.any { a -> texts[j].shown.any { b -> RectF(a).apply { inset(1f, 1f) }.intersect(b) } }
            if (over) add("\"${texts[i].text}\" and \"${texts[j].text}\" lie over each other")
        }
    }

    protected fun <T> onMain(read: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(read) }
        return checkNotNull(result).getOrThrow()
    }

    private fun SemanticsNode.scrollable(): SemanticsNode? =
        takeIf { SemanticsProperties.VerticalScrollAxisRange in it.config && SemanticsActions.ScrollBy in it.config }
            ?: children.firstNotNullOfOrNull { it.scrollable() }

    /** How tall a screen would be, in dp, that shows all of the newest window without scrolling. */
    protected fun wholeHeight(): Float = onMain {
        val hidden = windows().last().scrollable()?.config?.get(SemanticsProperties.VerticalScrollAxisRange)?.maxValue?.invoke() ?: 0f
        dp(instrumentation.targetContext.resources.displayMetrics.heightPixels + hidden.toInt())
    }

    /** How far the newest window is scrolled, and how far it can be; null for one that does not scroll. */
    private fun scrolled(): Pair<Float, Float>? =
        onMain { windows().lastOrNull()?.scrollable()?.config?.get(SemanticsProperties.VerticalScrollAxisRange)?.let { it.value() to it.maxValue() } }

    /** Whether the newest window shows its page from the top. */
    protected fun atTop(): Boolean = (scrolled()?.first ?: 0f) == 0f

    /** Waits for a page that scrolls to its end by itself. */
    protected fun awaitEnd() {
        await("the end of the page") { scrolled()?.takeIf { (at, end) -> at >= end } }
    }

    /** Scrolls the newest window back to its top. */
    protected fun scrollToTop() {
        val at = scrolled()?.first ?: return
        if (at == 0f) return
        onMain { windows().last().scrollable()?.config?.get(SemanticsActions.ScrollBy)?.action?.invoke(0f, -at) }
        await("the top of the page") { true.takeIf { atTop() } }
    }

    /** Scrolls the newest window down by most of a screen; false when it was at its end. */
    protected fun scrollOn(): Boolean {
        val (start, end) = scrolled() ?: return false
        if (start >= end) return false
        onMain {
            val node = checkNotNull(windows().last().scrollable())
            node.config[SemanticsActions.ScrollBy].action?.invoke(0f, node.size.height * 0.85f)
        }
        // The scroll is animated: it has landed once it has moved and stands still.
        var last = start
        await("the next page") {
            val here = scrolled()?.first ?: start
            (here != start && here == last).also { last = here }.takeIf { it }
        }
        return true
    }

    /**
     * Scrolls on for something that is not on screen yet, and from the end of the page back to its
     * top: what is looked for can appear on a part that was already passed. Null, for an [await].
     */
    protected fun searchOn(): Nothing? {
        if (!scrollOn()) scrollToTop()
        return null
    }

    /**
     * What is wrong with the texts of the newest window. Asked before anything scrolls: after it, a
     * page's first texts lie under the bar above them.
     */
    protected fun faultsOnScreen(): List<String> {
        await("something to read") { onMain { windows().flatMap { it.texts() } }.ifEmpty { null } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        return onMain { faults(windows().last().texts(), instrumentation.targetContext.resources.displayMetrics.heightPixels) }
    }

    /** The server's answer to `glance/calendar` for the month of [day], the only day of it with figures. */
    protected fun calendarOf(day: String) =
        """{"month":"${day.take(7)}","firstDay":null,"days":[{"localDate":"$day","sleep":"within","steps":"reached"}]}"""

    /** Picks the day of [calendarOf] in the open calendar, by its date in words, and waits for the sheet to go. */
    protected fun pickInCalendar(date: String) {
        val cell = await("$date in the calendar") {
            nodes().firstOrNull { node -> node.contentDescription?.toString()?.let { date in it && "no data" !in it } == true }
        }
        assertTrue("$date can be picked", cell.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK.id))
        await("the calendar gone") { true.takeIf { find("Grey: no data") == null } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
    }
}
