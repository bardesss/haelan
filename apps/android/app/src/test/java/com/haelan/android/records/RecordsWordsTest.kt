package com.haelan.android.records

import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class RecordsWordsTest {

    private val en = RecordsWords(ENGLISH, ENGLISH, Locale.ENGLISH)
    private val nl = RecordsWords(DUTCH, DUTCH, DUTCH_LOCALE)
    private val page = RecordsPage.parse(recordsFixture("records.json"))
    private val today = "2026-09-06"

    private fun record(kind: String, sport: String?) = page.records.single { it.kind == kind && it.sport == sport }

    @Test
    fun `only what has a record can be chosen, the days first`() {
        assertEquals(listOf("Days", "Running", "Cycling", "Walking", "Swimming", "Strength"), en.groups(page).map { it.name })
        assertEquals(listOf("Dagen", "Hardlopen", "Fietsen", "Wandelen", "Zwemmen", "Kracht"), nl.groups(page).map { it.name })
        assertEquals(listOf("Days", "Walking"), en.groups(RecordsPage.parse(recordsFixture("two-days.json"))).map { it.name })
    }

    @Test
    fun `one sport - no sports to choose from without it`() {
        val runs = page.copy(records = page.records.filter { it.sport == "run" })
        assertEquals(listOf("Running"), en.groups(runs).map { it.name })
    }

    @Test
    fun `new follows the website's rule and stands first`() {
        val running = en.groups(page).single { it.sport == "run" }
        // The furthest of May and the fastest of last week are records too, but the server calls neither new.
        assertEquals(listOf("Most climb" to true, "Longest" to false, "Furthest" to false), running.rows.map { en.name(it) to it.isNew })
        assertEquals(listOf("1 km", "1 mile", "5 km", "10 km"), running.fastest.map(en::distance))
        assertTrue(running.fastest.none { it.isNew })
    }

    @Test
    fun `a time under an hour and over an hour`() {
        assertEquals("25:38", en.value(record("fastest-5k", "run")).toString())
        assertEquals("1:38:02", en.value(record("fastest-40k", "ride")).toString())
        assertEquals("0h\u00A048m", en.value(record("longest", "strength")).toString())
        assertEquals("1h\u00A006m", en.value(record("longest", "run")).toString())
        assertEquals("1u\u00A006m", nl.value(record("longest", "run")).toString())
    }

    @Test
    fun `every other value has its unit, and steps are a number`() {
        assertEquals("28,412", en.value(record("steps", null)).toString())
        assertEquals("20.5\u00A0km", en.value(record("distance", null)).toString())
        assertEquals("21", en.value(record("floors", null)).toString())
        assertEquals("440\u00A0kcal", en.value(record("active_energy", null)).toString())
        assertEquals("2.370\u00A0kcal", nl.value(record("total_calories", null)).toString())
        assertEquals("309\u00A0m", en.value(record("most-climb", "run")).toString())
        assertEquals("12,6\u00A0km", nl.value(record("furthest", "run")).toString())
        assertEquals("a swim in metres", "1,500\u00A0m", en.value(record("furthest", "swim")).toString())
        assertEquals("800\u00A0m", en.value(record("furthest", "walk").copy(value = 800.0)).toString())
    }

    @Test
    fun `a record is named alone with its sport or as a day`() {
        assertEquals("Most climb, running", en.title(record("most-climb", "run")))
        assertEquals("Meeste klim, hardlopen", nl.title(record("most-climb", "run")))
        assertEquals("Steps, best day", en.title(record("steps", null)))
        assertEquals("Fastest 5 km: 25:38, Aug 31, 2026", en.spoken(record("fastest-5k", "run")))
        assertEquals("Snelste 5 km: 25:38, 31 aug 2026, Nieuw", nl.spoken(record("fastest-5k", "run").copy(isNew = true)))
    }

    @Test
    fun `the newest says how long ago it was`() {
        fun ago(date: String, words: RecordsWords = en) = words.newestLabel(record("most-climb", "run").copy(date = date), today).substringAfter(" · ")
        assertEquals("Newest record · 12 days ago", en.newestLabel(page.newest!!, today))
        assertEquals("Nieuwste record · 12 dagen geleden", nl.newestLabel(page.newest!!, today))
        assertEquals("a stored day that is over by now", "Newest record · Aug 25, 2026", en.newestLabel(page.newest!!, null))
        assertEquals("today", ago("2026-09-06"))
        assertEquals("after a flight west", "today", ago("2026-09-07"))
        assertEquals("yesterday", ago("2026-09-05"))
        assertEquals("2 days ago", ago("2026-09-04"))
        assertEquals("eergisteren", ago("2026-09-04", nl))
        assertEquals("30 days ago", ago("2026-08-07"))
        assertEquals("1 month ago", ago("2026-08-06"))
        assertEquals("11 months ago", ago("2025-09-07"))
        assertEquals("1 year ago", ago("2025-09-06"))
        assertEquals("2 jaar geleden", ago("2024-01-01", nl))
    }

    @Test
    fun `the steps are heard from the first to the best`() {
        assertEquals("History of Most climb, running: 61\u00A0m on Aug 10, 2025 to 309\u00A0m on Aug 25, 2026", en.history(page.newest!!))
        assertEquals("Verloop van Meeste klim, hardlopen: 61\u00A0m op 10 aug 2025 tot 309\u00A0m op 25 aug 2026", nl.history(page.newest!!))
    }

    @Test
    fun `what this app has no words for is left out`() {
        val steps = record("steps", null)
        val run = record("longest", "run")
        val newer = RecordsPage(listOf(steps, steps.copy(kind = "laughs"), run, run.copy(kind = "fastest-3k"), run.copy(sport = "curling")), run.copy(sport = "curling"))
        assertEquals(listOf(listOf(steps), listOf(run)), en.groups(newer).map { it.rows + it.fastest })
        assertNull(en.newest(newer))
    }

    @Test
    fun `every text has its resource`() {
        for (key in RECORDS_STRING_IDS.keys) assertTrue(key, ENGLISH.has(key) && DUTCH.has(key))
    }
}
