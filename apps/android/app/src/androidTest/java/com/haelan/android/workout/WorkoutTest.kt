package com.haelan.android.workout

import android.view.accessibility.AccessibilityNodeInfo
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
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageStore
import org.json.JSONObject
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

private const val ROUTE = "The route drawn as a line"

/** The page of one activity over the server's own answers, as the JVM tests read them. */
@RunWith(AndroidJUnit4::class)
class WorkoutTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "workout-pages")
    private var loader: PageLoader? = null
    private val opened = CopyOnWriteArrayList<AppRoute>()

    @Volatile
    private var asked: String? = null

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun answer(name: String) = instrumentation.context.assets.open("workout/$name.json").bufferedReader().use { it.readText() }

    private fun page(
        id: String,
        language: String = "en",
        letters: Float = 1f,
        refusal: String = """{"error":{"code":"no_such_session"}}""",
        server: () -> String? = { answer(id) },
    ) {
        loader?.close()
        folder.deleteRecursively()
        opened.clear()
        val owner = Owner("http://127.0.0.1:9", "p1")
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            asked = path
            try {
                val body = server()
                if (body != null) InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))
                else InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, refusal))
            } catch (e: IOException) {
                InstanceClient.Outcome.Failed(e)
            }
        })
        val pages = PageLoader(client, PageStore(folder, KeystoreWrap, System::currentTimeMillis), owner, System::currentTimeMillis)
        loader = pages
        val context = PageContext(
            loader = pages, nav = { opened += it }, back = {}, today = "2026-09-06", zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = true, log = {}, website = { Text("The website's page") }, signedOut = {},
        )
        val route = AppRoute.Workout(id)
        val screen = checkNotNull(pageFor(route)) { "no page for $route" }
        show(language, letters) {
            AppFrame(AppNav(AppTab.ACTIVITY, emptyMap()), emptyMap(), null, {}) { screen.content(route, context) }
        }
    }

    /** What a screen reader says of a picture. */
    private fun drawn(spoken: String): AccessibilityNodeInfo? = nodes().firstOrNull { it.contentDescription?.toString() == spoken }

    private fun button(text: String): AccessibilityNodeInfo? =
        nodes().firstOrNull { node -> node.isClickable && node.within().any { it.text?.toString() == text } }

    @Test
    fun aWalkHasItsRoutePaceFiguresAndHeartRate() {
        page("walk")
        await("the title") { find("Walking") }
        assertNotNull(drawn(ROUTE))
        assertNotNull("the bars", nodes().firstOrNull { it.contentDescription?.startsWith("Pace, ") == true })
        assertNotNull("the distance on its range", drawn("Below your usual"))
        for (text in listOf("Slower than your usual", "3.02\u00a0km", "114\u00a0bpm", "highest 121\u00a0bpm", "36:00", "Light", "21\u00a0min")) {
            await(text) { find(text) ?: null.also { scrollOn() } }
        }
        val all = await("All figures") { button("All figures") ?: null.also { scrollOn() } }
        assertTrue(all.performAction(AccessibilityAction.ACTION_CLICK.id))
        assertEquals(AppRoute.Web("/activity/walk", "Walking"), await("the website") { opened.firstOrNull() })
    }

    /** `no route, no card`, and the same for the heart rate and the bars. */
    @Test
    fun aFirstRunLeavesOutWhatItDoesNotHave() {
        page("first")
        await("the title") { find("Running") }
        await("the distance") { find("4.60\u00a0km") }
        assertNull("no route, no card", drawn(ROUTE))
        assertNull("no heart rate, no card", find("Heart rate"))
        assertNull("nothing before it, no bars", nodes().firstOrNull { it.contentDescription?.startsWith("Pace") == true })
        assertNotNull(button("All figures"))
    }

    /** Without a line there is still the time in each zone, and without that there is no card. */
    @Test
    fun aWalkWithoutReadingsKeepsItsZones() {
        fun without(vararg parts: String) = JSONObject(answer("walk")).apply { parts.forEach { getJSONObject("drawing").put(it, JSONObject.NULL) } }.toString()
        page("walk") { without("heartRate") }
        await("the zones") { find("Light") ?: null.also { scrollOn() } }
        assertNull("no line, so nothing under its end", find("0:00"))
        instrumentation.runOnMainSync { activity?.finish() }
        page("walk") { without("heartRate", "zones") }
        await("the end") { button("All figures") ?: null.also { scrollOn() } }
        assertNull(find("Light"))
        assertNull(find("highest 121\u00a0bpm"))
    }

    @Test
    fun anOlderServerShowsNoRowOfFour() {
        page("walk") { JSONObject(answer("walk")).apply { remove("lead") }.toString() }
        await("the title") { find("Walking") }
        await("the verdict") { find("Slower than your usual") }
        assertNull(find("Distance"))
    }

    @Test
    fun aWorkoutStillBeingWorkedOutSaysSo() {
        page("walk") { JSONObject(answer("walk")).put("pending", true).toString() }
        await("the note") { find("Your watch’s figures arrive with the next sync") }
    }

    @Test
    fun anActivityThatIsGoneSaysSo() {
        page("a b") { null }
        await("the sentence") { find("This activity is not in your data.") }
        assertTrue("$asked", asked!!.endsWith("/workout/a%20b"))
    }

    @Test
    fun aServerWithoutThisPageGetsTheWebsites() {
        page("walk", refusal = """{"error":{"code":"not_found"}}""") { null }
        await("the website's page") { find("The website's page") }
    }

    @Test
    fun withoutAConnectionThePageSaysWhatItNeeds() {
        page("walk") { throw IOException("no route") }
        await("the sentence") { find("This page needs a connection the first time you open it.") }
    }

    @Test
    fun aPageIsAboutOneScreen() {
        page("walk")
        await("the end") { button("All figures") ?: null.also { scrollOn() } }
        // 1.3 times a screen of 892 dp.
        assertTrue("the page is ${wholeHeight()} dp tall", wholeHeight() <= 892 * 1.3f)
    }

    @Test
    fun everyPageIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for ((language, letters) in listOf("en" to 1f, "nl" to 1f, "nl" to 2f)) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for (name in listOf("walk", "swim", "sauna", "first")) {
                    page(name, language, letters)
                    val figure = Regex("\\d+:\\d\\d(\u00a0\\S+)?")
                    await("the figures of $name") { nodes().firstOrNull { it.text?.toString()?.let(figure::matches) == true } }
                    val picture = "workout-$name-$theme-$language-${letters.toInt()}"
                    wrong += faultsOnScreen().map { "$picture: $it" }
                    picture(picture)
                    var part = 2
                    while (scrollOn()) picture("$picture-${part++}")
                    instrumentation.runOnMainSync { activity?.finish() }
                    instrumentation.waitForIdleSync()
                }
            }
        }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
    }
}
