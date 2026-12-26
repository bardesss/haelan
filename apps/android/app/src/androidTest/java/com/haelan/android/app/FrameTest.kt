package com.haelan.android.app

import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.runtime.Composable
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.GlanceUiState
import com.haelan.android.glance.ui.GlanceScreen
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.glance.ui.previewGlance
import com.haelan.android.glance.ui.rememberCardText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.ZoneId
import java.time.ZonedDateTime

/** The bar with the five tabs, as it is drawn and as TalkBack reads it. */
@RunWith(AndroidJUnit4::class)
class FrameTest : ReadTexts() {

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val now = ZonedDateTime.of(2026, 8, 20, 11, 45, 0, 0, zone).toInstant().toEpochMilli()

    @Composable
    private fun Frame(moreState: String? = null, onPress: (AppTab) -> Unit = {}) =
        AppFrame(AppNav.start(), emptyMap(), moreState, onPress) {
            GlanceScreen(
                GlanceUiState(
                    shownDay = null, glance = previewGlance, fetchedAtMs = now, reachable = true, loading = false,
                    problem = null, today = "2026-08-20", confirmed = true,
                ),
                rememberCardText(zone),
                nowMs = now,
                onOpenSync = {},
                onOpenDay = {},
                onOpenPage = { _, _ -> },
            )
        }

    /** What can be pressed in the bar, which is the only thing that reaches the lowest part of the screen. */
    private fun bar(): List<AccessibilityNodeInfo> {
        // The open tab does nothing more when pressed in TalkBack's eyes, so it is not clickable.
        val named = nodes().filter { (it.isClickable || it.isSelected) && it.within().any { part -> part.contentDescription != null } }
        val lowest = named.maxOfOrNull { it.bounds().bottom } ?: return emptyList()
        return named.filter { it.bounds().bottom == lowest }
    }

    /** The five tabs as TalkBack meets them: each its name, and whether it is the open one. */
    private fun tabs(): List<Pair<String, Boolean>> = bar()
        .map { tab -> tab.within().firstNotNullOf { it.contentDescription }.toString() to tab.isSelected }

    @Test
    fun theFiveTabsAreNamedInDutch() {
        show("nl") { Frame(moreState = "1 probleem") }
        val tabs = await("the bar") { tabs().takeIf { it.size == 5 } }
        assertEquals(listOf("Dashboard", "Slaap", "Herstel", "Activiteit", "Meer, 1 probleem"), tabs.map { it.first })
        assertEquals(listOf("Dashboard"), tabs.filter { it.second }.map { it.first })
    }

    @Test
    fun everyTabIsLargeEnoughToPress() {
        show("en") { Frame() }
        await("the bar") { tabs().takeIf { it.size == 5 } }
        val small = bar().map { it.bounds() }
            .filter { dp(it.width()) < 48 || dp(it.height()) < 48 }
        assertTrue("too small: $small", small.isEmpty())
    }

    @Test
    fun theFrameIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
                show(language, fontScale) { Frame(moreState = "1") }
                val name = "frame-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                picture(name)
                instrumentation.runOnMainSync { activity?.finish() }
                instrumentation.waitForIdleSync()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    @Test
    fun theOpeningInLightAndDark() {
        for (dark in listOf(false, true)) {
            dark(dark)
            show("en") { OpeningScreen() }
            await("the name") { find("Hælan") }
            picture("opening-${if (dark) "dark" else "light"}")
            instrumentation.runOnMainSync { activity?.finish() }
            instrumentation.waitForIdleSync()
        }
    }
}
