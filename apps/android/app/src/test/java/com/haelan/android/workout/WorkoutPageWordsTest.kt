package com.haelan.android.workout

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class WorkoutPageWordsTest {

    private val english = WorkoutPageWords(ENGLISH, Locale.ENGLISH)
    private val dutch = WorkoutPageWords(DUTCH, DUTCH_LOCALE)

    private val walk = WorkoutPage.parse(answer("walk"))
    private val swim = WorkoutPage.parse(answer("swim"))

    /** A space that never breaks a line reads as any other here. */
    private fun String.plain() = replace('\u00a0', ' ').replace('\u202f', ' ')

    private fun WorkoutPageWords.leads(page: WorkoutPage) = lead(page).map { "${it.label} ${it.text}".plain() }

    @Test
    fun `the top says what it was and when`() {
        assertEquals("Walking", english.title(walk))
        assertEquals("Sat, Sep 5 · 16:20 – 16:56", english.moment(walk).plain())
        assertEquals("za 5 sep · 16:20 – 16:56", dutch.moment(walk).plain())
        assertEquals("Sat, Sep 5", english.moment(walk.copy(times = null)))
    }

    @Test
    fun `each end is told in the zone it was recorded in`() {
        val flown = walk.copy(times = walk.times!!.copy(endOffsetMinutes = 60))
        assertEquals("Sat, Sep 5 · 16:20 – 15:56", english.moment(flown).plain())
    }

    @Test
    fun `a walk is slower or faster than usual`() {
        val hero = english.hero(walk)!!
        assertEquals("Pace" to "11:55 /km", hero.label to hero.figure.toString().plain())
        assertEquals("Slower than your usual" to GlanceJudgement.WORSE, hero.verdict to hero.judged)
        assertEquals("Langzamer dan je gebruikelijke tempo", dutch.hero(walk)!!.verdict)
    }

    @Test
    fun `a swim's pace is per 100 metres and its distance in metres`() {
        assertEquals("Swim pace 2:24 /100 m", english.hero(swim)!!.let { "${it.label} ${it.figure}" }.plain())
        assertEquals(listOf("Distance 1,500 m", "Time 36:00", "Calories 390 kcal"), english.leads(swim))
    }

    @Test
    fun `the four have short names`() {
        assertEquals(listOf("Distance 3.02 km", "Time 36:00", "Heart rate 114 bpm", "Load 57"), english.leads(walk))
        assertEquals(listOf("Afstand 3,02 km", "Tijd 36:00", "Hartslag 114 bpm", "Belasting 57"), dutch.leads(walk))
        assertEquals("Below your usual", english.lead(walk).first().verdict)
    }

    @Test
    fun `a figure this version has no name for is left out`() {
        val newer = changed("walk") {
            getJSONObject("figures").put("bounce", getJSONObject("figures").getJSONObject("distance"))
            put("lead", JSONArray(listOf("bounce", "cardioLoad")))
            put("hero", "bounce")
        }
        assertEquals(listOf("Load 57"), english.leads(newer))
        assertNull(english.hero(newer))
    }

    @Test
    fun `a sauna says how long it was, and gives no verdict`() {
        val hero = english.hero(WorkoutPage.parse(answer("sauna")))!!
        assertEquals("Duration 20:00", "${hero.label} ${hero.figure}")
        assertNull(hero.verdict)
    }

    @Test
    fun `the time with its pauses is called something else than the time in motion`() {
        val paused = changed("walk") {
            put("lead", JSONArray(listOf("movingTime", "elapsed")))
            getJSONObject("figures").getJSONObject("elapsed").put("value", 2400)
        }
        assertEquals(listOf("Time 36:00", "Elapsed 40:00"), english.leads(paused))
        assertEquals(listOf("Tijd 36:00", "Verstreken 40:00"), dutch.leads(paused))
    }

    @Test
    fun `zones the watch did not give say so`() {
        assertNull(english.zonesNote(walk))
        assertEquals("Zones estimated from your age and resting heart rate", english.zonesNote(changed("walk") { put("zoneFormula", true) }))
    }

    @Test
    fun `a workout still being worked out says so`() {
        assertNull(english.note(walk))
        val pending = changed("walk") { put("pending", true).put("filled", JSONArray(listOf("pace"))) }
        assertEquals("Your watch’s figures arrive with the next sync", english.note(pending))
        assertEquals("De cijfers van je horloge komen met de volgende synchronisatie", dutch.note(pending))
    }

    @Test
    fun `a figure from the phone's own readings says so`() {
        val filled = changed("walk") { put("filled", JSONArray(listOf("pace", "distance"))) }
        assertEquals("From your readings, over the elapsed time", english.note(filled))
        assertNull("only the large figure", english.note(changed("walk") { put("filled", JSONArray(listOf("distance"))) }))
        assertEquals("From your readings", english.note(filled.copy(hero = filled.lead.first())))
    }

    @Test
    fun `the heart rate has its highest and its two ends`() {
        assertEquals("highest 121 bpm", english.highest(walk)!!.plain())
        assertEquals("0:00" to "36:00", english.ends(walk.times!!))
        assertEquals("Matig 21 min", "${dutch.zoneName(Zone.MODERATE)} ${dutch.minutes(21.0)}".plain())
        assertNull(english.highest(WorkoutPage.parse(answer("first"))))
        val sauna = WorkoutPage.parse(answer("sauna"))
        assertEquals(listOf("Heart rate 98 bpm", "Highest 103 bpm"), english.leads(sauna))
        assertNull("said once", english.highest(sauna))
    }
}
