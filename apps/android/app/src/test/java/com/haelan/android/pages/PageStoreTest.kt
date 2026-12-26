package com.haelan.android.pages

import com.haelan.android.SoftwareWrap
import com.haelan.android.glance.GlanceStore
import com.haelan.android.glance.MemoryStorage
import com.haelan.android.glance.glanceFixture
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Many pages on the disk: whose they are, which ones stay, and that nothing about them can be read. */
class PageStoreTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val wrap = SoftwareWrap()
    private var now = 1_000_000_000L
    private val dir by lazy { folder.root.resolve("pages") }
    private val store: PageStore by lazy { store() }
    private val anna = Owner("https://h.example", "person-anna")
    private val bram = Owner("https://h.example", "person-bram")
    private val night = PageKey("night/2026-09-06")

    private fun store(maxPages: Int = 60, maxBytes: Long = 20L * 1024 * 1024): PageStore =
        PageStore(dir, wrap, { now }, maxPages, maxBytes)

    private fun page(json: String = """{"v":"one"}""", etag: String? = "\"v1\"") = PageStore.Kept(json, etag, 1234L)

    private fun files() = dir.listFiles().orEmpty().toList()

    /** Saves [key] a second after whatever was used before it. */
    private fun PageStore.saveNext(key: PageKey, page: PageStore.Kept = page()): Boolean {
        now += 1000
        return save(anna, key, page)
    }

    @Test
    fun `keeps what was saved`() {
        assertNull(store.load(anna, night))
        assertTrue(store.save(anna, night, page()))
        assertTrue(store.save(anna, PageKey("body-age"), page("""{"v":"two"}""", etag = null)))

        // A store of its own, as the next start of the app has.
        assertEquals(page(), store().load(anna, night))
        assertEquals(page("""{"v":"two"}""", etag = null), store().load(anna, PageKey("body-age")))
    }

    @Test
    fun `a second save replaces the first`() {
        store.save(anna, night, page())
        store.save(anna, night, page("""{"v":"two"}""", "\"v2\""))
        assertEquals(page("""{"v":"two"}""", "\"v2\""), store.load(anna, night))
        assertEquals(1, files().size)
    }

    @Test
    fun `answers nobody else and deletes nothing of theirs`() {
        store.save(anna, night, page())
        assertNull(store.load(bram, night))
        assertNull(store.load(anna.copy(server = "https://other.example"), night))
        assertEquals(page(), store.load(anna, night))
    }

    @Test
    fun `a file put in the place of another person's is deleted, not shown`() {
        store.save(anna, night, page())
        val annas = files().single()
        store.save(bram, night, page("""{"v":"bram"}"""))
        val brams = files().single { it != annas }
        annas.copyTo(brams, overwrite = true)

        assertNull(store.load(bram, night))
        assertFalse(brams.exists())
        assertTrue(annas.exists())
    }

    @Test
    fun `deletes a file it cannot open`() {
        store.save(anna, night, page())
        files().single().writeText("not a sealed record")
        assertNull(store.load(anna, night))
        assertEquals(0, files().size)

        store.save(anna, night, page())
        wrap.replaceKey()
        assertNull(store.load(anna, night))
        assertEquals(0, files().size)
    }

    @Test
    fun `a Keystore that is busy for a moment costs no page`() {
        store.save(anna, night, page())
        wrap.unwrapFailures = 1
        assertNull(store.load(anna, night))
        assertEquals(page(), store.load(anna, night))
    }

    @Test
    fun `a save that fails answers false and leaves the page before it`() {
        store.save(anna, night, page())
        wrap.failures = 1
        assertFalse(store.save(anna, night, page("""{"v":"two"}""")))
        assertEquals(page(), store.load(anna, night))
    }

    @Test
    fun `drops the page used longest ago when the sixty-first comes`() {
        val keys = (1..61).map { PageKey("workout/$it") }
        keys.take(60).forEach { store.saveNext(it) }
        assertEquals(60, files().size)
        // Opened again, so the second page is now the one used longest ago.
        now += 1000
        assertNotNull(store.load(anna, keys[0]))

        store.saveNext(keys[60])

        assertEquals(60, files().size)
        assertNull(store.load(anna, keys[1]))
        for (key in keys - keys[1]) assertNotNull("${key.path} is gone", store.load(anna, key))
    }

    @Test
    fun `keeps the glance whatever its age`() {
        val store = store(maxPages = 2)
        store.saveNext(PageKey.GLANCE)
        store.saveNext(PageKey("body-age"))
        store.saveNext(PageKey("more"))
        store.saveNext(night)

        assertNotNull(store.load(anna, PageKey.GLANCE))
        assertNotNull(store.load(anna, night))
        assertEquals(2, files().size)
    }

    @Test
    fun `stays under the byte limit`() {
        val big = page("""{"v":"${"x".repeat(1000)}"}""")
        // Two pages of about 1.3 kB fit, three do not.
        val store = store(maxBytes = 3500)
        val keys = (1..3).map { PageKey("workout/$it") }
        keys.forEach { assertTrue(store.saveNext(it, big)) }

        assertTrue(files().sumOf { it.length() } <= 3500)
        assertNull(store.load(anna, keys[0]))
        assertNotNull(store.load(anna, keys[1]))
        assertNotNull(store.load(anna, keys[2]))
    }

    @Test
    fun `a page larger than the whole store is not kept, and costs the others nothing`() {
        val store = store(maxBytes = 3500)
        store.saveNext(night)
        assertFalse(store.saveNext(PageKey("body-age"), page("""{"v":"${"x".repeat(4000)}"}""")))
        assertEquals(page(), store.load(anna, night))
        assertEquals(1, files().size)
    }

    @Test
    fun `a page saved after the phone's clock went back is not the one to go`() {
        val store = store(maxPages = 2)
        store.saveNext(PageKey("workout/1"))
        store.saveNext(PageKey("workout/2"))
        now -= 86_400_000

        assertTrue(store.save(anna, night, page()))

        assertNotNull(store.load(anna, night))
        assertNull(store.load(anna, PageKey("workout/1")))
    }

    @Test
    fun `what an unfinished write left behind is gone after the next one`() {
        store.save(anna, night, page())
        dir.resolve("left.new").writeText("half")
        store.save(anna, night, page())
        assertEquals(1, files().size)
    }

    @Test
    fun `clear leaves an empty folder`() {
        store.save(anna, PageKey.GLANCE, page())
        store.save(bram, night, page())
        dir.resolve("left.new").writeText("half")

        store.clear()

        assertEquals(emptyList<String>(), files().map { it.name })
        assertNull(store.load(anna, PageKey.GLANCE))
        // Clearing nothing, and saving again afterwards, both work.
        store.clear()
        assertTrue(store.save(anna, night, page()))
    }

    @Test
    fun `no file name or content shows a date, a path or a person`() {
        store.save(anna, night, page("""{"today":"2026-09-06","sleep":42137}""", "\"etag-1\""))
        store.save(anna, PageKey("sleep/period?range=30days&anchor=2026-09-06"), page("""{"asleep":42137}"""))

        for (file in files()) {
            val everything = file.name + file.readText(Charsets.ISO_8859_1)
            for (word in listOf("2026-09-06", "sleep", "night", "30days", "42137", "person-anna", "h.example", "etag")) {
                assertFalse("\"$word\" can be read on the disk", everything.contains(word))
            }
        }
        assertEquals(2, files().size)
    }

    private val oldFile = MemoryStorage()
    private val older = GlanceStore(oldFile)
    private val dashboard = glanceFixture("today.json")

    private fun updated() = PageStore(dir, wrap, { now }, older = older)

    @Test
    fun `the dashboard an older version kept is there on the first run after the update`() {
        older.save(anna.server, anna.personId, "\"v1\"", 1234L, dashboard)
        assertEquals(PageStore.Kept(dashboard, "\"v1\"", 1234L), updated().load(anna, PageKey.GLANCE))
        // It is a page of its own now, and the old file has gone.
        assertNull(older.load(anna.server, anna.personId))
        assertEquals(PageStore.Kept(dashboard, "\"v1\"", 1234L), store().load(anna, PageKey.GLANCE))
    }

    @Test
    fun `an older version's dashboard stands in for no other page and nobody else`() {
        older.save(anna.server, anna.personId, null, 1234L, dashboard)
        assertNull(updated().load(anna, night))
        assertNull(updated().load(bram, PageKey.GLANCE))
    }

    @Test
    fun `an older version's dashboard never replaces a newer one`() {
        store.save(anna, PageKey.GLANCE, page())
        older.save(anna.server, anna.personId, null, 1234L, dashboard)
        assertEquals(page(), updated().load(anna, PageKey.GLANCE))
        assertNull("nor does it stay behind", older.load(anna.server, anna.personId))
    }

    @Test
    fun `an older version's dashboard that cannot be saved is shown all the same`() {
        older.save(anna.server, anna.personId, null, 1234L, dashboard)
        wrap.failures = 1
        assertEquals(dashboard, updated().load(anna, PageKey.GLANCE)?.json)
        assertEquals("and again the next time", dashboard, updated().load(anna, PageKey.GLANCE)?.json)
    }
}
