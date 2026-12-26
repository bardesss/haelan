package com.haelan.android.glance.ui

import android.os.ParcelFileDescriptor
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.GlanceUiState
import org.json.JSONObject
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
        val glance = instrumentation.context.assets.open("demo-glance.json").use { it.readBytes().decodeToString() }
        val demo = "am broadcast -a com.android.systemui.demo -e command"
        try {
            sh("wm size 1080x2208")
            sh("cmd overlay enable com.android.internal.systemui.navbar.gestural")
            sh("settings put global sysui_demo_allowed 1")
            sh("$demo enter")
            dark(true)
            Thread.sleep(3000)
            fun draw(json: JSONObject, day: String?, today: String, nowMs: Long, language: String = "en") {
                show(language) {
                    GlanceScreen(
                        GlanceUiState(
                            shownDay = day, glance = GlanceParser.parse(json.toString()), fetchedAtMs = nowMs, reachable = true,
                            loading = false, problem = null, today = today, confirmed = true,
                        ),
                        rememberCardText(zone), nowMs = nowMs, onOpenSync = {}, onOpenDay = {}, onOpenPage = { _, _ -> },
                    )
                }
                await("the calendar button") { nodes().firstOrNull { it.contentDescription in listOf("Pick a date", "Kies een datum") } }
                sh("$demo clock -e hhmm 1200")
                sh("$demo notifications -e visible false")
                sh("$demo battery -e level 100 -e plugged false")
                sh("$demo network -e wifi show -e level 4 -e mobile show -e datatype none")
                Thread.sleep(1000)
            }
            fun toEnd() = repeat(6) {
                nodes().firstOrNull { it.isScrollable }?.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
                Thread.sleep(700)
            }
            fun gone() {
                instrumentation.runOnMainSync { checkNotNull(activity).finish() }
                instrumentation.waitForIdleSync()
            }
            draw(JSONObject(glance), null, "2026-09-06", now)
            picture("phone-1")
            toEnd()
            picture("phone-2")
            gone()
            // The demo's day as if it were over: above its usual, below it, and within.
            fun finished(standing: String) = JSONObject(glance).apply {
                put("finished", true)
                getJSONObject("nav").put("next", "2026-09-07")
                val judged: Any = when (standing) { "above" -> "better"; "below" -> "worse"; else -> JSONObject.NULL }
                fun out(figure: JSONObject, value: Int) {
                    figure.put("value", value).put("partial", false).put("standing", standing).put("judged", judged)
                    figure.getJSONArray("strip").getJSONObject(6).put("value", value)
                        .put("band", figure.getJSONObject("baseline")).put("standing", standing).put("judged", judged)
                }
                fun <T> pick(above: T, below: T, within: T) = when (standing) { "above" -> above; "below" -> below; else -> within }
                out(getJSONObject("sleep").getJSONObject("asleep"), pick(483, 310, 392))
                out(getJSONObject("day").getJSONObject("steps"), pick(13415, 4210, 8312))
                if (standing != "within") {
                    getJSONObject("sleep").getJSONObject("bedtime").put("value", 85).put("standing", "above").put("judged", JSONObject.NULL)
                }
            }
            for (night in listOf(true, false)) {
                dark(night)
                Thread.sleep(3000)
                for (standing in listOf("above", "below", "within")) {
                    val name = "finished-$standing-${if (night) "dark" else "light"}"
                    draw(finished(standing), "2026-09-06", "2026-09-08", now + 2 * 86_400_000L, "nl")
                    picture("$name-1")
                    toEnd()
                    picture("$name-2")
                    gone()
                }
            }
        } finally {
            sh("$demo exit")
            sh("wm size reset")
            sh("cmd overlay disable com.android.internal.systemui.navbar.gestural")
        }
    }
}
