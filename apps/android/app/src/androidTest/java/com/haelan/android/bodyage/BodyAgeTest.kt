package com.haelan.android.bodyage

import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.PageContext
import com.haelan.android.app.pageFor
import com.haelan.android.dashboard.BODY_AGE
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList

/** Body age on a real Android, with the answers the server really gives (apps/server/test/android-body-age-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class BodyAgeTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "body-age-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null
    private val opened = CopyOnWriteArrayList<AppRoute>()

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open("bodyage/$name").bufferedReader().use { it.readText() }

    private fun answer(body: String) = InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))

    /** The page in the app's own frame, as [reply] fills it. */
    private fun bodyAge(
        reply: InstanceClient.Outcome<InstanceClient.Reply> = answer(fixture("full.json")),
        language: String = "en",
        fontScale: Float = 1f,
        today: String = "2026-08-20",
        glance: PageState<Glance> = PageState(null, null, reachable = true, loading = false, problem = null),
    ) {
        loader?.close()
        opened.clear()
        val reads = PageLoader(PageClient(owner, "cookie-1", GlanceClient.Transport { _, _, _, _ -> reply }), store, owner, System::currentTimeMillis)
        loader = reads
        val context = PageContext(
            loader = reads, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = {}, website = { Text("The website's page") }, signedOut = {}, glance = glance,
        )
        show(language, fontScale) {
            AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) { checkNotNull(pageFor(AppRoute.BodyAge)).content(AppRoute.BodyAge, context) }
        }
    }

    private fun press(text: String) {
        val button = await(text) { nodes().firstOrNull { node -> node.isClickable && node.within().any { it.text?.toString() == text } } }
        assertTrue(button.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    @Test
    fun theAgeItsYearAndWhatMovesIt() {
        bodyAge()
        await("the age") { find("40.6") }
        await("the year") {
            nodes().firstOrNull { it.contentDescription?.toString() == "Body age, Aug 2025 to Aug 2026, lowest 38.9, highest 42.1, Calendar age 42.4" }
        }
        assertNotNull("the years with their unit", nodes().firstOrNull { it.contentDescription?.toString() == "-2.4 years" })
        assertNull("nothing to log here", nodes().firstOrNull { it.contentDescription?.toString() == "Log" })
        // Only what is on the screen is read, and the last factors are further down.
        val texts = mutableSetOf<String>()
        do texts += nodes().mapNotNull { it.text?.toString() } while (scrollOn())
        for (text in listOf("Last 30 days", "1.8 years younger", "What moves it", "44.2\u00a0ml/kg/min", "-2.4", "\u00b173\u00a0min", "+1.5")) {
            assertTrue("$text in $texts", text in texts)
        }
    }

    @Test
    fun howItIsWorkedOutOpensTheWebsite() {
        bodyAge()
        await("the age") { find("40.6") }
        while (scrollOn()) Unit
        press("How it's worked out")
        assertEquals(AppRoute.Web("/body-age", "Body age"), await("the website") { opened.firstOrNull() })
    }

    @Test
    fun aLastDayThatIsNotTodayIsNamed() {
        bodyAge(today = "2026-08-22")
        await("the last day") { find("Last 30 days, to Aug 20") }
    }

    @Test
    fun aLastDayThatIsOverIsNamedToo() {
        val yesterday = System.currentTimeMillis() - 26 * 3_600_000L
        bodyAge(glance = PageState(null, yesterday, reachable = false, loading = false, problem = null))
        await("the last day") { find("Last 30 days, to Aug 20") }
    }

    @Test
    fun twoDaysOfDataAreAnAgeWithoutAYear() {
        bodyAge(answer(fixture("two-days.json")))
        await("the age") { find("41.3") }
        assertNull("no line of one month", nodes().firstOrNull { it.contentDescription?.startsWith("Body age, ") == true })
        assertNotNull(find("VO\u2082max"))
        assertNull("a factor without a value", find("Resting heart rate"))
        picture("body-age-two-days")
    }

    @Test
    fun whatIsMissingSendsSomebodyToSettings() {
        bodyAge(answer(fixture("missing.json")))
        await("the reason") { find("Add your birth date and sex in Settings to see your body age") }
        assertNotNull(find("No VO\u2082max reading in the last 6 months"))
        picture("body-age-missing")
        press("Settings")
        assertEquals(AppRoute.Web("/settings#birthday", "Settings"), await("the settings") { opened.firstOrNull() })
    }

    @Test
    fun somebodyNeverMeasuredReadsWhatFillsThePage() {
        bodyAge(answer(fixture("nothing.json")))
        await("that there is none") { find("No body age yet") }
        assertNull(find("Settings"))
        picture("body-age-nothing")
    }

    @Test
    fun withoutAConnectionTheStoredAgeIsShown() {
        store.save(owner, BODY_AGE, PageStore.Kept(fixture("full.json"), null, System.currentTimeMillis()))
        bodyAge(InstanceClient.Outcome.Failed(IOException("no route")))
        await("the age") { find("40.6") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("body-age-offline")
    }

    @Test
    fun anOldServerOpensTheWebsitesPageInstead() {
        val none = """{"error":{"code":"not_found","message":"none"}}"""
        bodyAge(InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, none)))
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", find("Body age"))
    }

    @Test
    fun bodyAgeIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
                bodyAge(language = language, fontScale = fontScale)
                await("the page") { find(if (language == "en") "What moves it" else "Wat het beweegt") }
                val name = "body-age-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                if (fontScale == 1f && wholeHeight() > LONGEST) wrong += "$name: ${wholeHeight()} dp is longer than a page should be"
                var piece = 1
                do picture("$name-${piece++}") while (scrollOn())
                gone()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private companion object {
        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
