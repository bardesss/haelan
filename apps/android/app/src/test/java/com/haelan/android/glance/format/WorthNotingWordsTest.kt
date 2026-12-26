package com.haelan.android.glance.format

import com.haelan.android.glance.WorthNoting
import com.haelan.android.glance.WorthNoting.DayRecord
import com.haelan.android.glance.WorthNoting.SessionRecord
import com.haelan.android.glance.WorthNoting.Vital
import com.haelan.android.glance.WorthNoting.WeighIn
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.util.Locale

/** The strip's lines as the web words them, in both languages. */
class WorthNotingWordsTest {

    private val english = WorthNotingWords(MapStrings(ENGLISH_TEXT), Locale.ENGLISH)
    private val dutch = WorthNotingWords(MapStrings(DUTCH_TEXT), Locale.forLanguageTag("nl-NL"))

    private fun WorthNotingWords.line(item: WorthNoting) = lines(listOf(item), DAY).single()

    /** A line as one string, each no-break space written `_` so an ordinary one in its place fails. */
    private fun WorthNotingWords.said(item: WorthNoting) =
        line(item).let { "${it.name} / ${it.value} / ${it.note}".replace('\u00A0', '_') }

    private fun assertSaid(item: WorthNoting, en: String, nl: String) {
        assertEquals(en, english.said(item))
        assertEquals(nl, dutch.said(item))
    }

    @Test
    fun `a vital says which side of the usual it is on`() {
        assertSaid(
            Vital("sleep_temperature", 34.6, above = true),
            "Skin temperature / 34.6_°C / well above your usual",
            "Huidtemperatuur / 34,6_°C / ruim boven je gebruikelijke bereik",
        )
        assertSaid(
            Vital("daily_spo2", 91.2, above = false),
            "Oxygen / 91.2_% / well below your usual",
            "Zuurstof / 91,2_% / ruim onder je gebruikelijke bereik",
        )
        assertSaid(
            Vital("sleep_temperature", 33.0, above = false),
            "Skin temperature / 33.0_°C / well below your usual",
            "Huidtemperatuur / 33,0_°C / ruim onder je gebruikelijke bereik",
        )
    }

    @Test
    fun `a record says what it is of, and how many more the day set`() {
        assertSaid(
            DayRecord("steps", 21304.0, more = 0),
            "New record / 21,304_steps / best day",
            "Nieuw record / 21.304_stappen / beste dag",
        )
        assertSaid(
            DayRecord("distance", 14_200_000.0, more = 1),
            "New record / 14.2_km / distance, best day, and 1 more record",
            "Nieuw record / 14,2_km / afstand, beste dag, en nog 1 record",
        )
        assertSaid(
            SessionRecord("run", "most-climb", 309.0, more = 3),
            "New record / 309_m / most climb, running, and 3 more records",
            "Nieuw record / 309_m / meeste klim, hardlopen, en nog 3 records",
        )
    }

    @Test
    fun `a weigh-in says why it is news`() {
        assertSaid(
            WeighIn(85100.0, up = false, gapDays = null),
            "Weight / 85.1_kg / down over the last 30 days",
            "Gewicht / 85,1_kg / omlaag in de laatste 30 dagen",
        )
        assertSaid(
            WeighIn(85100.0, up = true, gapDays = null),
            "Weight / 85.1_kg / up over the last 30 days",
            "Gewicht / 85,1_kg / omhoog in de laatste 30 dagen",
        )
        assertSaid(
            WeighIn(85100.0, up = null, gapDays = 9),
            "Weight / 85.1_kg / first weigh-in in 9 days",
            "Gewicht / 85,1_kg / eerste weging in 9 dagen",
        )
        assertSaid(
            WeighIn(85100.0, up = false, gapDays = 9),
            "Weight / 85.1_kg / first weigh-in in 9 days, down over the last 30 days",
            "Gewicht / 85,1_kg / eerste weging in 9 dagen, omlaag in de laatste 30 dagen",
        )
        assertSaid(WeighIn(85100.0, up = null, gapDays = null), "Weight / 85.1_kg / ", "Gewicht / 85,1_kg / ")
    }

    private fun assertValue(item: WorthNoting, en: String, nl: String) {
        assertEquals(en, english.line(item).value.replace('\u00A0', '_'))
        assertEquals(nl, dutch.line(item).value.replace('\u00A0', '_'))
    }

    @Test
    fun `a record's value prints as the Records page prints it`() {
        assertValue(DayRecord("steps", 1.0, 0), "1_step", "1_stap")
        assertValue(DayRecord("floors", 41.0, 0), "41", "41")
        assertValue(DayRecord("active_energy", 1204.0, 0), "1,204_kcal", "1.204_kcal")
        assertValue(DayRecord("total_calories", 3120.0, 0), "3,120_kcal", "3.120_kcal")
        assertValue(DayRecord("distance", 800_000.0, 0), "0.8_km", "0,8_km")
        assertValue(SessionRecord("run", "longest", 5_400_000.0, 0), "1h_30m", "1u_30m")
        assertValue(SessionRecord("run", "furthest", 800.0, 0), "800_m", "800_m")
        assertValue(SessionRecord("run", "furthest", 8540.0, 0), "8.5_km", "8,5_km")
        assertValue(SessionRecord("run", "furthest", 183_400.0, 0), "183_km", "183_km")
        assertValue(SessionRecord("swim", "furthest", 1500.0, 0), "1,500_m", "1.500_m")
        assertValue(SessionRecord("ride", "most-climb", 1250.0, 0), "1,250_m", "1.250_m")
        assertValue(SessionRecord("run", "fastest-5k", 1505.0, 0), "25:05", "25:05")
        assertValue(SessionRecord("run", "fastest-half", 6300.0, 0), "1:45:00", "1:45:00")
    }

    @Test
    fun `every record the Records page keeps has its words`() {
        val fastest = mapOf(
            "run" to listOf("1k", "mile", "5k", "10k", "half", "marathon"),
            "ride" to listOf("20k", "40k", "100k"),
        ).flatMap { (sport, keys) -> keys.map { SessionRecord(sport, "fastest-$it", 600.0, 0) } }
        val furthest = listOf("run", "ride", "walk", "swim").map { SessionRecord(it, "furthest", 5000.0, 0) }
        val climbs = listOf("run", "ride", "walk").map { SessionRecord(it, "most-climb", 100.0, 0) }
        val longest = listOf("run", "ride", "walk", "swim", "strength", "cardio", "other").map { SessionRecord(it, "longest", 60_000.0, 0) }
        val days = listOf("steps", "distance", "floors", "active_energy", "total_calories").map { DayRecord(it, 5.0, 0) }
        val all = fastest + furthest + climbs + longest + days
        assertEquals(all.size, english.lines(all, DAY).size)
        assertEquals(all.size, dutch.lines(all, DAY).size)
        assertEquals("snelste halve marathon, hardlopen", dutch.line(SessionRecord("run", "fastest-half", 6300.0, 0)).note)
    }

    private fun WorthNotingWords.opens(item: WorthNoting) = line(item).let { it.path to it.pageTitle }

    @Test
    fun `each line opens its own page, on the glance's day, under that page's name`() {
        val vital = Vital("daily_spo2", 91.2, above = false)
        val day = DayRecord("steps", 21304.0, more = 0)
        val session = SessionRecord("run", "most-climb", 309.0, more = 0)
        val weight = WeighIn(85100.0, up = false, gapDays = null)
        assertEquals("/health?range=week&on=2026-08-20" to "Health", english.opens(vital))
        assertEquals("/health?range=week&on=2026-08-20" to "Gezondheid", dutch.opens(vital))
        assertEquals("/records" to "Records", english.opens(day))
        assertEquals("/records" to "Records", dutch.opens(day))
        assertEquals("/records#run" to "Records", english.opens(session))
        assertEquals("/records#run" to "Records", dutch.opens(session))
        assertEquals("/weight?range=month&on=2026-08-20" to "Weight", english.opens(weight))
        assertEquals("/weight?range=month&on=2026-08-20" to "Gewicht", dutch.opens(weight))
    }

    /** The web's own router, so a page renamed there is noticed here. */
    @Test
    fun `every page a line opens is one the web has`() {
        val routes = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "apps/web/src/routes.tsx") }
            .first { it.isFile }
            .readText()
        val pages = Regex("""path: '([^']+)'""").findAll(routes).map { it.groupValues[1] }.toSet()
        val items = listOf(
            Vital("daily_spo2", 91.2, above = false),
            DayRecord("steps", 21304.0, more = 0),
            SessionRecord("run", "most-climb", 309.0, more = 0),
            WeighIn(85100.0, up = false, gapDays = null),
        )
        val opened = english.lines(items, DAY).map { it.path.substringBefore('?').substringBefore('#') }
        assertEquals(listOf("/health", "/records", "/records", "/weight"), opened)
        assertEquals(emptyList<String>(), opened.filter { it !in pages })
    }

    @Test
    fun `a name the app has no words for gives no line, and the others keep their order`() {
        val lines = english.lines(
            listOf(
                Vital("blood_glucose", 5.4, above = true),
                Vital("sleep_temperature", 34.6, above = true),
                DayRecord("hydration", 3000.0, more = 0),
                SessionRecord("rowing", "longest", 60_000.0, more = 0),
                SessionRecord("run", "slowest", 60.0, more = 0),
                WeighIn(85100.0, up = true, gapDays = null),
            ),
            DAY,
        )
        assertEquals(listOf("Skin temperature", "Weight"), lines.map { it.name })
        assertEquals(emptyList<WorthNotingLine>(), english.lines(emptyList(), DAY))
    }

    private companion object {
        const val DAY = "2026-08-20"
    }
}
