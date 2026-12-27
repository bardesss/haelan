package com.haelan.android.start

import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.R
import com.haelan.android.SyncRunState
import com.haelan.android.SyncRunState.Mark
import com.haelan.android.SyncTypes
import com.haelan.android.glance.ui.ReadTexts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** The screens before the dashboard, as they are drawn and as TalkBack reads them. */
@RunWith(AndroidJUnit4::class)
class StartTest : ReadTexts() {

    @Composable
    private fun SignIn(expired: Boolean = false, error: Int? = null) = SignInScreen(
        server = "http://nas:4235", username = "robin", password = "made-up", onServer = {}, onUsername = {}, onPassword = {},
        working = false, expired = expired, unencrypted = false, error = error, refusals = 0, onSubmit = {},
    )

    private val screens = listOf("sign-in", "sign-in-expired", "sign-in-failed", "connect", "connect-refused", "connect-not-responding", "first-sync", "first-sync-not-all", "first-sync-not-responding", "rationale")

    @Composable
    private fun Screen(name: String) = when (name) {
        "sign-in" -> SignIn()
        "sign-in-expired" -> SignIn(expired = true)
        "sign-in-failed" -> SignIn(error = R.string.start_failed)
        "connect" -> ConnectScreen(null, 0, {}, {})
        "connect-refused" -> ConnectScreen(R.string.start_connect_refused, 1, {}, {})
        "connect-not-responding" -> ConnectScreen(R.string.perm_no_answer, 1, {}, {})
        "first-sync" -> FirstSyncScreen(drawn(halfway()), null) {}
        "first-sync-not-all" -> FirstSyncScreen(drawn(ended(SyncTypes.HEART_KEYS.first())), null) {}
        "first-sync-not-responding" -> FirstSyncScreen(firstSyncOf(SyncRunState.Status(running = true), stopped = true), stringResource(R.string.perm_no_answer)) {}
        "rationale" -> RationaleScreen {}
        else -> error("no screen $name")
    }

    /** As the mockup has it: the first group in, the second on its way, the third still to come. */
    private fun halfway() = SyncRunState().apply {
        begin(SyncTypes.KEYS.toSet())
        SyncTypes.ACTIVITY_KEYS.forEach { mark(it, Mark.SENT) }
        SyncTypes.BODY_KEYS.take(7).forEach { mark(it, Mark.EMPTY) }
    }

    private fun ended(failed: String?) = SyncRunState().apply {
        begin(SyncTypes.KEYS.toSet())
        SyncTypes.KEYS.forEach { mark(it, if (it == failed) Mark.FAILED else Mark.SENT) }
        finish()
    }

    private fun drawn(run: SyncRunState) = firstSyncOf(run.status(), stopped = false)

    private fun said(text: String) = nodes().firstOrNull { text == "${it.text}" || text == "${it.contentDescription}" }

    @Test
    fun theFirstSyncSaysHowFarEachGroupIs() {
        var opened = false
        show("en") { FirstSyncScreen(drawn(halfway()), null, onDashboard = { opened = true }) }
        await("the title") { find("Getting your data") }
        val groups = listOf("Activity" to "done", "Body" to "70\u00A0%", "Heart and breathing" to "waiting")
        for ((name, state) in groups) {
            // A row holds its own name only; the page around it holds every name and state.
            val others = groups.map { it.first } - name
            val row = await(name) { nodes().lastOrNull { name in it.texts() && it.texts().none(others::contains) && it.within().any { part -> state == "${part.text}" || state == "${part.contentDescription}" } } }
            assertTrue(row.isVisibleToUser)
        }
        val button = await("the way on") { nodes().firstOrNull { it.isClickable && "Go to the dashboard" in it.texts() } }
        button.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        await("the dashboard") { opened.takeIf { it } }
    }

    @Test
    fun aFirstSyncThatEndedSaysHow() {
        show("en") { FirstSyncScreen(drawn(ended(null)), null) {} }
        await("the end") { find("Your data is in") }
        assertNull(said("waiting"))
        picture("start-sync-done")
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()

        show("en") { FirstSyncScreen(drawn(ended("steps")), null) {} }
        await("the end") { find("Not everything came along") }
        picture("start-sync-not-all")
    }

    @Test
    fun theScreensAreReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) for (screen in screens) {
                show(language, fontScale) { Screen(screen) }
                val name = "start-$screen-${if (dark) "dark" else "light"}-$fontScale-$language"
                // It goes to its message by itself, and the pictures are to show the page from its top.
                if (screen.startsWith("connect-")) {
                    awaitEnd()
                    scrollToTop()
                }
                wrong += faultsOnScreen().map { "$name: $it" }
                if (!atTop()) wrong += "$name: the first picture misses the top of the page"
                var part = 1
                do picture("$name-${part++}") while (scrollOn())
                instrumentation.runOnMainSync { activity?.finish() }
                instrumentation.waitForIdleSync()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }
}
