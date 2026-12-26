package com.haelan.android.glance.ui

import android.graphics.Rect
import android.graphics.RectF
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.unit.dp
import com.haelan.android.glance.Glance
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.time.ZoneId
import kotlin.math.abs

/**
 * The heads of the four cards, at the phone's three letter sizes: a title keeps its words whole, and
 * the link stands beside it while there is room and under it when there is not. Each head is also
 * saved as a picture, before anything is judged, so a failing run shows what it is about.
 */
@RunWith(org.junit.runners.Parameterized::class)
class CardTitleTest(@Suppress("unused") private val round: Int) : DrawnScreen() {
    companion object {
        @JvmStatic
        @org.junit.runners.Parameterized.Parameters
        fun rounds(): List<Array<Any>> = (1..12).map { arrayOf<Any>(it) }
    }


    /** A card by the title and link it shows; the week has no link. */
    private class Head(val kind: CardKind, val title: String, val link: String?)

    private val dutch = listOf(
        Head(CardKind.NIGHT, "Afgelopen nacht", "Bekijk deze nacht"),
        Head(CardKind.RECOVERY, "Herstel", "Bekijk herstel"),
        Head(CardKind.TODAY, "Vandaag", "Bekijk activiteit"),
        Head(CardKind.WEEK, "Deze week", null),
    )
    private val dutchFinished = listOf(
        Head(CardKind.NIGHT, "Die nacht", "Bekijk deze nacht"),
        Head(CardKind.RECOVERY, "Herstel", "Bekijk herstel"),
        Head(CardKind.TODAY, "Die dag", "Bekijk activiteit"),
        Head(CardKind.WEEK, "Die week", null),
    )
    private val english = listOf(
        Head(CardKind.NIGHT, "Last night", "View this night"),
        Head(CardKind.RECOVERY, "Recovery", "View recovery"),
        Head(CardKind.TODAY, "Today", "View activity"),
        Head(CardKind.WEEK, "This week", null),
    )
    private val englishFinished = listOf(
        Head(CardKind.NIGHT, "That night", "View this night"),
        Head(CardKind.RECOVERY, "Recovery", "View recovery"),
        Head(CardKind.TODAY, "That day", "View activity"),
        Head(CardKind.WEEK, "That week", null),
    )

    /** The real cards at the width the page gives them, each cut off under its head. */
    @Composable
    private fun Heads(glance: Glance, heads: List<Head>, height: Int) = Surface(Modifier.fillMaxSize()) {
        val text = rememberCardText(ZoneId.of("Europe/Amsterdam"))
        Column(Modifier.safeDrawingPadding().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            heads.forEach { head ->
                Box(Modifier.fillMaxWidth().height(height.dp).clipToBounds().wrapContentHeight(Alignment.Top, unbounded = true)) {
                    when (head.kind) {
                        CardKind.NIGHT -> NightCard(checkNotNull(glance.sleep), glance.today, glance.finished, text, {}, { _, _ -> })
                        CardKind.RECOVERY -> RecoveryCard(glance.recovery, glance.today, glance.finished, false, text, {}, { _, _ -> })
                        CardKind.TODAY -> TodayCard(glance.day, glance.today, glance.finished, text, {}, { _, _ -> })
                        CardKind.WEEK -> WeekCard(glance, text) {}
                    }
                }
            }
        }
    }

    /** The words of this title that are drawn on more than one line. */
    private fun AccessibilityNodeInfo.brokenWords(): List<String> {
        val key = AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_KEY
        val title = text.toString()
        val asked = Bundle().apply {
            putInt(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_ARG_START_INDEX, 0)
            putInt(AccessibilityNodeInfo.EXTRA_DATA_TEXT_CHARACTER_LOCATION_ARG_LENGTH, title.length)
        }
        check(refreshWithExtraData(key, asked)) { "\"$title\" left the screen" }
        @Suppress("DEPRECATION")
        val places = checkNotNull(extras.getParcelableArray(key)) { "\"$title\" does not say where its letters are" }.map { it as RectF? }
        return Regex("\\S+").findAll(title)
            .filter { word -> word.range.map { checkNotNull(places[it]) { "\"$title\" is cut off" }.top }.distinct().size > 1 }
            .map { it.value }.toList()
    }

    @Test
    fun titlesKeepTheirWordsWholeAndTheLinkFitsBesideOrUnderThem() {
        val wrong = mutableListOf<String>()
        dark(true)

        fun look(name: String, language: String, fontScale: Float, glance: Glance, heads: List<Head>, height: Int) {
            show(language, fontScale) { Heads(glance, heads, height) }
            val drawn = heads.map { head ->
                val title = await(head.title) { nodes().firstOrNull { it.isHeading && it.text?.startsWith(head.title) == true } }
                val link = head.link?.let { text -> await(text) { nodes().firstOrNull { it.isClickable && text in it.texts() } } }
                Triple(head, title, link)
            }
            picture(name)
            for ((head, title, link) in drawn) {
                val where = "$name, \"${title.text}\""
                title.brokenWords().forEach { wrong += "$where breaks inside \"$it\"" }
                if (link == null) continue
                val words = title.bounds()
                val button = link.bounds()
                val beside = button.left >= words.right && abs(button.centerY() - words.centerY()) <= 2
                val under = button.top >= words.bottom
                if (Rect.intersects(words, button) || !(beside || under)) wrong += "$where at $words and its link at $button"
                if (fontScale == 1f && !beside) wrong += "$where has its link under it at the normal letter size"
                if (fontScale == 2f && head.kind == CardKind.NIGHT && !under) wrong += "$where has its link beside it"
            }
            instrumentation.runOnMainSync { checkNotNull(activity).finish() }
            instrumentation.waitForIdleSync()
        }

        val past = previewGlance.copy(finished = true)
        for (fontScale in listOf(1f, 1.3f, 2f)) {
            for ((language, today, finished) in listOf(Triple("nl", dutch, dutchFinished), Triple("en", english, englishFinished))) {
                for ((day, glance, heads) in listOf(Triple("today", previewGlance, today), Triple("finished-day", past, finished))) {
                    // Double letters need the room of two cards each.
                    val screens = if (fontScale == 2f) heads.chunked(2) else listOf(heads)
                    screens.forEachIndexed { i, shown ->
                        val part = if (screens.size > 1) "-${i + 1}" else ""
                        look("card-titles-$fontScale-$language-$day$part", language, fontScale, glance, shown, height = 600 / shown.size)
                    }
                }
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
