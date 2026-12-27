package com.haelan.android.glance.format

import com.haelan.android.glance.geometry.StepsDot
import com.haelan.android.glance.geometry.SleepDot
import com.haelan.android.glance.GlanceStepsPace
import com.haelan.android.glance.PaceStanding
import com.haelan.android.glance.RecoveryBand
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * Every sentence [GlanceWords] makes, whole, in English and in Dutch, from the web's own text. The
 * verdict each one words is the server's (the pace's `standing`, or the band), never a comparison.
 */
class GlanceWordsTest {

    private val amsterdam = ZoneId.of("Europe/Amsterdam")
    private val english = GlanceWords(MapStrings(ENGLISH_TEXT), Locale.ENGLISH, amsterdam)
    private val dutch = GlanceWords(MapStrings(DUTCH_TEXT), Locale.forLanguageTag("nl"), amsterdam)
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()

    // 11:40 in Amsterdam on the glance's day.
    private val elevenForty = ms("2026-08-20T09:40:00Z")

    private fun pace(standing: PaceStanding?) =
        GlanceStepsPace(center = 5900.0, low = 4000.0, high = 7000.0, thin = false, value = 3000.0, atMs = elevenForty, standing = standing)

    @Test
    fun `the pace line in both languages, its time in the person's zone`() {
        assertEquals(
            PaceLine(PaceStanding.AHEAD, "Ahead of your usual pace", "usual by 11:40 is between 4,000 and 7,000"),
            english.paceLine(pace(PaceStanding.AHEAD)),
        )
        assertEquals(
            PaceLine(PaceStanding.AHEAD, "Vóór op je gebruikelijke tempo", "gebruikelijk om 11:40: tussen 4.000 en 7.000"),
            dutch.paceLine(pace(PaceStanding.AHEAD)),
        )
        assertEquals("On your usual pace", english.paceLine(pace(PaceStanding.ON))?.word)
        assertEquals("Achter op je gebruikelijke tempo", dutch.paceLine(pace(PaceStanding.BEHIND))?.word)
    }

    @Test
    fun `a usual whose two ends read the same is one count`() {
        val narrow = pace(PaceStanding.ON).copy(center = 5900.0, low = 5899.6, high = 5900.4)
        assertEquals("usual by 11:40 is 5,900", english.paceLine(narrow)?.usualBy)
        assertEquals("gebruikelijk om 11:40: 5.900", dutch.paceLine(narrow)?.usualBy)
    }

    @Test
    fun `no pace line before the server judges`() {
        assertNull(english.paceLine(pace(null)))
        assertNull(english.paceLine(null))
    }

    @Test
    fun `the band's words, from the server's band`() {
        assertEquals("Around your usual", english.bandWords(RecoveryBand.USUAL))
        assertEquals("Ruim onder gebruikelijk", dutch.bandWords(RecoveryBand.LOW))
        assertNull(english.bandWords(null))
    }


    @Test
    fun `the offline line dates the glance in the person's zone`() {
        // 07:42 in Amsterdam is 05:42 UTC in summer.
        val at = ms("2026-08-20T05:42:00Z")
        val later = ms("2026-08-20T09:00:00Z")
        assertEquals("Shown from 07:42, not reachable", english.offlineLine(at, later))
        assertEquals("Weergegeven van 07:42, niet bereikbaar", dutch.offlineLine(at, later))
        val london = GlanceWords(MapStrings(ENGLISH_TEXT), Locale.ENGLISH, ZoneId.of("Europe/London"))
        assertEquals("Shown from 06:42, not reachable", london.offlineLine(at, later))
    }

    @Test
    fun `a glance confirmed on another day names that day, so last night's is not read as this morning's`() {
        // 23:10 in Amsterdam on the 19th, read at 07:30 on the 20th.
        val lastNight = ms("2026-08-19T21:10:00Z")
        val morning = ms("2026-08-20T05:30:00Z")
        assertEquals("Shown from Wed, Aug 19 23:10, not reachable", english.offlineLine(lastNight, morning))
        assertEquals("Weergegeven van wo 19 aug 23:10, niet bereikbaar", dutch.offlineLine(lastNight, morning))
        // The day is the person's: 22:30 UTC is already the 20th in Amsterdam, still the 19th in London.
        val halfPastMidnight = ms("2026-08-19T22:30:00Z")
        assertEquals("Shown from 00:30, not reachable", english.offlineLine(halfPastMidnight, morning))
        val london = GlanceWords(MapStrings(ENGLISH_TEXT), Locale.ENGLISH, ZoneId.of("Europe/London"))
        assertEquals("Shown from Wed, Aug 19 23:30, not reachable", london.offlineLine(halfPastMidnight, morning))
    }

    @Test
    fun `a calendar day is heard with its date and both verdicts, a grey one as no data`() {
        assertEquals(
            "Tuesday, August 18, slept in your usual range, steps below your usual",
            english.calendarDay("2026-08-18", SleepDot.WITHIN, StepsDot.BELOW),
        )
        assertEquals(
            "Tuesday, August 18, slept outside your usual range, steps reached your usual",
            english.calendarDay("2026-08-18", SleepDot.OUTSIDE, StepsDot.REACHED),
        )
        assertEquals(
            "dinsdag 18 augustus, slaap niet beoordeeld, stappen niet beoordeeld",
            dutch.calendarDay("2026-08-18", SleepDot.NOT_JUDGED, StepsDot.NOT_JUDGED),
        )
        assertEquals("Tuesday, August 18, no data", english.calendarDay("2026-08-18", null, null))
        assertEquals("dinsdag 18 augustus, geen gegevens", dutch.calendarDay("2026-08-18", null, null))
    }
}
