package com.haelan.android.ui

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.R
import com.haelan.android.glance.ui.DrawnScreen
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Collections

/** The mark moves while the app works, and only then. */
@RunWith(AndroidJUnit4::class)
class HeartbeatTest : DrawnScreen() {

    private lateinit var before: String

    @Before
    fun remember() {
        before = shell("settings get global animator_duration_scale")
    }

    @After
    fun restore() {
        if (before == "null") shell("settings delete global animator_duration_scale") else animations(before)
    }

    private fun animations(scale: String) = shell("settings put global animator_duration_scale $scale")

    private var busy by mutableStateOf(true)

    private fun beat(style: HeartbeatStyle, progress: Float) {
        show("en") {
            Column(Modifier.fillMaxSize().background(colorResource(R.color.surface_page)), Arrangement.Center, Alignment.CenterHorizontally) {
                Heartbeat(busy, style, progress, "Loading")
            }
        }
    }

    /** How many different pictures the middle of the screen gives in two seconds; the clock is not in it. */
    private fun looks(): Int {
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        // What a screen reader is told is ahead of the picture, by some frames on a slow emulator.
        Thread.sleep(500)
        val seen = mutableListOf<Bitmap>()
        val until = System.currentTimeMillis() + 2_000
        while (System.currentTimeMillis() < until) {
            val screen = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
            val middle = Bitmap.createBitmap(screen, 0, screen.height / 3, screen.width, screen.height / 3).copy(Bitmap.Config.ARGB_8888, false)
            if (seen.none { it.sameAs(middle) }) seen += middle
        }
        return seen.size
    }

    private fun loading() = nodes().firstOrNull { it.contentDescription?.toString() == "Loading" }

    @Test
    fun movesWhileBusyAndStandsStillAfterwards() {
        animations("1")
        for (style in HeartbeatStyle.entries) {
            busy = true
            beat(style, 0.4f)
            await("$style saying what it does") { loading() }
            assertTrue("$style moves", looks() > 2)
            picture("heartbeat-${style.name.lowercase()}-busy")
            busy = false
            await("$style saying nothing") { true.takeIf { loading() == null } }
            assertEquals("$style is still", 1, looks())
            picture("heartbeat-${style.name.lowercase()}-still")
            instrumentation.runOnMainSync { activity?.finish() }
        }
    }

    @Test
    fun standsStillWithAnimationsOffAndStillSaysWhatItDoes() {
        animations("0")
        for (style in HeartbeatStyle.entries) {
            beat(style, 0.4f)
            await("$style saying what it does") { loading() }
            assertEquals("$style is still", 1, looks())
            instrumentation.runOnMainSync { activity?.finish() }
            await("the end of $style") { true.takeIf { loading() == null } }
        }
    }

    @Test
    fun aFullRingIsDoneHoweverBusyTheAppIs() {
        animations("1")
        show("en") {
            Column(Modifier.fillMaxSize().background(colorResource(R.color.surface_page)), Arrangement.Center, Alignment.CenterHorizontally) {
                // A full ring says nothing, so this is what tells that the screen is there.
                Text("A full ring", color = colorResource(R.color.text_primary))
                Heartbeat(busy, HeartbeatStyle.RING, 1f, "Loading")
            }
        }
        await("the screen") { nodes().firstOrNull { it.text?.toString() == "A full ring" } }
        assertEquals(1, looks())
        assertEquals(null, loading())
        picture("heartbeat-ring-full")
    }

    @Test
    fun quickWorkNeverMoves() {
        busy = false
        val seen = Collections.synchronizedList(mutableListOf<Boolean>())
        show("en") {
            val long = lastsAWhile(busy)
            SideEffect { seen += long }
            Heartbeat(busy, HeartbeatStyle.MARK, spoken = "Loading", size = 40.dp)
        }
        val main = Handler(Looper.getMainLooper())
        fun work(ms: Long) {
            main.post {
                busy = true
                main.postDelayed({ busy = false }, ms)
            }
            Thread.sleep(ms + 1_000)
        }
        // One after another: the short ones must not add up to a long one.
        repeat(3) { work(150) }
        assertEquals(listOf(false), seen.distinct())
        work(900)
        assertTrue("longer work does", true in seen)
        assertEquals("and stops with it", false, seen.last())
    }
}
