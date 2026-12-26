package com.haelan.android.glance.ui

import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * The strip on a real Android, read back the way TalkBack reads a screen: through the
 * accessibility tree. That says what is drawn, where, how large, and what a tap opens. How it
 * looks is for a person to judge: [picturesForAReviewer] saves the screens, and CI uploads them.
 */
@RunWith(AndroidJUnit4::class)
class WorthNotingCardTest : DrawnScreen() {

    private val opened = mutableListOf<Pair<String, String>>()
    private val zone = ZoneId.of("Europe/Amsterdam")

    /** A quarter to twelve on the day [previewGlance] is for. */
    private val now = ZonedDateTime.of(2026, 8, 20, 11, 45, 0, 0, zone).toInstant().toEpochMilli()

    @Composable
    private fun Page(glance: Glance, stepping: Boolean = false) = GlanceScreen(
        GlanceUiState(
            shownDay = if (stepping) "2026-08-19" else null,
            glance = glance, fetchedAtMs = now, reachable = true, loading = stepping, problem = null,
        ),
        rememberCardText(zone),
        nowMs = now,
        onOpenSync = {},
        onOpenDay = {},
        onOpenPage = { path, title -> opened += path to title },
    )

    /** The strip's row that says [note]: the node a tap lands on. */
    private fun row(note: String): AccessibilityNodeInfo =
        await(note) { nodes().firstOrNull { it.isClickable && note in it.texts() } }

    private fun assertStrip(language: String, label: String, night: String, rows: List<Pair<String, String>>, pages: List<Pair<String, String>>) {
        show(language) { Page(previewGlance.copy(worthNoting = previewNotingAll)) }
        val heading = await(label) { find(label) }
        assertTrue("$label is not a heading", heading.isHeading)

        val found = rows.map { (_, note) -> row(note) }
        // One stop per row: what is in it is these two texts, and nothing named beside them.
        assertEquals(rows.map { it.toList() }, found.map { row -> row.texts().map { it.replace('\u00A0', ' ') } })
        found.forEach { row ->
            assertEquals(1, row.within().count { it.isClickable })
            assertEquals(emptyList<CharSequence>(), row.within().mapNotNull { it.contentDescription })
            assertTrue("a row is ${dp(row.bounds().height())}dp high", dp(row.bounds().height()) >= 47.5f)
        }

        // The label, the rows in order, and only then the first card.
        val nightTitle = await(night) { nodes().firstOrNull { it.text?.startsWith(night) == true } }
        val tops = listOf(heading.bounds().top) + found.map { it.bounds().top } + nightTitle.bounds().top
        assertEquals(tops.sorted(), tops)

        found.forEach { it.performAction(AccessibilityNodeInfo.ACTION_CLICK) }
        instrumentation.waitForIdleSync()
        assertEquals(pages, opened)
    }

    @Test
    fun aDutchStripStandsAboveTheCardsAndEachRowOpensItsPage() = assertStrip(
        "nl", "OPVALLEND", "Afgelopen nacht",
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
    fun anEnglishStripStandsAboveTheCardsAndEachRowOpensItsPage() = assertStrip(
        "en", "WORTH NOTING", "Last night",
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

    /** How far the first card's title is under the day line, both asked of the page anew. */
    private fun gapUnderDayLine(): Float? {
        val nodes = nodes()
        val night = nodes.firstOrNull { it.text?.startsWith("Afgelopen nacht") == true }?.takeIf { it.refresh() } ?: return null
        val dayLine = nodes.firstOrNull { it.text?.contains("20 augustus") == true }?.takeIf { it.refresh() } ?: return null
        return dp(night.bounds().top - dayLine.bounds().bottom)
    }

    @Test
    fun anOrdinaryDayHasNoStripAndNoGap() {
        var glance by mutableStateOf(previewGlance)
        show("nl") { Page(glance) }
        await("OPVALLEND") { find("OPVALLEND") }
        fun old(): Int {
            val night = await("Afgelopen nacht") { nodes().firstOrNull { it.text?.startsWith("Afgelopen nacht") == true } }
            val dayLine = await("the day line") { nodes().firstOrNull { it.text?.contains("20 augustus") == true } }
            return dp(night.bounds().top - dayLine.bounds().bottom).toInt()
        }
        val withStrip = old()
        instrumentation.runOnMainSync { glance = previewGlance.copy(worthNoting = emptyList()) }
        fun log(what: String) = android.util.Log.i("HaelanGap", what)
        fun anew(node: android.view.accessibility.AccessibilityNodeInfo?): List<android.view.accessibility.AccessibilityNodeInfo> =
            if (node == null || !node.refresh()) emptyList() else listOf(node) + (0 until node.childCount).mapNotNull(node::getChild).flatMap { anew(it) }
        val changed = System.currentTimeMillis()
        try {
            await("a page without the strip") { nodes().takeIf { it.isNotEmpty() && find("OPVALLEND") == null } }
            log("OLD WAY fine after ${System.currentTimeMillis() - changed}ms")
        } catch (e: AssertionError) {
            log("OLD WAY STUCK after ${System.currentTimeMillis() - changed}ms")
            val shot = checkNotNull(instrumentation.uiAutomation.takeScreenshot()).copy(android.graphics.Bitmap.Config.ARGB_8888, false)
            val small = android.graphics.Bitmap.createScaledBitmap(shot, 360, 640, true)
            val bytes = java.io.ByteArrayOutputStream().also { small.compress(android.graphics.Bitmap.CompressFormat.JPEG, 45, it) }.toByteArray()
            android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP).chunked(3000).forEachIndexed { n, part -> log("SHOT $n $part") }
            val now = anew(instrumentation.uiAutomation.rootInActiveWindow)
            log("NEW WAY: strip ${now.any { it.text?.toString() == "OPVALLEND" }}, ${now.size} nodes, ${now.mapNotNull { it.text }.take(8)}")
            log("OLD WAY AGAIN: strip ${find("OPVALLEND") != null}")
            await("a page without the strip, read anew") { anew(instrumentation.uiAutomation.rootInActiveWindow).takeIf { a -> a.isNotEmpty() && a.none { it.text?.toString() == "OPVALLEND" } } }
            return
        }
        // The strip leaves the tree before the cards under it are read at their new place, so this
        // waits for that place. The space between two things on the page, the card's own padding, and
        // its title centred beside a 48dp link; a card left empty would add at least another 24dp.
        val firstRead = old()
        fun log(what: String) = android.util.Log.i("HaelanGap", what)
        val began = System.currentTimeMillis()
        log("with strip $withStrip, first read $firstRead")
        try {
            val then = await("the first card's title right under the day line") { gapUnderDayLine()?.takeIf { it < 60 } }
            log("then $then after ${System.currentTimeMillis() - began}ms")
        } catch (e: AssertionError) {
            log("never: anew ${gapUnderDayLine()}, as read ${old()}")
            picture("gap-never")
            nodes().filter { it.text != null }.take(12).forEach { log("${it.bounds()} refresh=${it.refresh()} ${it.bounds()} ${it.text}") }
            throw e
        }
        assertNull(find("ruim boven je gebruikelijke bereik"))
    }

    @Test
    fun picturesForAReviewer() {
        val several = previewGlance.copy(worthNoting = previewNotingAll)
        val ordinary = previewGlance.copy(worthNoting = emptyList())
        val weight = previewGlance.copy(worthNoting = previewNotingAll.takeLast(1))

        fun take(name: String, language: String, night: Boolean, fontScale: Float = 1f, content: @Composable () -> Unit) {
            dark(night)
            show(language, fontScale, content)
            await("the calendar button") { nodes().firstOrNull { it.contentDescription in listOf("Kies een datum", "Pick a date") } }
            picture("worth-noting-$name-$language-${if (night) "dark" else "light"}")
            instrumentation.runOnMainSync { checkNotNull(activity).finish() }
            instrumentation.waitForIdleSync()
        }
        for (night in listOf(true, false)) {
            for (language in listOf("nl", "en")) take("several", language, night) { Page(several) }
            take("ordinary-day", "nl", night) { Page(ordinary) }
        }
        take("longest-line", "nl", night = true) { Page(weight) }
        take("longest-line-double-letters", "nl", night = true, fontScale = 2f) { Page(weight) }
        take("several-double-letters", "nl", night = true, fontScale = 2f) { Page(several) }
        take("stepping", "nl", night = true) { Page(several, stepping = true) }
    }

    @Test
    fun rowsGrowWithTheLargestLetters() {
        val lines = listOf(previewNotingAll[1], previewNotingAll[3])
        val notes = listOf("ruim boven je gebruikelijke bereik", "eerste weging in 9 dagen, omlaag in de laatste 30 dagen")

        @Composable
        fun Strip() = Column(Modifier.safeDrawingPadding()) {
            WorthNotingCard(rememberCardText(zone).noting.lines(lines, "2026-08-20")) { _, _ -> }
        }

        show("nl") { Strip() }
        val normal = notes.map { row(it).bounds().height() }
        instrumentation.runOnMainSync { checkNotNull(activity).finish() }

        show("nl", fontScale = 2f) { Strip() }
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
