package com.haelan.android.pages

import com.haelan.android.SoftwareWrap
import com.haelan.android.glance.QueueDispatcher
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The pages fetched before anybody opens them. */
class PrefetchTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val server = FakeServer()
    private val owner = Owner("https://h.example", "p1")
    private val store by lazy { PageStore(folder.root, SoftwareWrap(), { 500L }) }
    private val keys = listOf(PageKey("glance"), PageKey("night/2026-09-06"), PageKey("body-age"))

    private fun loader(dispatcher: CoroutineDispatcher = Dispatchers.Unconfined) =
        PageLoader(PageClient(owner, "session", server), store, owner, { 500L }, dispatcher, log = {})

    private fun askedPaths() = server.asked.map { it.path }

    @Test
    fun `asks for one page at a time and stores each`() {
        val queue = QueueDispatcher()
        keys.forEach { server.answer(it.path, """{"v":1}""") }
        val run = CoroutineScope(Dispatchers.Unconfined).launch { Prefetch(loader(queue)).run(keys) }

        for (count in 1..keys.size) {
            assertEquals("a read waits for the one before it", 1, queue.tasks.size)
            queue.runFirst()
            assertEquals(keys.take(count).map { it.path }, askedPaths())
        }
        assertTrue(run.isCompleted)
        keys.forEach { assertNotNull(store.load(owner, it)) }
    }

    @Test
    fun `stops at the first page out of reach`() {
        server.answer("glance", """{"v":1}""")
        server.unreachable("night/2026-09-06")
        assertFalse(runBlocking { Prefetch(loader()).run(keys) })
        assertEquals(listOf("glance", "night/2026-09-06"), askedPaths())
    }

    @Test
    fun `goes on after a page the server does not have, and stops when the session is gone`() {
        server.refuse("glance", 404, errorBody("not_found"))
        assertTrue(runBlocking { Prefetch(loader()).run(keys.take(1)) })
        server.asked.clear()
        server.refuse("glance", 404, errorBody("not_found"))
        server.refuse("night/2026-09-06", 401, errorBody("no_session"))
        runBlocking { Prefetch(loader()).run(keys) }
        assertEquals(listOf("glance", "night/2026-09-06"), askedPaths())
    }

    @Test
    fun `asks for nothing more once the loader is closed`() {
        val loader = loader()
        server.answer("glance", """{"v":1}""")
        server.onAsk = { loader.close() }
        runBlocking { Prefetch(loader).run(keys) }
        assertEquals(listOf("glance"), askedPaths())
    }

    @Test
    fun `asks with the stored ETag`() {
        store.save(owner, keys[0], PageStore.Kept("""{"v":1}""", "\"v1\"", 100L))
        server.unchanged("glance")
        runBlocking { Prefetch(loader()).run(keys.take(1)) }
        assertEquals(listOf(FakeServer.Asked("glance", "\"v1\"")), server.asked)
        assertEquals(500L, store.load(owner, keys[0])?.fetchedAtMs)
    }
}
