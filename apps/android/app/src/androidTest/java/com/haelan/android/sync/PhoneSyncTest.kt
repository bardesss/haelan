package com.haelan.android.sync

import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRunState
import com.haelan.android.SyncTypes
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.glance.ui.ReadTexts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.CopyOnWriteArrayList

/** Phone sync and What to sync as somebody sees them, with a made-up phone behind them. */
@RunWith(AndroidJUnit4::class)
class PhoneSyncTest : ReadTexts() {

    private val now = Instant.parse("2026-09-06T08:58:00Z").toEpochMilli()
    private val sentAt = Instant.parse("2026-09-06T08:42:00Z").toEpochMilli()

    private fun sync(
        off: Set<String> = setOf("glucose", "hydration"),
        run: SyncRunState.Status = SyncRunState.Status(),
        lastRunMs: Long = sentAt,
        missing: Set<String> = emptySet(),
        routes: Int = 0,
    ) = SyncUi(
        run, lastRunMs,
        rows = SyncGroupName.entries.flatMap { group ->
            group.keys.map { SyncRow(it, group, it !in off, lastRunMs, run.reasons[it], empty = false) }
        },
        missingPermissions = missing, routesWaiting = routes, inBackground = true,
    )

    private val notAllowed = setOf("height", "vo2").map(SyncEngine::readPermissionOf).toSet()
    private val full = sync(missing = notAllowed, routes = 3)
    private val sending = sync(run = SyncRunState.Status(running = true, sending = SyncTypes.KEYS.toSet(), marks = SyncTypes.KEYS.take(9).associateWith { SyncRunState.Mark.SENT }))
    private val failed = sync(
        run = SyncRunState.Status(marks = mapOf("sleep" to SyncRunState.Mark.FAILED), reasons = mapOf("sleep" to "The instance did not answer in time.")),
    )
    private val heartFailed =
        SyncRunState.Status(marks = mapOf("hrv" to SyncRunState.Mark.FAILED), reasons = mapOf("hrv" to "The instance did not answer in time."))
    private val never = sync(lastRunMs = 0L)

    private var shown by mutableStateOf(full)
    private var healthApi by mutableStateOf<String?>(null)
    private val done = CopyOnWriteArrayList<Any>()

    private val actions = SyncActions(
        syncNow = { done += "sync" },
        solve = { done += it },
        setOn = { key, on ->
            done += key to on
            shown = shown.copy(rows = shown.rows.map { if (it.key == key) it.copy(on = on) else it })
        },
        releaseRoutes = { done += "routes" },
        openBattery = { done += "battery" },
        syncHealthApi = { done += "health api" },
    )

    private fun page(route: AppRoute, ui: SyncUi, language: String = "en", letters: Float = 1f) {
        shown = ui
        done.clear()
        show(language, letters) {
            AppFrame(AppNav.start().press(AppTab.MORE).open(route), emptyMap(), null, {}) {
                val drawn = SyncPageUi(shown, now, ZoneId.of("Europe/Amsterdam"), healthApi = healthApi)
                if (route == AppRoute.PhoneSync) PhoneSyncScreen(drawn, actions, onWhatToSync = { done += "what" }, onBack = { done += "back" })
                else WhatToSyncScreen(drawn, actions, onBack = { done += "back" })
            }
        }
    }

    private fun button(name: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> node.isClickable && node.within().any { name == "${it.text}" || name == "${it.contentDescription}" } }

    /** Presses [name], and gives what came of it. */
    private fun press(name: String): Any {
        done.clear()
        assertTrue(name, await(name) { button(name) }.performAction(AccessibilityNodeInfo.ACTION_CLICK))
        return await("what $name does") { done.firstOrNull() }
    }

    @Test
    fun everyRowDoesItsOwnThing() {
        page(AppRoute.PhoneSync, full)
        await("how it stands") { find("Up to date") }
        assertNotNull(find("Sent today at 10:42"))
        assertNotNull(find("21 of 23"))
        assertNotNull(find("3 waiting"))
        assertEquals("sync", press("Sync now"))
        assertEquals(SyncProblem.NotAllowed(2), press("Allow"))
        assertEquals("what", press("What to sync"))
        assertEquals("routes", press("Workout routes"))
        assertEquals("battery", press("In the background"))
        scrollOn()
        assertEquals("health api", press("Sync Health API"))
        assertEquals("back", press("Back"))

        healthApi = "Google sync started"
        await("the answer") { find("Google sync started") }
        shown = sync()
        await("no routes") { "gone".takeIf { find("Workout routes") == null } }
        assertNull("no problem, no button", button("Allow"))
    }

    @Test
    fun aRunShowsHowFarItIsAndCannotBeStartedAgain() {
        page(AppRoute.PhoneSync, sending)
        await("the run") { find("Sending your data") }
        assertNotNull(find("9 of 23"))
        assertNull(button("Sync now"))

        shown = failed
        await("the end of it") { find("Not everything was sent") }
        assertNotNull(find("Not sent: Sleep"))
        assertEquals(SyncProblem.NotSent(listOf("sleep")), press("Try again"))
        assertNotNull(button("Sync now"))
    }

    @Test
    fun aSwitchTurnsItsKindOffAndItsGroupStaysOpen() {
        page(AppRoute.WhatToSync, full)
        // Height is not allowed, so its group is the open one.
        val height = await("the kind that is not allowed") { button("Height") }
        assertEquals(listOf("Height", "Not allowed in Health Connect yet"), height.texts())
        assertTrue(height.isChecked)
        assertNull(find("Steps"))
        assertEquals("height" to false, press("Height"))
        await("the switch off") { button("Height")?.takeIf { !it.isChecked } }
        assertEquals(listOf("Height"), checkNotNull(button("Height")).texts())
        assertNotNull(find("7 of 10"))

        done.clear()
        assertTrue(checkNotNull(button("Activity")).performAction(AccessibilityNodeInfo.ACTION_CLICK))
        await("the other group") { find("Steps") }
        assertNull("one group at a time", find("Height"))
    }

    /** At the letters most people have, a page is about one screen: 1.3 of them at most, on a phone 892 dp tall. */
    @Test
    fun aPageIsAboutOneScreen() {
        for (route in listOf(AppRoute.PhoneSync, AppRoute.WhatToSync)) {
            page(route, full)
            await("the page") { find("What to sync") }
            val tall = wholeHeight()
            assertTrue("$route is $tall dp tall", tall <= 1.3f * 892)
            instrumentation.runOnMainSync { activity?.finish() }
            instrumentation.waitForIdleSync()
        }
    }

    @Test
    fun bothPagesAreReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        val states = listOf(
            Triple("phone-sync-full", AppRoute.PhoneSync, full),
            Triple("phone-sync-sending", AppRoute.PhoneSync, sending),
            Triple("phone-sync-failed", AppRoute.PhoneSync, failed),
            Triple("phone-sync-never", AppRoute.PhoneSync, never),
            Triple("phone-sync-not-responding", AppRoute.PhoneSync, sync().copy(noAnswer = NoAnswer.SILENT)),
            Triple("phone-sync-missing", AppRoute.PhoneSync, sync().copy(noAnswer = NoAnswer.MISSING)),
            Triple("what-to-sync", AppRoute.WhatToSync, sync()),
            Triple("what-to-sync-refused", AppRoute.WhatToSync, full),
            Triple("what-to-sync-failed", AppRoute.WhatToSync, sync(run = heartFailed)),
        )
        for (dark in listOf(false, true)) {
            dark(dark)
            for ((language, letters) in listOf("en" to 1f, "nl" to 1f, "en" to 2f, "nl" to 2f)) for ((state, route, ui) in states) {
                page(route, ui, language, letters)
                val name = "$state-${if (dark) "dark" else "light"}-$letters-$language"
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
