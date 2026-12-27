package com.haelan.android.dashboard

import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.PaceStanding
import com.haelan.android.glance.RecoveryBand
import com.haelan.android.glance.day
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.glance
import com.haelan.android.glance.recovery
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import com.haelan.android.ui.format.FigureText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import java.time.ZoneId
import java.util.Locale
import javax.xml.parsers.DocumentBuilderFactory

/** The words of the page, the frame and More from their resource files, and every other from [others]. */
private class PageText(folder: String, private val others: Strings) : Strings {
    private val own: Map<String, String> = run {
        val res = generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "src/main/res/$folder") }.first { it.isDirectory }
        listOf("dashboard", "frame", "more").flatMap { name ->
            val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(res, "strings_$name.xml")).getElementsByTagName("string")
            (0 until nodes.length).map { nodes.item(it) as Element }.map { it.getAttribute("name") to it.textContent }
        }.toMap()
    }

    override fun has(key: String) = key in own || others.has(key)
    override fun get(key: String, args: Map<String, String>) = own[key]?.let { Strings.fill(it, args) } ?: others.get(key, args)
}

class DashboardWordsTest {

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val english = DashboardWords(PageText("values", ENGLISH), Locale.ENGLISH, zone)
    private val dutch = DashboardWords(PageText("values-nl", DUTCH), DUTCH_LOCALE, zone)

    private fun fixture(name: String): Glance =
        GlanceParser.parse(checkNotNull(javaClass.getResourceAsStream("/glance/$name")).bufferedReader().readText())

    private val today = fixture("today.json")
    private val past = fixture("past-day.json")

    @Test
    fun `the title is today, or a past day's date`() {
        assertEquals("Today", english.title("2026-08-20", "2026-08-20"))
        assertEquals("Tue, Aug 18", english.title("2026-08-18", "2026-08-20"))
        assertEquals("a stored day of which nobody knows whether it is today", "Thu, Aug 20", english.title("2026-08-20", null))
        assertEquals("di 18 aug", dutch.title("2026-08-18", "2026-08-20"))
    }

    @Test
    fun `recovery says how it compares, with the two readings there are`() {
        assertEquals("Well below your usual", english.recovery(today))
        assertEquals("Zoals gebruikelijk", dutch.recovery(past))
        assertEquals(
            listOf("HRV" to FigureText("40", "ms"), "Resting HR" to FigureText("55", "bpm")),
            english.recoveryReadings(today),
        )
        assertEquals(1, english.recoveryReadings(fixture("today.json").let { it.copy(recovery = it.recovery.copy(hrv = it.recovery.hrv.copy(value = null))) }).size)
        assertNull(english.recovery(glance(recovery = recovery(band = null))))
        assertEquals("Boven gebruikelijk", dutch.recovery(glance(recovery = recovery(band = RecoveryBand.ABOVE))))
    }

    @Test
    fun `a night says when it was, and at the top how it compares`() {
        assertEquals(TileText("Sleep", FigureText("7h\u00a000m"), "23:40 – 07:10"), english.sleep(today))
        assertEquals(TileText("Slaap", FigureText("7u\u00a000m"), "23:40 – 07:10"), dutch.sleep(today))
        assertEquals(
            TileText("Sleep", FigureText("7h\u00a000m"), "Below your usual", GlanceJudgement.WORSE),
            english.sleep(today, top = true),
        )
        assertNull(english.sleep(glance(sleep = null)))
    }

    @Test
    fun `steps are held against the pace today, and the usual on a past day`() {
        assertEquals(
            TileText("Steps", FigureText("4,000"), "Ahead of your usual pace", GlanceJudgement.BETTER),
            english.steps(today),
        )
        val behind = today.copy(day = today.day.copy(stepsPace = today.day.stepsPace!!.copy(standing = PaceStanding.BEHIND)))
        assertEquals(TileText("Steps", FigureText("4,000"), "Behind your usual pace"), english.steps(behind))
        assertEquals(TileText("Steps", FigureText("9,000"), "Within your usual"), english.steps(past))
        // No pace yet, early in the day: only the number.
        assertNull(english.steps(today.copy(day = today.day.copy(stepsPace = null)))!!.detail)
    }

    @Test
    fun `the heart rate is the last one today, and the range of a past day`() {
        assertEquals(TileText("Heart rate", FigureText("66", "bpm"), "58 – 70 today"), english.heartRate(today))
        assertEquals("58 – 70 vandaag", dutch.heartRate(today)!!.detail)
        assertEquals(TileText("Heart rate", FigureText("58 – 70", "bpm")), english.heartRate(today.copy(finished = true)))
        // Stored, and of a day that is over by now.
        assertEquals(TileText("Heart rate", FigureText("58 – 70", "bpm")), english.heartRate(today, current = false))
        assertEquals(english.heartRateSpoken(today.copy(finished = true)), english.heartRateSpoken(today, current = false))
        assertNotEquals(english.heartRateSpoken(today), english.heartRateSpoken(today, current = false))
        // One the person left out is not the last, nor the highest.
        val points = today.day.heartRate.points.let { it.dropLast(1) + it.last().copy(excluded = true) }
        val without = today.copy(day = today.day.copy(heartRate = today.day.heartRate.copy(points = points)))
        assertEquals(TileText("Heart rate", FigureText("65", "bpm"), "58 – 69 today"), english.heartRate(without))
        assertNull(english.heartRate(past))
    }

    @Test
    fun `active minutes come with the week they are in`() {
        assertEquals(TileText("Active", FigureText("25", "min"), "5h 10m this week"), english.active(today))
        assertEquals(TileText("Actief", FigureText("50", "min"), "5u 35m die week"), dutch.active(past))
        assertEquals("a stored day that is over by now", "5h 10m that week", english.active(today, current = false)!!.detail)
        assertNull(english.active(glance())!!.detail)
    }

    @Test
    fun `younger is good, older is not, and the difference says which`() {
        assertEquals(TileText("Body age", FigureText("39.7"), "2.7 years younger", GlanceJudgement.BETTER), english.bodyAge(BodyAge(39.7, -2.7)))
        assertEquals("2,7 jaar jonger", dutch.bodyAge(BodyAge(39.7, -2.7)).detail)
        assertEquals("1.0 years older" to GlanceJudgement.WORSE, english.bodyAge(BodyAge(43.4, 1.0)).let { it.detail to it.judged })
        assertEquals("Same as your calendar age" to null, english.bodyAge(BodyAge(42.4, 0.0)).let { it.detail to it.judged })
    }

    @Test
    fun `two activities show the latest and +1`() {
        assertEquals(TileText("Running", FigureText("7.2", "km"), "08:15 · 42\u00a0min"), english.activity(today))

        val run = today.day.workouts.single()
        val later = run.copy(
            id = "later", startMs = run.startMs + 3_600_000, endMs = run.startMs + 3_600_000 + 25 * 60_000,
            summary = run.summary.copy(exerciseType = "YOGA", distanceMeters = null),
        )
        val both = glance(day = day().copy(workouts = listOf(run, later)))
        assertEquals(TileText("Yoga +1", FigureText("25", "min"), "09:15"), english.activity(both))
        assertNull(english.activity(glance()))
    }

    @Test
    fun `worth noting shows the first title and how many more, and nothing when empty`() {
        val lines = english.notings(today)
        assertEquals(2, lines.size)
        assertEquals(NotingText(lines[0].name, lines[0].value, "+1"), english.noting(lines))
        assertNull(english.noting(lines.take(1))!!.more)
        assertNull(english.noting(emptyList()))
    }
}
