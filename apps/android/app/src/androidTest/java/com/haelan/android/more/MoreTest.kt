package com.haelan.android.more

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalResources
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.glance.ui.ResourceStrings
import com.haelan.android.glance.ui.rememberCardText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import java.time.ZoneId
import java.util.concurrent.CopyOnWriteArrayList

@RunWith(AndroidJUnit4::class)
class MoreTest : ReadTexts() {

    private val page = MorePage.parse(
        """{
            "bodyAge": {"years": 39.7},
            "health": {"outside": 2, "of": 5, "localDate": "2026-09-06"},
            "weight": {"grams": 84200, "localDate": "2026-09-06"},
            "nutrition": {"kcal": 1940, "localDate": "2026-09-05"},
            "logbook": {"today": 1},
            "records": {"newest": {"of": "session", "category": "walk", "kind": "most-climb"}, "value": 309}
        }""",
    )

    private val opened = CopyOnWriteArrayList<AppRoute>()

    @Composable
    private fun More(page: MorePage? = this.page, sources: SourceState = SourceState.Ok, today: String = "2026-09-06") {
        val text = rememberCardText(ZoneId.of("Europe/Amsterdam"))
        AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) {
            MoreScreen(
                MoreUi(page, pageDay = "2026-09-06", today, sources, lastSync = "10:42", syncProblem = false, person = "Demo", version = "1.0.0"),
                MoreWords(ResourceStrings(LocalResources.current), text.locale),
                onOpen = { opened += it },
                onSignOut = {},
            )
        }
    }

    @Test
    fun theSixTilesHaveTheirNumbersAndOpenTheirPages() {
        show("en") { More() }
        for ((name, value, route) in listOf(
            Triple("Body age", "39.7", AppRoute.BodyAge),
            Triple("Health", "2 of 5", AppRoute.Health),
            Triple("Weight", "84.2\u00A0kg", AppRoute.Weight),
            Triple("Nutrition", "1,940\u00A0kcal", AppRoute.Nutrition),
            Triple("Logbook", "1 today", AppRoute.Logbook),
            Triple("Records", "309\u00A0m", AppRoute.Records),
        )) {
            val tile = await(name) { nodes().firstOrNull { it.isClickable && name in it.texts() } }
            // Only the last food was logged on another day than today.
            assertEquals(listOfNotNull(name, value, "Sat, Sep 5".takeIf { name == "Nutrition" }), tile.texts())
            opened.clear()
            tile.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)
            assertEquals(route, await("the page behind $name") { opened.firstOrNull() })
        }
    }

    @Test
    fun aHealthCountOfAnEarlierDayOpensThatDay() {
        show("en") { More(page.copy(healthDay = "2026-09-05")) }
        val tile = await("Health") { nodes().firstOrNull { it.isClickable && "Health" in it.texts() } }
        assertEquals(listOf("Health", "2 of 5", "Sat, Sep 5"), tile.texts())
        tile.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)
        assertEquals(AppRoute.HealthDay("2026-09-05"), await("that day") { opened.firstOrNull() })
    }

    @Test
    fun withoutNutritionTheTileIsLeftOut() {
        show("en") { More(page.copy(hasNutrition = false, kcal = null)) }
        await("Records") { find("Records") }
        assertNull(find("Nutrition"))
        picture("more-without-nutrition")
    }

    @Test
    fun yesterdaysNumbersDoNotPassForTodays() {
        show("en") { More(today = "2026-09-07") }
        await("the day of the weight") { find("Sun, Sep 6") }
        assertNull(find("1 today"))
    }

    @Test
    fun anOlderServerLeavesTheTilesWithoutNumbers() {
        show("en") { More(page = null) }
        await("Nutrition") { find("Nutrition") }
        val tile = await("Body age") { nodes().firstOrNull { it.isClickable && "Body age" in it.texts() } }
        assertEquals(listOf("Body age"), tile.texts().filter { it.isNotEmpty() })
        picture("more-without-figures")
    }

    @Test
    fun moreIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
                show(language, fontScale) { More(sources = if (dark) SourceState.Problems(2) else SourceState.Ok) }
                val name = "more-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                var part = 1
                do picture("$name-${part++}") while (scrollOn())
                instrumentation.runOnMainSync { activity?.finish() }
                instrumentation.waitForIdleSync()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }
}
