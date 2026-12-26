package com.haelan.android.weight

import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class WeightWordsTest {

    private val en = WeightWords(ENGLISH, ENGLISH, Locale.ENGLISH)
    private val nl = WeightWords(DUTCH, DUTCH, DUTCH_LOCALE)

    private val month = WeightAnswers.month
    private val weight = month.weight!!

    private fun line(words: WeightWords = en, span: Span = Span.DAYS_30, change: (BodyFigure) -> BodyFigure = { it }) =
        words.lead(month.copy(weight = change(weight)), span)!!.detail

    @Test
    fun `the page opens with the smoothed weight and its direction`() {
        val lead = en.lead(month, Span.DAYS_30)!!
        assertEquals("Smoothed weight", lead.label)
        assertEquals("84.1\u00A0kg", lead.figure.toString())
        assertEquals("Going down: 0.3\u00A0kg in 30 days", lead.detail)
        assertEquals("Gaat omlaag: 0,3\u00A0kg in 30 dagen", line(nl))
        assertEquals("Gaat omhoog: 0,3\u00A0kg in 90 dagen", line(nl, Span.DAYS_90) { it.copy(direction = Direction.UP, change = 300.0) })
        assertEquals("Going down: 2.5\u00A0kg since Feb 3", en.lead(WeightAnswers.year, Span.MONTHS_12)!!.detail)
        assertEquals("another year is named", "Going down: 0.3\u00A0kg since Nov 3, 2025", line { it.copy(since = "2025-11-03") })
        assertEquals("Gaat omlaag: 0,3\u00A0kg sinds 3 nov 2025", line(nl) { it.copy(since = "2025-11-03") })
    }

    @Test
    fun `without a direction it says why, in the website's words`() {
        assertEquals("Steady in 12 months", line(span = Span.MONTHS_12) { it.copy(direction = Direction.STEADY, change = 0.0) })
        assertEquals("Steady in 30 days: 0.1\u00A0kg up", line { it.copy(direction = Direction.STEADY, change = 100.0) })
        assertEquals("Too few weigh-ins in 30 days for a direction", line { it.copy(direction = null, change = null, fewReadings = true) })
        assertEquals("0.3\u00A0kg down. Too few weigh-ins yet to say whether this is a real change", line { it.copy(direction = null) })
        assertEquals(
            "0.3\u00A0kg down since Aug 1. Too few weigh-ins yet to say whether this is a real change",
            line { it.copy(direction = null, since = "2026-08-01") },
        )
        assertEquals("Too few weigh-ins yet to say whether anything is changing", en.lead(WeightAnswers.newcomer, Span.MONTHS_12)!!.detail)
    }

    @Test
    fun `All has no direction`() {
        val lead = en.lead(month, null)!!
        assertEquals("84.1\u00A0kg", lead.figure.toString())
        assertNull(lead.detail)
        assertEquals(listOf(null, null, null, null), en.parts(month, null).map { it.detail })
        assertEquals("Each point: a month's average", en.monthly)
        assertEquals("Elk punt: het gemiddelde van een maand", nl.monthly)
        assertNull("nor without a weigh-in in the period", en.lead(month.copy(weight = null), null)!!.detail)
    }

    @Test
    fun `an old figure says of when it is`() {
        val old = month.copy(weight = weight.copy(stale = true, lastDate = "2026-06-12"), parts = month.parts.map { it.copy(stale = true, lastDate = "2025-12-01") })
        assertEquals("Smoothed weight · as of Jun 12", en.lead(old, Span.DAYS_90)!!.label)
        assertEquals("as of Dec 1, 2025", en.parts(old, null).first().detail)
        assertEquals("per 1 dec 2025", nl.parts(old, Span.DAYS_90).first().detail)
    }

    @Test
    fun `without a weigh-in in the period the last one leads`() {
        val lead = en.lead(month.copy(weight = null, last = LastWeighIn("2026-03-12", 84_100.0)), Span.DAYS_30)!!
        assertEquals("Last weigh-in · Mar 12", lead.label)
        assertEquals("84.1\u00A0kg", lead.figure.toString())
        assertEquals("No weigh-ins in 30 days", lead.detail)
        assertNull(en.lead(month.copy(weight = null, last = null), Span.DAYS_30))
    }

    @Test
    fun `measured false says there is no scale data`() {
        val nothing = WeightAnswers.page("nothing.json")
        assertNull(en.lead(nothing, Span.DAYS_30))
        assertEquals("No weight yet", en.emptyTitle)
        assertEquals("This page fills in once a scale, Google Health or the phone app sends your weight or body fat.", en.emptyDetail)
        assertEquals("Nog geen gewicht", nl.emptyTitle)
    }

    @Test
    fun `the parts are the fat once, and what the scale says of the rest`() {
        assertEquals(
            listOf("Body fat 20.6\u00A0% Steady", "Lean mass 65.9\u00A0kg Going down", "Body water 45.5\u00A0kg Going down", "Bone mass 3.4\u00A0kg Steady"),
            en.parts(month, Span.DAYS_30).map { "${it.label} ${it.figure} ${it.detail}" },
        )
        assertEquals("Vet", nl.parts(month, Span.DAYS_30).first().label)
        val rest = month.copy(parts = listOf(month.parts[2].copy(metric = "rest_mass", direction = null), month.parts[0].copy(metric = "later")))
        assertEquals(listOf(PartTile("rest_mass", "The rest", en.kilograms(65_900.0), null)), en.parts(rest, Span.DAYS_30))
    }

    @Test
    fun `every word has the resource of its own name, in both languages`() {
        val wrong = WEIGHT_STRING_IDS.filter { (key, id) -> R.string::class.java.getField(key).getInt(null) != id || !ENGLISH.has(key) || !DUTCH.has(key) }
        assertEquals(emptySet<String>(), wrong.keys)
    }
}
