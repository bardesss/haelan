package com.haelan.android.workout

import com.haelan.android.InstanceClient
import com.haelan.android.InstanceClient.Outcome
import com.haelan.android.glance.GlanceClient
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException

/** What the map library is handed, and when it is asked at all. */
class MapStyleTest {

    private val file: String = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/res/raw/map_style.json") }.first { it.isFile }.readText()

    private val colors = MAP_COLORS.keys.associateWith { "[$it]" }

    @Test
    fun `every name of a colour becomes that colour, and the route is the activity's`() {
        val style = mapStyle(file, colors, listOf(RoutePoint(54.1, 4.0), RoutePoint(54.2, 4.5)))
        for (name in MAP_COLORS.keys) {
            assertFalse("$name is still a name", "\"$name\"" in style)
            assertTrue("$name is not drawn", "\"[$name]\"" in style)
        }
        val sources = JSONObject(style).getJSONObject("sources")
        fun geometry(at: JSONObject) = at.getJSONObject("geometry").getJSONArray("coordinates").toString()
        assertEquals("[[4,54.1],[4.5,54.2]]", geometry(sources.getJSONObject("workout-route").getJSONObject("data")).replace("4.0", "4"))
        val start = sources.getJSONObject("workout-route-markers").getJSONObject("data").getJSONArray("features")
        assertEquals(1, start.length())
        assertEquals("[4,54.1]", geometry(start.getJSONObject(0)).replace("4.0", "4"))
    }

    @Test
    fun `the credit is the website's, link for link`() {
        assertEquals(
            listOf(
                Credit("OpenFreeMap", "https://openfreemap.org"),
                Credit(" ", null),
                Credit("© OpenMapTiles", "https://www.openmaptiles.org/"),
                Credit(" Data from ", null),
                Credit("OpenStreetMap", "https://www.openstreetmap.org/copyright"),
            ),
            mapCredit(file),
        )
    }

    @Test
    fun `a route over the date line is in one box, and a small one has streets around it`() {
        val box = routeBox(listOf(RoutePoint(10.0, 179.99), RoutePoint(10.1, -179.99)).inOnePiece())
        assertEquals(179.99, box.west, 1e-9)
        assertEquals(180.01, box.east, 1e-9)
        assertEquals(10.0, box.south, 1e-9)
        assertEquals(10.1, box.north, 1e-9)
        val court = routeBox(listOf(RoutePoint(10.0, 20.0), RoutePoint(10.0, 20.0)))
        assertEquals(0.002, court.north - court.south, 1e-9)
        assertEquals(20.0, (court.west + court.east) / 2, 1e-9)
        assertTrue(emptyList<RoutePoint>().inOnePiece().isEmpty())
    }

    @Test
    fun `only a yes from the server puts streets under a route`() {
        val asked = mutableListOf<List<Any?>>()
        fun allowed(answer: Outcome<InstanceClient.Reply>) = runBlocking {
            streetsAllowed("https://h.example", "session", GlanceClient.Transport { server, path, cookie, _ ->
                asked += listOf(server, path, cookie)
                answer
            })
        }
        fun says(body: String) = allowed(Outcome.Ok(InstanceClient.Reply(200, body, emptyMap())))
        assertTrue(says("""{"enabled":true}"""))
        assertEquals(listOf("https://h.example", "/api/settings/route-basemap", "session"), asked.single())
        for (body in listOf("""{"enabled":false}""", """{"enabled":"true"}""", "{}", "", "<html>Sign in to the hotel network</html>")) {
            assertFalse(body, says(body))
        }
        assertFalse(allowed(Outcome.Failed(IOException("no route"))))
        assertFalse(allowed(Outcome.Failed(InstanceClient.InstanceHttpException(401, ""))))
    }

    @Test
    fun `the map fetches from one place`() {
        assertTrue(isTileServer("https://tiles.openfreemap.org/planet".toHttpUrl()))
        for (url in listOf("http://tiles.openfreemap.org/planet", "https://openfreemap.org/", "https://tiles.openfreemap.org.example/planet", "https://demotiles.maplibre.org/style.json")) {
            assertFalse(url, isTileServer(url.toHttpUrl()))
        }
        val client = tileClient { error("asked for an answer") }
        assertThrows(IOException::class.java) { client.newCall(Request.Builder().url("https://demotiles.maplibre.org/style.json").build()).execute() }
        assertFalse("a redirect leads elsewhere", client.followRedirects || client.followSslRedirects)
    }
}
