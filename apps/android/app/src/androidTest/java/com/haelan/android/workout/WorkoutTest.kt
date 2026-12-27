package com.haelan.android.workout

import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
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
    private fun streets(allowed: Boolean = true): Streets {
        val visit = StreetMap.visit
        return Streets({ allowed.also { answers += it } }) { wanted ->
            StreetMap.draw(instrumentation.targetContext, wanted, visit).also { pictures += listOf(it) }
        }
    }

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
                    for ((what, color) in listOf("land" to R.color.map_land, "park" to R.color.map_park, "names" to R.color.map_label, "route" to R.color.accent)) {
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
            page("walk", streets = streets(allowed = false))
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
        for (broken in listOf<() -> Int>({ throw UnknownHostException("no connection") }, { 500 })) {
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
        fun tilesKept() = StreetMap.folder(context).walkTopDown().filter { it.isFile }.any { "openfreemap" in it.readText(Charsets.ISO_8859_1) }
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
    fun probeOfTheNames() {
        answerTiles()
        page("walk", streets = streets())
        await("the credit under the map") { find(CREDIT) }
        val said = CopyOnWriteArrayList<String>()
        org.maplibre.android.log.Logger.setLoggerDefinition(object : org.maplibre.android.log.LoggerDefinition {
            override fun v(tag: String, msg: String) { said += "v $tag $msg" }
            override fun v(tag: String, msg: String, tr: Throwable) { said += "v $tag $msg $tr" }
            override fun d(tag: String, msg: String) { said += "d $tag $msg" }
            override fun d(tag: String, msg: String, tr: Throwable) { said += "d $tag $msg $tr" }
            override fun i(tag: String, msg: String) { said += "i $tag $msg" }
            override fun i(tag: String, msg: String, tr: Throwable) { said += "i $tag $msg $tr" }
            override fun w(tag: String, msg: String) { said += "w $tag $msg" }
            override fun w(tag: String, msg: String, tr: Throwable) { said += "w $tag $msg $tr" }
            override fun e(tag: String, msg: String) { said += "e $tag $msg" }
            override fun e(tag: String, msg: String, tr: Throwable) { said += "e $tag $msg $tr" }
        })
        org.maplibre.android.log.Logger.setVerbosity(org.maplibre.android.log.Logger.VERBOSE)
        val box = RouteBox(54.1, 4.0, 54.106, 4.02)
        val raw = instrumentation.targetContext.resources.openRawResource(R.raw.map_style).bufferedReader().use { it.readText() }
        val full = mapStyle(raw, MAP_COLORS.keys.associateWith { if (it == "map_land") "#ffffff" else if (it == "map_label") "#ff0000" else "#00ff00" }, listOf(RoutePoint(54.101, 4.002), RoutePoint(54.1015, 4.003)))
        fun small(layout: String, geometry: String) = """{"version":8,"glyphs":"https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf","sources":{"p":{"type":"geojson","data":{"type":"Feature","properties":{"name":"Madeupton"},"geometry":$geometry}}},"layers":[{"id":"b","type":"background","paint":{"background-color":"#ffffff"}},{"id":"t","type":"symbol","source":"p","layout":{"text-field":["get","name"],"text-font":["Noto Sans Regular"],"text-size":20$layout},"paint":{"text-color":"#ff0000"}}]}"""
        val point = """{"type":"Point","coordinates":[4.01,54.103]}"""
        val styles = mapOf(
            "full" to full,
            "point" to small("", point),
            "overlap" to small(""","text-allow-overlap":true,"text-ignore-placement":true""", point),
            "chinese" to small("", point).replace("Madeupton", "\u4e2d\u6587\u5b57"),
            "circle" to small("", point).replace(""""type":"symbol"""", """"type":"circle"""").replace(Regex(""""layout":\{.*\},"paint":\{"text-color""""), """"paint":{"circle-radius":9,"circle-color""""),
            "halo" to small("", point).replace(""""text-color":"#ff0000"""", """"text-color":"#ff0000","text-halo-color":"#ff0000","text-halo-width":3"""),
            "line" to small(""","symbol-placement":"line"""", """{"type":"LineString","coordinates":[[4.0,54.103],[4.02,54.103]]}"""),
        )
        val client = tileClient { tiles }
        val output = androidx.test.platform.app.InstrumentationRegistry.getArguments().getString("additionalTestOutputDir")!!
        for ((name, path) in listOf("probe-letters" to "fonts/Noto%20Sans%20Regular/0-255.pbf", "probe-tile" to "planet/made-up/14/8374/5267.pbf")) {
            val bytes = client.newCall(okhttp3.Request.Builder().url("https://tiles.openfreemap.org/$path").build()).execute().use { it.body!!.bytes() }
            File(output).mkdirs()
            File(output, "$name.png").writeBytes(bytes)
        }
        val report = styles.map { (name, style) ->
            StreetMap.forget(instrumentation.targetContext)
            tiles.asked.clear()
            val map = kotlinx.coroutines.runBlocking { StreetMap.draw(instrumentation.targetContext, StreetPicture(style, box, 340, 130, 2.625f), StreetMap.visit) }
            map?.let { com.haelan.android.savePicture(it, "probe-$name") }
            val red = map?.let { m -> IntArray(m.width * m.height).also { m.getPixels(it, 0, m.width, 0, 0, m.width, m.height) }.count { p -> (p shr 16 and 0xFF) > 200 && (p shr 8 and 0xFF) < 60 } }
            "$name: ${map?.width}x${map?.height} red=$red asked=${tiles.asked}"
        }
        error("PROBE\n" + report.joinToString("\n") + "\n" + said.distinct().take(40).joinToString("\n"))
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
