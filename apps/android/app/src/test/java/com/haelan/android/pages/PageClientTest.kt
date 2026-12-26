package com.haelan.android.pages

import com.haelan.android.InstanceClient
import com.haelan.android.InstanceClient.Outcome
import com.haelan.android.glance.GlanceClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** One request for any page, and every answer it can get as a case a page can draw. */
class PageClientTest {

    private val server = FakeServer()
    private val client = PageClient(Owner("https://h.example", "p1"), "session", server)
    private val night = PageKey("night/2026-09-06")

    private fun refusedWith(key: PageKey, status: Int, body: String): PageRead {
        server.refuse(key.path, status, body)
        return client.get(key, null)
    }

    @Test
    fun `asks under the person, with the cookie and the ETag`() {
        val sent = mutableListOf<List<Any?>>()
        val transport = GlanceClient.Transport { server, path, cookie, headers ->
            sent += listOf(server, path, cookie, headers)
            Outcome.Ok(InstanceClient.Reply(304, "", emptyMap()))
        }
        val client = PageClient(Owner("https://h.example", "p1"), "session", transport)
        val key = PageKey("sleep/period?range=30days&anchor=2026-09-06")

        client.get(key, "\"v1\"")
        client.get(key, null)

        val path = "/api/v1/p/p1/sleep/period?range=30days&anchor=2026-09-06"
        assertEquals(listOf("https://h.example", path, "session", mapOf("If-None-Match" to "\"v1\"")), sent[0])
        assertEquals(listOf("https://h.example", path, "session", emptyMap<String, String>()), sent[1])
    }

    @Test
    fun `a body comes back as it was sent, with its ETag, and a 304 as not modified`() {
        server.answer(night.path, """{"v":1}""", "\"v1\"")
        assertEquals(PageRead.Fresh("""{"v":1}""", "\"v1\""), client.get(night, null))
        server.unchanged(night.path)
        assertEquals(PageRead.NotModified, client.get(night, "\"v1\""))
    }

    @Test
    fun `a page that is not the server's is no answer`() {
        server.answer(night.path, "<html>Sign in to the hotel network</html>")
        assertTrue(client.get(night, null) is PageRead.Unreachable)
        server.answer(night.path, "")
        assertTrue(client.get(night, null) is PageRead.Unreachable)
    }

    @Test
    fun `a 404 tells an empty day, a missing night and a missing route apart`() {
        assertEquals(PageRead.Nearest("2026-09-04"), refusedWith(PageKey("glance?day=2026-09-06"), 404, """{"nearest":"2026-09-04"}"""))
        assertEquals(PageRead.Nothing, refusedWith(night, 404, errorBody("no_such_night")))
        assertEquals(PageRead.Nothing, refusedWith(PageKey("workout/w1"), 404, errorBody("no_such_session")))
        assertEquals(PageRead.TooOld, refusedWith(PageKey("more"), 404, errorBody("not_found")))
        assertEquals(PageRead.TooOld, refusedWith(PageKey("more"), 404, """{"nearest":null}"""))
        assertEquals(PageRead.TooOld, refusedWith(PageKey("more"), 404, "<html>404</html>"))
    }

    @Test
    fun `a 400 to a rolling range is an old server, and to anything else a refusal`() {
        for (range in listOf("7days", "30days", "90days", "12months")) {
            val body = errorBody("config", "range must be one of week, month, 3months, year")
            assertEquals(PageRead.TooOld, refusedWith(PageKey("sleep/period?range=$range&anchor=2026-09-06"), 400, body))
            assertEquals(PageRead.TooOld, refusedWith(PageKey("sleep/period?anchor=2026-09-06&range=$range"), 400, body))
        }
        val body = errorBody("config", "that day is in the future")
        assertEquals(PageRead.Refused("that day is in the future"), refusedWith(PageKey("glance?day=2026-09-09"), 400, body))
        assertEquals(PageRead.Refused("that day is in the future"), refusedWith(PageKey("sleep/period?range=week"), 400, body))
    }

    @Test
    fun `a 401 is a lost session, and any other status no answer`() {
        assertEquals(PageRead.Unauthorised, refusedWith(night, 401, errorBody("no_session")))
        assertTrue(refusedWith(night, 503, errorBody("database_busy")) is PageRead.Unreachable)
        server.unreachable(night.path)
        assertTrue(client.get(night, null) is PageRead.Unreachable)
    }
}
