package com.haelan.android.workout

import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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

    private val strength = WorkoutPage.parse(answer("strength")).exercises!!

    private fun WorkoutPageWords.best(kg: Double? = null, reps: Double? = null, seconds: Double? = null) =
        exercises(Exercises("openGym", 1, listOf(Exercise("Row", 1, BestSet(kg, reps, seconds))))).single().let { it.best!!.plain() to it.spoken.plain() }

    @Test
    fun `each exercise has its sets and its best one`() {
        assertEquals(
            listOf(
                "Kettlebell swing" to "3 sets, best 24 kg × 15", "Kettlebell press" to "2 sets, best 16 kg × 8", "Plank" to "2 sets, best 60 s",
                "Single-leg Romanian deadlift with a slow lowering phase" to "1 set, best 22.5 kg × 10",
                "Goblet squat" to "0 sets, null", "Pull-up" to "2 sets, null",
            ),
            english.exercises(strength).map { it.name to "${it.sets}, ${it.best}".plain() },
        )
        assertEquals("beste 22,5 kg × 10", dutch.exercises(strength)[3].best!!.plain())
    }

    @Test
    fun `a best set is whatever was logged of it`() {
        assertEquals("best 12 reps" to "Row, 1 set, best 12 reps", english.best(reps = 12.0))
        assertEquals("beste 1 herhaling" to "Row, 1 set, beste 1 herhaling", dutch.best(reps = 1.0))
        assertEquals("best 24 kg × 40 s" to "Row, 1 set, best 24 kg, 40 s", english.best(kg = 24.0, seconds = 40.0))
        assertEquals("best 24 kg × 8 · 40 s" to "Row, 1 set, best 24 kg, 8 reps, 40 s", english.best(24.0, 8.0, 40.0))
        assertEquals("best 8 reps · 45.5 s", english.best(reps = 8.0, seconds = 45.5).first)
        assertEquals("best 60 s", english.best(seconds = 60.0).first)
        assertEquals("best 1:30", english.best(seconds = 90.0).first)
        assertEquals("beste 1.020,25 kg × 1", dutch.best(1020.25, 1.0).first)
    }

    @Test
    fun `an exercise is read out with its reps in words`() {
        val spoken = english.exercises(strength).map { it.spoken.plain() }
        assertEquals("Kettlebell swing, 3 sets, best 24 kg, 15 reps", spoken.first())
        assertEquals("Goblet squat, 0 sets", spoken[4])
        assertEquals("Kettlebell swing, 3 sets, beste 24 kg, 15 herhalingen", dutch.exercises(strength).first().spoken.plain())
    }

    @Test
    fun `exercises that are not listed are counted`() {
        assertEquals("and 2 more" to "en nog 2", english.moreExercises(strength) to dutch.moreExercises(strength))
        assertNull(english.moreExercises(strength.copy(total = 6)))
    }

    @Test
    fun `every text has its resource in both languages`() {
        val wrong = WORKOUT_STRING_IDS.filter { (key, id) -> R.string::class.java.getField(key).getInt(null) != id || !ENGLISH.has(key) || !DUTCH.has(key) }
        assertTrue("${wrong.keys}", wrong.isEmpty())
    }
}
