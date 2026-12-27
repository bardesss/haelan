package com.haelan.android.glance.format

import com.haelan.android.glance.GlanceHeartRate
import com.haelan.android.glance.RecoveryBand
import com.haelan.android.glance.figure
import com.haelan.android.glance.recovery
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/** What a screen reader hears of the ring and the heart rate trace, whole, in the web's English and Dutch. */
class CardWordsTest {

    private val amsterdam = ZoneId.of("Europe/Amsterdam")
    private val english = GlanceWords(MapStrings(ENGLISH_TEXT), Locale.ENGLISH, amsterdam)
    private val dutch = GlanceWords(MapStrings(DUTCH_TEXT), Locale.forLanguageTag("nl"), amsterdam)
    private val index = figure("recovery_index", 64.0)

    @Test
    fun `the ring is described by the index and its band, or as unscored`() {
        assertEquals("Recovery index 64, Around your usual", english.ringDescription(recovery(index = index, band = RecoveryBand.USUAL)))
        assertEquals("Recovery index 64", english.ringDescription(recovery(index = index, band = null)))
        assertEquals("Score, niet gescoord", dutch.ringDescription(recovery(index = figure("recovery_index", null), band = null)))
    }

    @Test
    fun `the heart rate trace says what it is current to`() {
        val at = Instant.parse("2026-08-20T09:40:00Z").toEpochMilli()
        assertEquals("Heart rate today, as of 11:40", english.traceDescription(GlanceHeartRate(emptyList(), at, emptyList()), finished = false))
        assertEquals("Heart rate today, today", english.traceDescription(GlanceHeartRate(emptyList(), null, emptyList()), finished = false))
        assertEquals("Hartslag die dag, die dag", dutch.traceDescription(GlanceHeartRate(emptyList(), at, emptyList()), finished = true))
    }
}
