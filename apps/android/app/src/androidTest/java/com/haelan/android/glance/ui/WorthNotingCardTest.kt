package com.haelan.android.glance.ui

import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.WorthNoting
import com.haelan.android.glance.format.WorthNotingWords
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.ZoneId

/** One of each, in the server's order, with the longest line the card can print. */
internal val everyNoting = listOf(
    WorthNoting.Vital("daily_spo2", 91.2, above = false),
    WorthNoting.Vital("sleep_temperature", 34.6, above = true),
    WorthNoting.SessionRecord("run", "most-climb", 309.0, more = 3),
    WorthNoting.WeighIn(85100.0, up = false, gapDays = 9),
)

/** The card with [items] on it, as the dashboard's sheet has it. */
@Composable
internal fun Notings(items: List<WorthNoting>, onOpenPage: (String, String) -> Unit = { _, _ -> }) {
    val resources = LocalResources.current
    val locale = rememberCardText(ZoneId.of("Europe/Amsterdam")).locale
    Column(Modifier.safeDrawingPadding().verticalScroll(rememberScrollState())) {
        WorthNotingCard(WorthNotingWords(ResourceStrings(resources), locale).lines(items, "2026-08-20"), onOpenPage)
    }
}

/**
 * The card on a real Android, read back the way TalkBack reads a screen: through the accessibility
 * tree. That says what is drawn, where, how large, and what a tap opens. Its pictures are
 * [LargeLettersTest]'s.
 */
@RunWith(AndroidJUnit4::class)
class WorthNotingCardTest : DrawnScreen() {

    private val opened = mutableListOf<Pair<String, String>>()

    private fun card(language: String, items: List<WorthNoting>, fontScale: Float = 1f) =
        show(language, fontScale) { Notings(items) { path, title -> opened += path to title } }

    /** The card's row that says [note]: the node a tap lands on. */
    private fun row(note: String): AccessibilityNodeInfo =
        await(note) { nodes().firstOrNull { it.isClickable && note in it.texts() } }

    /** What a screen reader says at this node: the texts in it, one after the other. */
    private fun AccessibilityNodeInfo.said() = texts().joinToString(" ").replace('\u00A0', ' ')

    private fun assertCard(language: String, label: String, rows: List<Pair<String, String>>, pages: List<Pair<String, String>>) {
        card(language, everyNoting)
        val heading = await(label) { find(label) }
        assertTrue("$label is not a heading", heading.isHeading)

        val found = rows.map { (_, note) -> row(note) }
        // What a screen reader meets, in its order: one stop per row, which reads the whole sentence.
        val stops = nodes().filter { it.isScreenReaderFocusable && it.isClickable }.map { it.said() }
        val sentences = rows.map { (name, note) -> "$name $note" }
        assertEquals(sentences, stops.filter { it in sentences })
        found.forEach { row ->
            assertEquals(listOf(row), row.within().filter { it.isClickable || it.isFocusable || it.isScreenReaderFocusable })
            assertEquals(emptyList<CharSequence>(), row.within().mapNotNull { it.contentDescription })
            assertTrue("a row is ${dp(row.bounds().height())}dp high", dp(row.bounds().height()) >= 47.5f)
        }

        // The label, and under it the rows in order.
        val tops = listOf(heading.bounds().top) + found.map { it.bounds().top }
        assertEquals(tops.sorted(), tops)

        found.forEach { it.performAction(AccessibilityNodeInfo.ACTION_CLICK) }
        instrumentation.waitForIdleSync()
        assertEquals(pages, opened)
    }

    @Test
    fun everyRowOfADutchCardOpensItsPage() = assertCard(
        "nl", "OPVALLEND",
        listOf(
            "Zuurstof 91,2 %" to "ruim onder je gebruikelijke bereik",
            "Huidtemperatuur 34,6 °C" to "ruim boven je gebruikelijke bereik",
            "Nieuw record 309 m" to "meeste klim, hardlopen, en nog 3 records",
            "Gewicht 85,1 kg" to "eerste weging in 9 dagen, omlaag in de laatste 30 dagen",
        ),
        listOf(
            "/health?range=week&on=2026-08-20" to "Gezondheid",
            "/health?range=week&on=2026-08-20" to "Gezondheid",
            "/records#run" to "Records",
            "/weight?range=month&on=2026-08-20" to "Gewicht",
        ),
    )

    @Test
    fun everyRowOfAnEnglishCardOpensItsPage() = assertCard(
        "en", "WORTH NOTING",
        listOf(
            "Oxygen 91.2 %" to "well below your usual",
            "Skin temperature 34.6 °C" to "well above your usual",
            "New record 309 m" to "most climb, running, and 3 more records",
            "Weight 85.1 kg" to "first weigh-in in 9 days, down over the last 30 days",
        ),
        listOf(
            "/health?range=week&on=2026-08-20" to "Health",
            "/health?range=week&on=2026-08-20" to "Health",
            "/records#run" to "Records",
            "/weight?range=month&on=2026-08-20" to "Weight",
        ),
    )

    @Test
    fun aDaysRecordOpensRecordsAndAWeighInWithNoReasonLeavesNoEmptyLine() {
        val items = listOf(WorthNoting.DayRecord("steps", 21304.0, more = 0), WorthNoting.WeighIn(85100.0, up = null, gapDays = null))
        card("nl", items)
        val record = await("the record") { nodes().firstOrNull { it.isClickable && it.said() == "Nieuw record 21.304 stappen beste dag" } }
        val weight = await("the weigh-in") { nodes().firstOrNull { it.isClickable && it.said() == "Gewicht 85,1 kg" } }
        assertEquals(1, weight.texts().size)
        val height = dp(weight.bounds().height())
        assertTrue("the weigh-in is ${height}dp high", height in 47.5f..49f)

        listOf(record, weight).forEach { it.performAction(AccessibilityNodeInfo.ACTION_CLICK) }
        instrumentation.waitForIdleSync()
        assertEquals(listOf("/records" to "Records", "/weight?range=month&on=2026-08-20" to "Gewicht"), opened)
    }

    @Test
    fun rowsGrowWithTheLargestLetters() {
        val lines = listOf(everyNoting[1], everyNoting[3])
        val notes = listOf("ruim boven je gebruikelijke bereik", "eerste weging in 9 dagen, omlaag in de laatste 30 dagen")

        card("nl", lines)
        val normal = notes.map { row(it).bounds().height() }
        instrumentation.runOnMainSync { checkNotNull(activity).finish() }

        card("nl", lines, fontScale = 2f)
        val large = notes.mapIndexed { i, note ->
            await("$note, larger") { row(note).takeIf { it.bounds().height() > normal[i] } }
        }
        large.forEach { row ->
            val texts = row.within().filter { it.text != null }.map { it.bounds() }
            assertEquals(2, texts.size)
            texts.forEach { assertTrue("$it runs out of its row ${row.bounds()}", row.bounds().contains(it)) }
            assertTrue("the note is over the name", texts[0].bottom <= texts[1].top)
        }
        assertTrue("the rows overlap", large[0].bounds().bottom <= large[1].bounds().top)
    }
}
