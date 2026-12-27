package com.haelan.android.bodyage

import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class BodyAgeWordsTest {

    private val en = BodyAgeWords(ENGLISH, Locale.ENGLISH)
    private val nl = BodyAgeWords(DUTCH, DUTCH_LOCALE)
    private val full = BodyAgeAnswers.full
    private val current = full.current!!

    @Test
    fun `younger, older and the same in both languages`() {
        fun both(gap: Double) = current.copy(gap = gap).let { en.verdict(it) to nl.verdict(it) }
        assertEquals(Judged("1.8 years younger", GlanceJudgement.BETTER) to Judged("1,8 jaar jonger", GlanceJudgement.BETTER), both(-1.8))
        assertEquals(Judged("2.0 years older", GlanceJudgement.WORSE) to Judged("2,0 jaar ouder", GlanceJudgement.WORSE), both(2.0))
        assertEquals(Judged("Same as your calendar age", null) to Judged("Gelijk aan je kalenderleeftijd", null), both(0.0))
        assertEquals("40.6" to "40,6", en.age(current.bodyAge).toString() to nl.age(current.bodyAge).toString())
    }

    @Test
    fun `the last day is named when it is not today`() {
        assertEquals("Last 30 days", en.window(full, current, "2026-08-20"))
        assertEquals("Last 30 days, to Aug 20", en.window(full, current, "2026-08-22"))
        assertEquals("Afgelopen 30 dagen, tot 20 aug", nl.window(full, current, "2026-08-22"))
        assertEquals("not known yet which day it is", "Last 30 days", en.window(full, current, null))
    }

    @Test
    fun `every factor has its name, its value and its years`() {
        fun BodyAgeWords.rows() = current.factors.map { "${name(it)} | ${value(it).replace('\u00a0', ' ')} | ${years(it).text}" }
        assertEquals(
            listOf(
                "VO₂max | 44.2 ml/kg/min | -2.4",
                "Resting heart rate | 56 bpm | -0.9",
                "Moderate-to-vigorous minutes | 106 min a week | +0.5",
                "Bedtime variability | ±73 min | +1.5",
                "Strength training | 0.2 a week | -0.4",
            ),
            en.rows(),
        )
        assertEquals("VO₂max | 44,2 ml/kg/min | -2,4", nl.rows().first())
        assertEquals("Variatie in bedtijd | ±73 min | +1,5", nl.rows()[3])
        assertEquals("+1.5 years" to "+1,5 jaar", en.spokenYears(current.factors[3]) to nl.spokenYears(current.factors[3]))
    }

    @Test
    fun `fewer years are green, more are red, and none has no colour and no sign`() {
        val judged = listOf(-0.1, 0.1, 0.0).map { en.years(Factor(FactorKey.STRENGTH, 1.0, it)) }
        assertEquals(listOf(Judged("-0.1", GlanceJudgement.BETTER), Judged("+0.1", GlanceJudgement.WORSE), Judged("0.0", null)), judged)
    }

    @Test
    fun `too little data names what is missing in the website's words`() {
        val profile = "Add your birth date and sex in Settings to see your body age"
        val vo2 = "No VO₂max reading in the last 6 months"
        val missing = BodyAgeAnswers.missing
        assertEquals(listOf(profile, vo2), en.reasons(missing))
        assertEquals(listOf(profile), en.reasons(missing.copy(missing = setOf(Missing.SEX))))
        assertEquals(listOf("Geen VO₂max-meting in de afgelopen 6 maanden"), nl.reasons(missing.copy(missing = setOf(Missing.VO2_MAX))))
        assertEquals("never measured, so nothing in particular", emptyList<String>(), en.reasons(BodyAgeAnswers.nothing))
    }

    @Test
    fun `only a birth date or a sex sends somebody to Settings`() {
        fun lacks(vararg missing: Missing) = lacksProfile(BodyAgeAnswers.missing.copy(missing = missing.toSet()))
        assertTrue(lacks(Missing.BIRTH_DATE))
        assertTrue(lacks(Missing.SEX, Missing.VO2_MAX))
        assertFalse(lacks(Missing.VO2_MAX))
    }

    @Test
    fun `every word has the resource of its own name, in both languages`() {
        val wrong = BODY_AGE_STRING_IDS.filter { (key, id) -> R.string::class.java.getField(key).getInt(null) != id || !ENGLISH.has(key) || !DUTCH.has(key) }
        assertEquals(emptySet<String>(), wrong.keys)
    }
}
