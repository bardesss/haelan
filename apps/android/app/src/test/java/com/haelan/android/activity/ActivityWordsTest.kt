package com.haelan.android.activity

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.PaceStanding
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class ActivityWordsTest {

    private val english = ActivityWords(ENGLISH, Locale.ENGLISH)
    private val dutch = ActivityWords(DUTCH, DUTCH_LOCALE)

    private val saturday = GlanceParser.parse(answer("glance-saturday"))
    private val today = GlanceParser.parse(answer("glance-today"))
    private val month = ActivityPeriod.parse(answer("30days"))

    /** A space that never breaks a line reads as any other here. */
    private fun String.plain() = replace('\u00a0', ' ')

    @Test
    fun `a day is named by its date, and today by its name`() {
        assertEquals("Sat, Sep 5 · Steps", english.daySteps(saturday, isToday = false))
        assertEquals("za 5 sep · Stappen", dutch.daySteps(saturday, isToday = false))
        assertEquals("Today · Steps", english.daySteps(today, isToday = true))
        assertEquals("Vandaag · Stappen", dutch.daySteps(today, isToday = true))
        assertEquals("a stored today that is over by now", "Sun, Sep 6 · Steps", english.daySteps(today, isToday = false))
    }

    @Test
    fun `today's steps are judged by pace, not by the day's total`() {
        assertEquals(Verdict("On your usual pace", null), english.stepsVerdict(today))
        fun at(standing: PaceStanding?) = today.copy(day = today.day.copy(stepsPace = today.day.stepsPace!!.copy(standing = standing)))
        assertEquals(Verdict("Ahead of your usual pace", GlanceJudgement.BETTER), english.stepsVerdict(at(PaceStanding.AHEAD)))
        assertEquals(Verdict("Achter op je gebruikelijke tempo", null), dutch.stepsVerdict(at(PaceStanding.BEHIND)))
        // A total with a verdict on it does not count while the day runs.
        val judged = at(null).let { it.copy(day = it.day.copy(steps = saturday.day.steps)) }
        assertNull(english.stepsVerdict(judged))
    }

    @Test
    fun `a finished day has the server's verdict, or none`() {
        assertEquals(Verdict("Above your usual", GlanceJudgement.BETTER), english.stepsVerdict(saturday))
        assertEquals("Boven je gebruikelijke bereik", dutch.stepsVerdict(saturday)!!.text)
        assertNull(english.stepsVerdict(GlanceParser.parse(answer("two-days-yesterday"))))
    }

    @Test
    fun `a period names its dates unless it ends today`() {
        assertEquals("Steps a day", english.periodSteps(month.header, endsToday = true))
        assertEquals("Stappen per dag", dutch.periodSteps(month.header, endsToday = true))
        val before = month.header.copy(from = "2026-07-09", to = "2026-08-07")
        assertEquals("Jul 9 – Aug 7 · Steps a day", english.periodSteps(before, endsToday = false))
        assertEquals("9 jul – 7 aug · Stappen per dag", dutch.periodSteps(before, endsToday = false))
        val over = english.periodSteps(month.header, endsToday = false)
        assertTrue("a stored period that ended before today: $over", over.endsWith(" – Sep 6 · Steps a day"))
    }

    @Test
    fun `VO2 max words follow trend`() {
        fun of(trend: Trend?) = Vo2Max("daily_vo2_max", 44.2, trend)
        assertEquals("Steady", english.trend(month.vo2Max!!))
        assertEquals(listOf("Rising", "Steady", "Falling"), Trend.entries.map { english.trend(of(it)) })
        assertEquals(listOf("Stijgend", "Stabiel", "Dalend"), Trend.entries.map { dutch.trend(of(it)) })
        assertNull(english.trend(of(null)))
    }

    @Test
    fun `a sport says how often and how far, or how long`() {
        assertEquals(
            listOf("Walking 2 × · 7.3 km", "Strength training 1 × · 54 min", "Swimming pool 1 × · 1,500 m"),
            month.sports.map { "${english.sportName(it)} ${english.sportAmount(it)}".plain() },
        )
        assertEquals("2 × · 7,3 km", dutch.sportAmount(month.sports.first()).plain())
        assertEquals("1 × · 1h 30m", english.sportAmount(Sport("YOGA", 1, 5400.0, null)).plain())
        assertEquals("1 × · 800 m", english.sportAmount(Sport("RUNNING", 1, 300.0, 800.0)).plain())
    }

    @Test
    fun `the busiest day and the zones read as one short value`() {
        assertEquals("Aug 21 · 13,415", english.busiest(month.busiest!!).plain())
        assertEquals("21 aug · 13.415", dutch.busiest(month.busiest!!).plain())
        assertEquals("722 min", english.zoneMinutes(month.zoneMinutes!!).plain())
    }

    @Test
    fun `an activity says when, how long and how far, by the clock where it was`() {
        val (walk, swim) = saturday.day.workouts.map(english::session)
        assertEquals("Walking" to "16:20 · 36 min · 114 bpm", walk.name to walk.detail.plain())
        assertEquals("3.0 km", walk.value.plain())
        assertNull(walk.excluded)
        assertEquals("19:05 · 41 min" to "1,500 m", swim.detail.plain() to swim.value.plain())
        val elsewhere = saturday.day.workouts.first().copy(startOffsetMinutes = 0)
        assertTrue(english.session(elsewhere).detail.startsWith("14:20"))
    }

    @Test
    fun `an activity without a distance has its time at the end, once`() {
        val walk = saturday.day.workouts.first()
        val line = english.session(walk.copy(summary = walk.summary.copy(distanceMeters = null)))
        assertEquals("36 min", line.value.plain())
        assertFalse(line.detail, line.detail.contains("min"))
    }

    @Test
    fun `an activity that was excluded says why`() {
        val walk = saturday.day.workouts.first().copy(excluded = true, excludeReason = "in the car")
        assertEquals("Excluded: in the car", english.session(walk).excluded)
        assertEquals("Uitgesloten", dutch.session(walk.copy(excludeReason = null)).excluded)
    }
}
