package com.haelan.android.logbook

import com.haelan.android.glance.format.DUTCH_TEXT
import com.haelan.android.glance.format.ENGLISH_TEXT
import com.haelan.android.glance.format.MapStrings
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class LogbookWordsTest {

    private val english = LogbookWords(
        MapStrings(
            ENGLISH_TEXT + mapOf(
                "logbook_mood_past" to "How did you feel?",
                "logbook_weeks_empty" to "Nothing logged yet",
                "logbook_weeks_quiet" to "Nothing logged in the last 4 weeks.",
                "logbook_weeks_times_one" to "{{count}} time",
                "logbook_weeks_times_other" to "{{count}} times",
                "logbook_weeks_since" to "since {{date}}",
                "logbook_mood" to "Mood",
                "logbook_notes_days_one" to "A note on {{count}} day",
                "logbook_notes_days_other" to "Notes on {{count}} days",
                "logbook_mood_days_one" to "on {{count}} day",
                "logbook_mood_days_other" to "on {{count}} days",
            ),
        ),
        Locale.ENGLISH,
    )
    private val dutch = LogbookWords(
        MapStrings(DUTCH_TEXT + mapOf("logbook_weeks_since" to "sinds {{date}}")), Locale.forLanguageTag("nl-NL"),
    )

    private val rows = LogbookOverview.parse(logbookFixture("overview")).rows()

    private fun row(kind: String) = rows.single { it.kind?.kind == kind }

    @Test
    fun `a past day is asked about in the past`() {
        assertEquals("How do you feel?", english.moodQuestion(isToday = true))
        assertEquals("How did you feel?", english.moodQuestion(isToday = false))
    }

    @Test
    fun `a chip has its count once there is one`() {
        assertEquals("Caffeine", english.chip("caffeine", 0))
        assertEquals("Caffeine · 1", english.chip("caffeine", 1))
        assertEquals("a kind of their own, as typed", "yoga · 2", english.chip("yoga", 2))
        assertEquals("+ Note", english.addNote)
    }

    @Test
    fun `a row says what its dots come to`() {
        assertEquals("Mood, on 25 days", english.spoken(rows.first()))
        assertEquals("Mood, on 1 day", english.spoken(LogbookRow(null, listOf(LogbookDot(3)))))
        assertEquals("Caffeine, 42 times", english.spoken(row("caffeine")))
        assertEquals("Sauna, 1 time", english.spoken(row("sauna")))
    }

    @Test
    fun `something that began before these weeks says since when`() {
        assertEquals("Travel, since Fri, Aug 7", english.spoken(row("travel")))
        assertEquals("${dutch.log.kind("travel")}, sinds vr 7 aug", dutch.spoken(row("travel")))
    }

    @Test
    fun `nothing in these weeks is not nothing ever`() {
        assertEquals("Nothing logged yet", english.nothing(LogbookOverview.parse(logbookFixture("empty-overview"))))
        assertEquals("Nothing logged in the last 4 weeks.", english.nothing(LogbookOverview.parse(logbookFixture("quiet-overview"))))
        val notes = LogbookOverview.parse(logbookFixture("notes-overview"))
        assertEquals("Notes on 2 days", english.nothing(notes))
        assertEquals("A note on 1 day", english.nothing(notes.copy(loggedNow = 1)))
    }
}
