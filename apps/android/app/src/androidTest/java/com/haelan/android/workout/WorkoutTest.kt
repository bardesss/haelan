package com.haelan.android.workout

import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.lifecycle.Lifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.R
import com.haelan.android.SignOut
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
import org.json.JSONArray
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
import java.net.UnknownHostException
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

private const val ROUTE = "The route drawn as a line"
private const val STREETS = "The route drawn on a map of the streets"
private const val CREDIT = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap"

/** The page of one activity over the server's own answers, as the JVM tests read them. */
@RunWith(AndroidJUnit4::class)
class WorkoutTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "workout-pages")
    private var loader: PageLoader? = null
    private val opened = CopyOnWriteArrayList<AppRoute>()

    @Volatile
    private var asked: String? = null

    private val tiles = MadeUpTiles()

    /** What became of each picture of streets the page asked for; null for none. */
    private val pictures = CopyOnWriteArrayList<List<Bitmap?>>()
    private val answers = CopyOnWriteArrayList<Boolean>()

    /** The app's own streets, over tiles from this phone. */
    private fun streets(allowed: () -> Boolean = { true }): Streets {
        val visit = StreetMap.visit
        return Streets({ allowed().also { answers += it } }) { wanted ->
            StreetMap.draw(instrumentation.targetContext, wanted, visit).also { pictures += listOf(it) }
        }
    }

    private fun tilesKept() = StreetMap.folder(instrumentation.targetContext).walkTopDown().filter { it.isFile }
        .any { "openfreemap" in it.readText(Charsets.ISO_8859_1) }

    /** No tile an earlier test left. */
    private fun answerTiles() {
        StreetMap.forget(instrumentation.targetContext)
        StreetMap.answers = tiles
    }

    @After
    fun clean() {
        StreetMap.answers = null
        loader?.close()
        folder.deleteRecursively()
    }

    private fun answer(name: String) = instrumentation.context.assets.open("workout/$name.json").bufferedReader().use { it.readText() }

    private fun page(
        id: String,
        language: String = "en",
        letters: Float = 1f,
        refusal: String = """{"error":{"code":"no_such_session"}}""",
        streets: Streets? = null,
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
            streets = streets,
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
            await(text) { find(text) ?: searchOn() }
        }
        val all = await("All figures") { button("All figures") ?: searchOn() }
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
        await("the zones") { find("Light") ?: searchOn() }
        instrumentation.runOnMainSync { activity?.finish() }
        page("walk") { without("heartRate", "zones") }
        await("the end") { button("All figures") ?: searchOn() }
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

    /** Whether [picture] has [color] in it, which the drawing may be one step beside. */
    private fun has(picture: Bitmap, color: Int): Boolean {
        val wanted = instrumentation.targetContext.getColor(color)
        val pixels = IntArray(picture.width * picture.height)
        picture.getPixels(pixels, 0, picture.width, 0, 0, picture.width, picture.height)
        return pixels.any { pixel -> listOf(0, 8, 16).all { abs((pixel shr it and 0xFF) - (wanted shr it and 0xFF)) <= 1 } }
    }

    /** A walk around the block, close enough for houses and the names of streets. */
    private fun aroundTheBlock(): String {
        val corners = listOf(54.1003 to 4.0011, 54.1017 to 4.0012, 54.1016 to 4.0068, 54.1009 to 4.0067, 54.1008 to 4.0041, 54.1002 to 4.004)
        val route = corners.zipWithNext().flatMap { (from, to) ->
            (0 until 10).map { step ->
                val share = step / 10.0
                JSONArray(listOf(from.first + (to.first - from.first) * share, from.second + (to.second - from.second) * share))
            }
        }
        return JSONObject(answer("walk")).apply { getJSONObject("drawing").put("route", JSONArray(route)) }.toString()
    }

    /**
     * Names are asked for and not looked for: the emulator's graphics draw no text of MapLibre's over
     * OpenGL, whatever the app does (maplibre-native issue 3648, and its pull request 4625 for a cure).
     */
    @Test
    fun theStreetsLieUnderTheRouteInBothThemes() {
        answerTiles()
        val wrong = mutableListOf<String>()
        for ((language, letters) in listOf("en" to 1f, "nl" to 2f)) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for ((name, body) in listOf("walk" to answer("walk"), "block" to aroundTheBlock())) {
                    pictures.clear()
                    page("walk", language, letters, streets = streets()) { body }
                    await("the credit under the map") { find(CREDIT) }
                    if (language == "en") assertNotNull("what a screen reader says", drawn(STREETS))
                    assertNull("the line alone", drawn(ROUTE))
                    val picture = "streets-$name-$theme-$language-${letters.toInt()}"
                    val map = checkNotNull(pictures.last().single())
                    for ((what, color) in listOf("land" to R.color.map_land, "park" to R.color.map_park, "route" to R.color.accent)) {
                        if (!has(map, color)) wrong += "$picture has no $what"
                    }
                    if (name == "walk" && !has(map, R.color.map_water)) wrong += "$picture has no water"
                    if (name == "block" && letters == 1f && !has(map, R.color.map_building)) wrong += "$picture has no houses"
                    wrong += faultsOnScreen().map { "$picture: $it" }
                    picture(picture)
                    if (letters == 1f && wholeHeight() > 892 * 1.3f) wrong += "$picture is ${wholeHeight()} dp tall"
                    instrumentation.runOnMainSync { activity?.finish() }
                    instrumentation.waitForIdleSync()
                }
            }
        }
        assertTrue(wrong.joinToString("\n"), wrong.isEmpty())
        assertTrue("${tiles.asked}", listOf("/planet", "/planet/made-up/", "/fonts/Noto").all { part -> tiles.asked.any { part in it } })
        assertEquals(emptyList<String>(), tiles.asked.filterNot { it.startsWith("https://tiles.openfreemap.org/") })
    }

    @Test
    fun switchedOffNothingIsFetchedAndEveryOpeningAsksAgain() {
        answerTiles()
        repeat(2) { time ->
            page("walk", streets = streets { false })
            await("the answer") { answers.takeIf { it.size == time + 1 } }
            await("the line") { drawn(ROUTE) }
            instrumentation.uiAutomation.waitForIdle(500, 10_000)
            assertNull(find(CREDIT))
            instrumentation.runOnMainSync { activity?.finish() }
        }
        assertEquals("asked to draw", 0, pictures.size)
        assertEquals(emptyList<String>(), tiles.asked)
    }

    @Test
    fun withoutTilesTheLineStays() {
        for (broken in listOf<() -> Int>({ throw UnknownHostException("no connection") }, { 500 }, { 404 })) {
            answerTiles()
            tiles.broken = broken
            pictures.clear()
            page("walk", streets = streets())
            await("the end of the picture") { pictures.firstOrNull() }
            assertNull("a picture without tiles", pictures.single().single())
            assertNotNull("the line", drawn(ROUTE))
            assertNull(find(CREDIT))
            instrumentation.runOnMainSync { activity?.finish() }
        }
        assertTrue(tiles.asked.isNotEmpty())
    }

    @Test
    fun aSignOutLeavesNoTiles() {
        answerTiles()
        val context = instrumentation.targetContext
        page("walk", streets = streets())
        await("the credit under the map") { find(CREDIT) }
        assertTrue("the tiles are kept for the next time", tilesKept())
        val before = streets()
        SignOut.forgetPages(context)
        assertTrue("tiles after a sign-out", !tilesKept())
        // Its setting was asked before the sign-out, and the answer came after it.
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
        pictures.clear()
        tiles.asked.clear()
        page("walk", streets = before)
        await("the end of the picture") { pictures.firstOrNull() }
        assertNull(pictures.single().single())
        assertEquals(emptyList<String>(), tiles.asked)
    }

    @Test
    fun aSignOutWhileTheMapIsBeingMadeLeavesNoTiles() {
        answerTiles()
        tiles.broken = { Thread.sleep(1_000); 200 }
        page("walk", streets = streets())
        await("the first question to the tile server") { tiles.asked.firstOrNull() }
        SignOut.forgetPages(instrumentation.targetContext)
        await("the end of the picture") { pictures.firstOrNull() }
        assertNull("a picture after a sign-out", pictures.single().single())
        // Longer than the answer that was on its way.
        Thread.sleep(2_000)
        assertTrue("tiles after a sign-out", !tilesKept())
        assertNotNull("the line", drawn(ROUTE))
    }

    @Test
    fun comingBackToThePageAsksAgain() {
        answerTiles()
        tiles.broken = { 500 }
        val allowed = AtomicBoolean(true)
        page("walk", streets = streets { allowed.get() })
        await("the end of the picture") { pictures.firstOrNull() }
        assertNotNull("the line", drawn(ROUTE))
        fun state() = activity?.lifecycle?.currentState
        fun comeBack() {
            shell("input keyevent KEYCODE_HOME")
            // Stopped, not only paused: until then the home screen can still come over a page that is back.
            await("the page to be gone") { true.takeIf { state() == Lifecycle.State.CREATED } }
            shell("am start --activity-reorder-to-front -n ${instrumentation.targetContext.packageName}/com.haelan.android.RationaleActivity")
            await("the page to be back") { true.takeIf { state() == Lifecycle.State.RESUMED } }
        }
        tiles.broken = null
        comeBack()
        await("the credit under the map") { find(CREDIT) }
        allowed.set(false)
        comeBack()
        await("the line") { drawn(ROUTE) }
        assertNull(find(CREDIT))
    }

    /** MapLibre's own manifest asks for them. */
    @Test
    fun theMapDoesNotAskWhereThePhoneIs() {
        val context = instrumentation.targetContext
        val asked = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions.orEmpty()
        assertEquals(emptyList<String>(), asked.filter { "LOCATION" in it || "WIFI" in it })
    }

    @Test
    fun aPageIsAboutOneScreen() {
        page("walk")
        await("the end") { button("All figures") ?: searchOn() }
        // 1.3 times a screen of 892 dp.
        assertTrue("the page is ${wholeHeight()} dp tall", wholeHeight() <= 892 * 1.3f)
    }

    /** Each exercise is one stop of a screen reader, which hears its reps in words. */
    @Test
    fun aStrengthWorkoutHasItsExercises() {
        page("strength")
        await("the title") { find("Strength training") }
        for (text in listOf("Exercises", "openGym", "and 2 more")) await(text) { find(text) ?: searchOn() }
        for (spoken in listOf("Kettlebell swing, 3\u00a0sets, best 24\u00a0kg, 15\u00a0reps", "Plank, 2\u00a0sets, best 60\u00a0s", "Goblet squat, 0\u00a0sets")) {
            await(spoken) { drawn(spoken) ?: searchOn() }
        }
        assertNull("said twice", find("Kettlebell swing"))
        await("all figures") { button("All figures") ?: searchOn() }
    }

    @Test
    fun withoutSetsNothingIsSaidOfExercises() {
        val before = JSONObject(answer("strength")).apply { remove("exercises") }.toString()
        for ((name, body) in listOf("strength" to before, "first" to answer("first"))) {
            page(name) { body }
            await("the end") { button("All figures") ?: searchOn() }
            assertNull(find("Exercises"))
            instrumentation.runOnMainSync { activity?.finish() }
        }
    }

    /** The page as the server sends it, and with a name as long as an app may send one. */
    @Test
    fun theExercisesAreReadableAtEverySizeInBothLanguages() {
        val longest = JSONObject(answer("strength")).apply {
            getJSONObject("exercises").getJSONArray("first").getJSONObject(0).put("name", "Kettlebell clean and press ".repeat(8).take(200).trim())
        }.toString()
        val wrong = mutableListOf<String>()
        for (language in listOf("en", "nl")) for (letters in listOf(1f, 2f)) {
            phoneSettings(language, letters)
            for (theme in listOf("light", "dark")) {
                dark(theme == "dark")
                for ((name, body) in listOf("strength" to answer("strength"), "long-name" to longest)) {
                    page("strength", language, letters) { body }
                    await("the figures") { find("48:00") }
                    val picture = "exercises-$name-$theme-$language-${letters.toInt()}"
                    wrong += faultsOnScreen().map { "$picture: $it" }
                    if (name == "strength" && letters == 1f && wholeHeight() > 892 * 1.3f) wrong += "$picture is ${wholeHeight()} dp tall"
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
