package com.haelan.android.pages

import com.haelan.android.KeyWrap
import com.haelan.android.SoftwareWrap
import com.haelan.android.glance.GlanceRegistry
import com.haelan.android.glance.QueueDispatcher
import com.haelan.android.glance.forgetGlances
import com.haelan.android.pages.PageState.Problem
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * What a page draws and what the phone keeps, driven through a fake server and a store on the disk.
 *
 * On [Dispatchers.Unconfined] every call has finished by the time it returns. The tests about two
 * reads at once use [QueueDispatcher], to finish them in the order they need.
 */
class PageLoaderTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val server = FakeServer()
    private val owner = Owner("https://h.example", "p1")
    private var now = 500L
    private val logged = mutableListOf<String>()
    private val store by lazy { PageStore(folder.root, SoftwareWrap(), { now }) }
    private val loader: PageLoader by lazy { loader() }

    private val night = PageKey("night/2026-09-06")
    private val body = """{"v":"fresh"}"""

    private fun loader(dispatcher: CoroutineDispatcher = Dispatchers.Unconfined, store: PageStore = this.store): PageLoader =
        PageLoader(PageClient(owner, "session", server), store, owner, { now }, dispatcher, log = { logged += it })

    private fun v(json: String): String = JSONObject(json).getString("v")

    private fun storedEarlier(key: PageKey = night, json: String = """{"v":"stored"}""") =
        store.save(owner, key, PageStore.Kept(json, "\"v1\"", 100L))

    @Test
    fun `draws the stored page before the server answers`() {
        storedEarlier()
        val queue = QueueDispatcher()
        val loader = loader(queue)
        val page = loader.open(night, ::v)
        assertEquals(PageState<String>(null, null, reachable = true, loading = true, problem = null), page.value)

        var whenAsked: PageState<String>? = null
        server.onAsk = { whenAsked = page.value }
        server.answer(night.path, body, "\"v2\"")
        queue.runFirst()

        assertEquals(PageState("stored", 100L, reachable = true, loading = true, problem = null), whenAsked)
        assertEquals(listOf(FakeServer.Asked(night.path, "\"v1\"")), server.asked)
        assertEquals(PageState("fresh", 500L, reachable = true, loading = false, problem = null), page.value)
        assertEquals(PageStore.Kept(body, "\"v2\"", 500L), store.load(owner, night))
    }

    @Test
    fun `a 304 keeps the page and moves its time`() {
        storedEarlier()
        server.unchanged(night.path)
        val page = loader.open(night, ::v)

        assertEquals(PageState("stored", 500L, reachable = true, loading = false, problem = null), page.value)
        assertEquals(PageStore.Kept("""{"v":"stored"}""", "\"v1\"", 500L), store.load(owner, night))
    }

    @Test
    fun `unreachable keeps the page and says so`() {
        storedEarlier()
        server.unreachable(night.path)
        val page = loader.open(night, ::v)
        assertEquals(PageState("stored", 100L, reachable = false, loading = false, problem = null), page.value)

        server.unreachable("body-age")
        val never = loader.open(PageKey("body-age"), ::v)
        assertEquals(PageState<String>(null, null, reachable = false, loading = false, problem = null), never.value)
    }

    @Test
    fun `a refresh sends the ETag of what is drawn, and draws the answer`() {
        server.answer(night.path, """{"v":"one"}""", "\"v1\"")
        val page = loader.open(night, ::v)
        server.answer(night.path, body, "\"v2\"")
        now = 900L
        runBlocking { loader.refresh(night) }

        assertEquals(listOf(null, "\"v1\""), server.asked.map { it.etag })
        assertEquals(PageState("fresh", 900L, reachable = true, loading = false, problem = null), page.value)
    }

    @Test
    fun `an answer for a page left behind is stored under its own key and never emitted on another`() {
        val queue = QueueDispatcher()
        val loader = loader(queue)
        val next = PageKey("night/2026-09-05")
        server.answer(night.path, """{"v":"the sixth"}""")
        server.answer(next.path, """{"v":"the fifth"}""")
        val left = loader.open(night, ::v)
        val shown = loader.open(next, ::v)
        val drawn = mutableListOf<String?>()
        CoroutineScope(Dispatchers.Unconfined).launch { shown.collect { drawn += it.value } }

        // The page swiped to answers first, then the one left behind.
        queue.runLast()
        queue.runFirst()

        assertEquals("the fifth", shown.value.value)
        assertFalse("the page left behind was drawn: $drawn", "the sixth" in drawn)
        assertEquals("the sixth", left.value.value)
        assertEquals("""{"v":"the sixth"}""", store.load(owner, night)?.json)
        assertEquals("""{"v":"the fifth"}""", store.load(owner, next)?.json)
    }

    @Test
    fun `an answer older than the one drawn is neither drawn nor stored`() {
        val queue = QueueDispatcher()
        val loader = loader(queue)
        server.answer(night.path, """{"v":"first"}""")
        val page = loader.open(night, ::v)
        queue.runFirst()

        val screen = CoroutineScope(Dispatchers.Unconfined)
        screen.launch { loader.refresh(night) }
        screen.launch { loader.refresh(night) }
        server.answer(night.path, """{"v":"after the sync"}""")
        server.answer(night.path, """{"v":"before the sync"}""")
        queue.runLast()
        assertFalse("the newest answer is there, so nothing is loading", page.value.loading)
        queue.runFirst()

        assertEquals("after the sync", page.value.value)
        assertEquals("""{"v":"after the sync"}""", store.load(owner, night)?.json)
    }

    @Test
    fun `a loader closed while an answer is on its way saves nothing and emits nothing`() {
        server.answer(night.path, body)
        server.onAsk = { loader.close() }
        val page = loader.open(night, ::v)

        assertEquals(PageState<String>(null, null, reachable = true, loading = false, problem = null), page.value)
        assertNull(store.load(owner, night))
    }

    @Test
    fun `a closed loader asks nothing more, and a refresh returns`() {
        storedEarlier()
        loader.close()
        val page = loader.open(night, ::v)
        runBlocking { loader.refresh(night) }

        assertEquals(emptyList<FakeServer.Asked>(), server.asked)
        assertEquals(PageState<String>(null, null, reachable = true, loading = false, problem = null), page.value)
    }

    @Test
    fun `signing out while a page loads leaves the folder empty`() {
        storedEarlier(PageKey("body-age"))
        val registry = GlanceRegistry()
        registry.register(loader)
        server.answer(night.path, body)
        server.onAsk = { forgetGlances(registry, clearPages = store::clear) {} }
        loader.open(night, ::v)

        assertEquals(emptyList<String>(), folder.root.list()!!.toList())
    }

    @Test
    fun `closing waits for a page being saved, so clearing afterwards is final`() {
        val saving = CountDownLatch(1)
        val release = CountDownLatch(1)
        val software = SoftwareWrap()
        val slow = object : KeyWrap by software {
            override fun wrap(key: ByteArray): ByteArray {
                saving.countDown()
                release.await(10, TimeUnit.SECONDS)
                return software.wrap(key)
            }
        }
        val store = PageStore(folder.root, slow, { now })
        val loader = loader(Dispatchers.IO, store)
        server.answer(night.path, body)
        loader.open(night, ::v)
        assertTrue(saving.await(10, TimeUnit.SECONDS))

        val closing = thread { loader.close() }
        closing.join(300)
        assertTrue("close returned with a save under way", closing.isAlive)
        release.countDown()
        closing.join(10_000)
        store.clear()

        assertEquals(emptyList<String>(), folder.root.list()!!.toList())
    }

    @Test
    fun `a missing route is ServerTooOld, no_such_night is Nothing, a nearest day is passed on, 401 is SignedOut`() {
        fun problemOf(path: String, status: Int, body: String): Problem? {
            server.refuse(path, status, body)
            val state = loader.open(PageKey(path), ::v).value
            assertTrue(state.reachable)
            assertFalse(state.loading)
            return state.problem
        }
        assertEquals(Problem.ServerTooOld, problemOf("more", 404, errorBody("not_found")))
        assertEquals(Problem.Nothing, problemOf(night.path, 404, errorBody("no_such_night")))
        assertEquals(Problem.Nearest("2026-09-04"), problemOf("glance?day=2026-09-06", 404, """{"nearest":"2026-09-04"}"""))
        assertEquals(Problem.SignedOut, problemOf("body-age", 401, errorBody("no_session")))
    }

    @Test
    fun `a 400 to range=30days is ServerTooOld, a 400 to a future day is Refused`() {
        val month = PageKey("sleep/period?range=30days&anchor=2026-09-06")
        server.refuse(month.path, 400, errorBody("config", "range must be one of week, month"))
        assertEquals(Problem.ServerTooOld, loader.open(month, ::v).value.problem)

        server.refuse("glance?day=2026-09-09", 400, errorBody("config", "that day is in the future"))
        assertEquals(Problem.Refused("that day is in the future"), loader.open(PageKey("glance?day=2026-09-09"), ::v).value.problem)
    }

    @Test
    fun `a lost session keeps the page, and a night the server no longer has goes`() {
        storedEarlier()
        server.refuse(night.path, 401, errorBody("no_session"))
        val page = loader.open(night, ::v)
        assertEquals("stored", page.value.value)
        assertEquals(Problem.SignedOut, page.value.problem)

        server.refuse(night.path, 404, errorBody("no_such_night"))
        runBlocking { loader.refresh(night) }
        assertNull(page.value.value)
        assertEquals(Problem.Nothing, page.value.problem)
        assertNull(store.load(owner, night))
    }

    @Test
    fun `an answer after a problem takes the problem away`() {
        server.refuse(night.path, 404, errorBody("not_found"))
        val page = loader.open(night, ::v)
        server.answer(night.path, body)
        runBlocking { loader.refresh(night) }
        assertEquals(PageState("fresh", 500L, reachable = true, loading = false, problem = null), page.value)
    }

    @Test
    fun `a stored page this version cannot read is asked for without its ETag`() {
        storedEarlier(json = """{"old":"shape"}""")
        server.unreachable(night.path)
        val page = loader.open(night, ::v)

        assertEquals(listOf(FakeServer.Asked(night.path, null)), server.asked)
        assertNull(page.value.value)
        assertNull(store.load(owner, night))
    }

    @Test
    fun `an answer the page cannot read is not stored, and means an old server only when there is no page`() {
        server.answer(night.path, """{"other":"shape"}""", "\"v9\"")
        val page = loader.open(night, ::v)
        assertEquals(Problem.ServerTooOld, page.value.problem)
        assertNull(store.load(owner, night))

        server.answer(night.path, body, "\"v1\"")
        runBlocking { loader.refresh(night) }
        server.answer(night.path, """{"other":"shape"}""", "\"v9\"")
        runBlocking { loader.refresh(night) }
        assertEquals(PageState("fresh", 500L, reachable = false, loading = false, problem = null), page.value)
        assertEquals("\"v1\"", store.load(owner, night)?.etag)
    }

    @Test
    fun `two parts of a screen can read the same page each in their own way`() {
        server.answer(night.path, """{"v":"fresh","n":7}""")
        val words = loader.open(night, ::v)
        server.unreachable(night.path)
        val number = loader.open(night) { JSONObject(it).getInt("n") }

        assertEquals("fresh", words.value.value)
        assertEquals(7, number.value.value)
    }

    @Test
    fun `a part that cannot read the page takes nothing from the part that can`() {
        val number = { json: String -> JSONObject(json).getInt("n") }
        server.answer(night.path, body, "\"v1\"")
        val words = loader.open(night, ::v)

        server.unreachable(night.path)
        val offline = loader.open(night, number)
        assertNull(offline.value.value)
        assertEquals("fresh", words.value.value)
        assertEquals(body, store.load(owner, night)?.json)

        server.unchanged(night.path)
        runBlocking { loader.refresh(night) }
        assertEquals(Problem.ServerTooOld, offline.value.problem)
        assertEquals(PageState("fresh", 500L, reachable = true, loading = false, problem = null), words.value)
        assertEquals("\"v1\"", server.asked.last().etag)
    }

    @Test
    fun `a page opened while its answer is being read is drawn too`() {
        val queue = QueueDispatcher()
        val loader = loader(queue)
        var second: StateFlow<PageState<String>>? = null
        server.answer(night.path, body)
        server.unreachable(night.path)
        val first = loader.open(night) { json ->
            // Opened, and out of reach, before the first one has finished reading.
            if (second == null) {
                second = loader.open(night, ::v)
                queue.runFirst()
            }
            v(json)
        }
        queue.runFirst()

        assertEquals("fresh", first.value.value)
        assertEquals("fresh", second?.value?.value)
        assertEquals(false, second?.value?.loading)
    }

    @Test
    fun `a stored copy read slowly does not bring back a night the server no longer has`() {
        storedEarlier()
        val queue = QueueDispatcher()
        val loader = loader(queue)
        server.refuse(night.path, 404, errorBody("no_such_night"))
        server.unreachable(night.path)
        var overtaken = false
        val page = loader.open(night) { json ->
            if (!overtaken) {
                overtaken = true
                queue.runFirst()
            }
            v(json)
        }
        CoroutineScope(Dispatchers.Unconfined).launch { loader.refresh(night) }
        queue.runFirst()

        assertTrue(overtaken)
        assertNull(page.value.value)
        assertEquals(Problem.Nothing, page.value.problem)
        assertNull(store.load(owner, night))
    }

    @Test
    fun `a refresh between a night going and its file going does not draw the file`() {
        storedEarlier()
        val queue = QueueDispatcher()
        val loader = loader(queue)
        server.refuse(night.path, 404, errorBody("no_such_night"))
        server.unreachable(night.path)
        val page = loader.open(night, ::v)
        val screen = CoroutineScope(Dispatchers.Unconfined)
        screen.launch { loader.refresh(night) }
        var between = false
        screen.launch {
            page.collect {
                if (it.problem == Problem.Nothing && !between) {
                    between = true
                    queue.runFirst()
                }
            }
        }
        queue.runFirst()

        assertTrue(between)
        assertNull(page.value.value)
        assertNull(store.load(owner, night))
    }

    @Test
    fun `a loader closed between drawing and saving saves nothing`() {
        val queue = QueueDispatcher()
        val loader = loader(queue)
        server.answer(night.path, body)
        val page = loader.open(night, ::v)
        var drawn = false
        CoroutineScope(Dispatchers.Unconfined).launch {
            page.collect {
                if (it.value == "fresh") {
                    drawn = true
                    loader.close()
                }
            }
        }
        queue.runFirst()

        assertTrue(drawn)
        assertNull("the page of somebody who signed out is still drawn", page.value.value)
        assertNull(store.load(owner, night))
    }

    @Test
    fun `an older answer that reaches the disk last does not replace the newer one`() {
        val queue = QueueDispatcher()
        val loader = loader(queue)
        server.answer(night.path, """{"v":"older"}""")
        server.answer(night.path, """{"v":"newer"}""")
        val page = loader.open(night, ::v)
        val screen = CoroutineScope(Dispatchers.Unconfined)
        screen.launch { loader.refresh(night) }
        var overtaken = false
        screen.launch {
            page.collect {
                // Drawn, not saved yet: the newer read now runs from start to finish.
                if (it.value == "older" && !overtaken) {
                    overtaken = true
                    queue.runFirst()
                }
            }
        }
        queue.runFirst()

        assertTrue(overtaken)
        assertEquals("newer", page.value.value)
        assertEquals("""{"v":"newer"}""", store.load(owner, night)?.json)
    }

    @Test
    fun `after midnight the key follows the glance, not the phone`() {
        // Ten past twelve on the seventh, by the phone; the server has not said so yet.
        now = Instant.parse("2026-09-07T00:10:00Z").toEpochMilli()
        val lastNight = { today: String -> PageKey("night/$today") }
        assertNull("there is no today before a glance has named it", loader.keyForToday(lastNight))

        storedEarlier(PageKey.GLANCE, """{"v":"stored","today":"2026-09-06"}""")
        server.unreachable("glance")
        val glance = loader.open(PageKey.GLANCE, ::v)
        assertEquals(PageKey("night/2026-09-06"), loader.keyForToday(lastNight))

        // A finished day opened from the strip is not today.
        server.answer("glance?day=2026-09-01", """{"v":"past","today":"2026-09-01"}""")
        loader.open(PageKey("glance?day=2026-09-01"), ::v)
        assertEquals(PageKey("night/2026-09-06"), loader.keyForToday(lastNight))

        server.answer("glance", """{"v":"new day","today":"2026-09-07"}""")
        runBlocking { loader.refresh(PageKey.GLANCE) }
        assertEquals("new day", glance.value.value)
        assertEquals(PageKey("night/2026-09-07"), loader.keyForToday(lastNight))
    }

    private val yesterday = PageKey("weight/period?range=30days&anchor=2026-09-05")
    private val weight = PageKey("weight/period?range=30days&anchor=2026-09-06")

    /** The loader hears from the server that it is 6 September. */
    private fun todayIsThe6th() {
        server.answer("glance", """{"today":"2026-09-06"}""")
        loader.open(PageKey.GLANCE) { it }
    }

    @Test
    fun `a page not opened yet today shows yesterday's without a connection, and says of when`() {
        storedEarlier(PageKey("weight/period?range=30days&anchor=2026-08-20"), """{"v":"older still"}""")
        storedEarlier(yesterday, """{"v":"yesterday"}""")
        // Of another span, and of a day after today: neither is this page.
        storedEarlier(PageKey("weight/period?range=90days&anchor=2026-09-05"), """{"v":"another span"}""")
        storedEarlier(PageKey("weight/period?range=30days&anchor=2026-09-07"), """{"v":"tomorrow"}""")
        var whileAsking: PageState<String>? = null
        lateinit var page: StateFlow<PageState<String>>
        val queue = QueueDispatcher()
        server.unreachable(weight.path)
        server.onAsk = { if (it == weight.path) whileAsking = page.value }
        val slow = loader(queue)
        server.answer("glance", """{"today":"2026-09-06"}""")
        slow.open(PageKey.GLANCE) { it }
        queue.runFirst()
        page = slow.open(weight, ::v)
        queue.runFirst()

        assertNull("not before it is known that there is no connection", checkNotNull(whileAsking).value)
        assertEquals(PageState("yesterday", 100L, reachable = false, loading = false, problem = null, older = true), page.value)
        assertNull("it is not today's page", store.load(owner, weight))
    }

    @Test
    fun `yesterday's figures make way for today's, whose ETag they never send`() = runBlocking {
        storedEarlier(yesterday, """{"v":"yesterday"}""")
        todayIsThe6th()
        server.unreachable(weight.path)
        val page = loader.open(weight, ::v)
        assertEquals("yesterday", page.value.value)

        server.answer(weight.path, body, "\"v2\"")
        loader.refresh(weight)
        assertEquals(PageState("fresh", 500L, reachable = true, loading = false, problem = null), page.value)
        assertEquals(listOf(null, null), server.asked.filter { it.path == weight.path }.map { it.etag })
        assertEquals("""{"v":"yesterday"}""", store.load(owner, yesterday)?.json)

        server.unreachable(weight.path)
        loader.refresh(weight)
        assertEquals("fresh", page.value.value)
    }

    @Test
    fun `yesterday's figures do not stay under what the server says about today`() = runBlocking {
        storedEarlier(yesterday, """{"v":"yesterday"}""")
        todayIsThe6th()
        val answers = listOf<Pair<Problem, () -> Unit>>(
            Problem.ServerTooOld to { server.refuse(weight.path, 400, errorBody("bad_range")) },
            Problem.ServerTooOld to { server.answer(weight.path, "{}") },
            Problem.Nothing to { server.refuse(weight.path, 404, errorBody("no_such_page")) },
        )
        for ((problem, answer) in answers) {
            server.unreachable(weight.path)
            val page = loader.open(weight, ::v)
            assertEquals("yesterday", page.value.value)
            answer()
            loader.refresh(weight)
            assertEquals(PageState<String>(null, null, reachable = true, loading = false, problem = problem), page.value)
        }
    }

    @Test
    fun `a past day somebody chose is never another day`() {
        storedEarlier(PageKey("night/2026-09-03"))
        todayIsThe6th()
        val chosen = PageKey("night/2026-09-04")
        server.unreachable(chosen.path)
        assertEquals(PageState<String>(null, null, reachable = false, loading = false, problem = null), loader.open(chosen, ::v).value)
    }

    @Test
    fun `a part that stands beside today's figures is not yesterday's`() {
        storedEarlier(PageKey("activity/day/2026-09-05"))
        todayIsThe6th()
        val day = PageKey("activity/day/2026-09-06")
        server.unreachable(day.path)
        assertNull(loader.open(day, older = false, ::v).value.value)
        server.unreachable(day.path)
        assertEquals("stored", loader.open(day, ::v).value.value)
    }

    @Test
    fun `before the server has named today no day is taken for one before it`() {
        storedEarlier(yesterday)
        server.unreachable(weight.path)
        assertNull(loader.open(weight, ::v).value.value)
    }

    @Test
    fun `the days before today, the last one first, and only of a page that asks for today`() {
        val today = "2026-03-01"
        assertEquals(
            listOf("night/2026-02-28", "night/2026-02-27"),
            PageKey("night/$today").before(today).take(2).map { it.path }.toList(),
        )
        assertEquals(31, PageKey("night/$today").before(today).count())
        for (path in listOf("glance", "body-age", "night/2026-02-28", "glance/calendar?month=2026-03")) {
            assertEquals(path, 0, PageKey(path).before(today).count())
        }
    }

    @Test
    fun `nothing about the page or its figures reaches the log`() {
        server.onAsk = { throw IllegalStateException("resting heart rate 58 on 2026-09-06") }
        server.answer(night.path, body)
        val page = loader.open(night, ::v)

        assertFalse(page.value.loading)
        assertFalse(page.value.reachable)
        assertEquals(listOf("a page could not be read: IllegalStateException"), logged)
    }
}
