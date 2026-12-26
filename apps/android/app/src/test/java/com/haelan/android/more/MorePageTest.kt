package com.haelan.android.more

import com.haelan.android.SyncRunState
import com.haelan.android.glance.WorthNoting
import com.haelan.android.glance.format.DUTCH_TEXT
import com.haelan.android.glance.format.ENGLISH_TEXT
import com.haelan.android.glance.format.MapStrings
import com.haelan.android.sync.SyncGroupName
import com.haelan.android.sync.SyncRow
import com.haelan.android.sync.SyncUi
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId
import java.util.Locale

class MorePageTest {

    private val full = """{
        "bodyAge": {"years": 39.7},
        "health": {"outside": 2, "of": 5, "localDate": "2026-09-06"},
        "weight": {"grams": 84200, "localDate": "2026-09-06"},
        "nutrition": {"kcal": 1940, "localDate": "2026-09-05"},
        "logbook": {"today": 1},
        "records": {"newest": {"of": "session", "category": "walk", "kind": "most-climb"}, "value": 309}
    }"""

    private val nothing =
        """{"bodyAge":null,"health":null,"weight":null,"nutrition":null,"logbook":{"today":0},"records":null}"""

    /** The texts More adds to the glance's own; the resource files are held to the website's elsewhere. */
    private val english = MoreWords(
        MapStrings(
            ENGLISH_TEXT + mapOf(
                "more_health_figure" to "{{outside}} of {{of}}",
                "more_logged_today" to "{{count}} today",
                "more_status_ok" to "all sources up to date",
                "more_status_syncing" to "syncing",
                "more_status_none" to "nothing connected yet",
                "more_status_problems_one" to "{{count}} problem",
                "more_status_problems_other" to "{{count}} problems",
                "sync_working" to "Syncing",
                "status_never" to "Never synced",
            ),
        ),
        Locale.ENGLISH,
    )
    private val dutch = MoreWords(
        MapStrings(DUTCH_TEXT + mapOf("more_health_figure" to "{{outside}} van {{of}}", "more_logged_today" to "{{count}} vandaag")),
        Locale.forLanguageTag("nl-NL"),
    )

    @Test
    fun `every tile gets its page's own number`() {
        val page = MorePage.parse(full)
        assertEquals("39.7", english.bodyAge(page))
        assertEquals("2 of 5", english.health(page))
        assertEquals("84.2\u00A0kg", english.weight(page))
        assertEquals("1,940\u00A0kcal", english.nutrition(page))
        assertEquals("1 today", english.logbook(page))
        assertEquals("309\u00A0m", english.record(page))

        assertEquals("39,7", dutch.bodyAge(page))
        assertEquals("2 van 5", dutch.health(page))
        assertEquals("84,2\u00A0kg", dutch.weight(page))
        assertEquals("1.940\u00A0kcal", dutch.nutrition(page))
        assertEquals("1 vandaag", dutch.logbook(page))
    }

    @Test
    fun `a number of another day than today says which`() {
        val page = MorePage.parse(full)
        assertNull(english.day(page.healthDay, today = "2026-09-06"))
        assertEquals("Sun, Sep 6", english.day(page.healthDay, today = "2026-09-07"))
        assertEquals("Sun, Sep 6", english.day(page.weightDay, today = "2026-09-07"))
        assertEquals("Sat, Sep 5", english.day(page.kcalDay, today = "2026-09-06"))
        assertNull(english.day(MorePage.parse(nothing).healthDay, today = "2026-09-06"))
    }

    @Test
    fun `somebody new has empty tiles and no Nutrition`() {
        val page = MorePage.parse(nothing)
        assertFalse(page.hasNutrition)
        assertNull(english.bodyAge(page))
        assertNull(english.health(page))
        assertNull(english.weight(page))
        assertNull(english.nutrition(page))
        assertNull(english.record(page))
        assertEquals("0 today", english.logbook(page))
    }

    @Test
    fun `drinks alone keep the Nutrition tile without a number`() {
        val page = MorePage.parse(JSONObject(full).put("nutrition", JSONObject("""{"kcal":null,"localDate":null}""")).toString())
        assertTrue(page.hasNutrition)
        assertNull(english.nutrition(page))
    }

    @Test
    fun `a day's record is read in the unit it is stored in`() {
        val day = JSONObject("""{"newest":{"of":"day","metric":"distance"},"value":21400000}""")
        val page = MorePage.parse(JSONObject(full).put("records", day).toString())
        assertEquals(WorthNoting.DayRecord("distance", 21_400_000.0, 0), page.record)
        assertEquals("21.4\u00A0km", english.record(page))
    }

    @Test
    fun `a record of a later server leaves its tile empty`() {
        val later = JSONObject("""{"newest":{"of":"session","category":"moonwalk","kind":"longest"},"value":60000}""")
        assertNull(english.record(MorePage.parse(JSONObject(full).put("records", later).toString())))
    }

    @Test
    fun `an answer that is something else is refused`() {
        for (body in listOf("", "[]", "{}", """{"error":{"kind":"not_found"}}"""))
            assertThrows(body, JSONException::class.java) { MorePage.parse(body) }
    }

    private fun status(problems: Int = 0, connections: String = """[{"kind":"google"}]""", sync: String = "null") =
        SourceState.parse("""{"connections":$connections,"sync":$sync,"problems":$problems,"hiddenDevices":0}""")

    @Test
    fun `the sources are judged as the website judges them`() {
        assertEquals(SourceState.Ok, status())
        assertEquals(SourceState.Problems(2), status(problems = 2))
        assertEquals(SourceState.None, status(connections = "[]"))
        assertEquals(SourceState.Syncing, status(problems = 2, sync = """{"running":true}"""))
        assertEquals(SourceState.Problems(1), status(problems = 1, sync = """{"running":false}"""))
        assertNull(SourceState.parse("<html>"))
    }

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val morning = 1_788_684_120_000L // 2026-09-06 10:42 in Amsterdam

    private fun sync(
        run: SyncRunState.Status = SyncRunState.Status(),
        lastMs: Long = morning,
        on: Boolean = true,
        problem: String? = null,
    ) = SyncUi(run, lastMs, listOf(SyncRow("steps", SyncGroupName.ACTIVITY, on, lastMs, problem, empty = false)), emptySet(), 0, true)

    @Test
    fun `the last sync is a time today and a day before that`() {
        val hour = 3_600_000L
        assertEquals("10:42", english.lastSync(sync(), morning + 5 * hour, zone))
        assertEquals("Sun, Sep 6", english.lastSync(sync(), morning + 24 * hour, zone))
        assertEquals("Never synced", english.lastSync(sync(lastMs = 0), morning, zone))
        assertEquals("Syncing", english.lastSync(sync(run = SyncRunState.Status(running = true)), morning, zone))
    }

    @Test
    fun `the dot counts the sources' problems and the phone's own`() {
        val failed = SyncRunState.Status(marks = mapOf("steps" to SyncRunState.Mark.FAILED))
        assertNull(english.wrong(null, sync()))
        assertNull(english.wrong(SourceState.Ok, sync()))
        assertEquals("1 problem", english.wrong(SourceState.Problems(1), sync()))
        assertEquals("1 problem", english.wrong(SourceState.Ok, sync(run = failed)))
        assertEquals("3 problems", english.wrong(SourceState.Problems(2), sync(run = failed)))
    }

    @Test
    fun `a kind that is off, or left out, is no problem`() {
        val failed = SyncRunState.Status(marks = mapOf("steps" to SyncRunState.Mark.FAILED))
        val skipped = SyncRunState.Status(marks = mapOf("steps" to SyncRunState.Mark.SKIPPED))
        assertNull(english.wrong(SourceState.Ok, sync(run = failed, on = false)))
        assertNull(english.wrong(SourceState.Ok, sync(run = skipped, problem = "Not allowed in Health Connect yet")))
    }
}
