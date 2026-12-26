package com.haelan.android.glance.ui

import android.os.ParcelFileDescriptor
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.GlanceUiState
import org.junit.Test
import org.junit.runner.RunWith
import java.time.ZoneId
import java.time.ZonedDateTime

/** Temporary: the README's two pictures, of the demo's own day. */
@RunWith(AndroidJUnit4::class)
class ZReadmePicturesTest : DrawnScreen() {
    private fun sh(command: String) =
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes() }

    @Test
    fun pictures() {
        val zone = ZoneId.of("Europe/Amsterdam")
        val now = ZonedDateTime.of(2026, 9, 6, 12, 0, 0, 0, zone).toInstant().toEpochMilli()
        val glance = GlanceParser.parse(instrumentation.context.assets.open("demo-glance.json").use { it.readBytes().decodeToString() })
        val demo = "am broadcast -a com.android.systemui.demo -e command"
        try {
            sh("wm size 1080x2208")
            sh("cmd overlay enable com.android.internal.systemui.navbar.gestural")
            sh("settings put global sysui_demo_allowed 1")
            sh("$demo enter")
            dark(true)
            Thread.sleep(3000)
            show("en") {
                GlanceScreen(
                    GlanceUiState(shownDay = null, glance = glance, fetchedAtMs = now, reachable = true, loading = false, problem = null, today = "2026-09-06", confirmed = true),
                    rememberCardText(zone), nowMs = now, onOpenSync = {}, onOpenDay = {}, onOpenPage = { _, _ -> },
                )
            }
            await("the calendar button") { nodes().firstOrNull { it.contentDescription == "Pick a date" } }
            sh("$demo clock -e hhmm 1200")
            sh("$demo notifications -e visible false")
            sh("$demo battery -e level 100 -e plugged false")
            sh("$demo network -e wifi show -e level 4 -e mobile show -e datatype none")
            Thread.sleep(1000)
            picture("phone-1")
            repeat(6) {
                nodes().firstOrNull { it.isScrollable }?.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
                Thread.sleep(700)
            }
            picture("phone-2")
        } finally {
            sh("$demo exit")
            sh("wm size reset")
            sh("cmd overlay disable com.android.internal.systemui.navbar.gestural")
        }
    }
}
