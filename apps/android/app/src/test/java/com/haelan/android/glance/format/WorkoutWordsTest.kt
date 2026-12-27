package com.haelan.android.glance.format

import org.junit.Assert.assertEquals
import org.junit.Test

/** An activity's type, named as the web names it. */
class WorkoutWordsTest {

    private val english = WorkoutWords(MapStrings(ENGLISH_TEXT))
    private val dutch = WorkoutWords(MapStrings(DUTCH_TEXT))

    @Test
    fun `a type reads by its name, a type nobody translated is humanised and a missing one is unknown`() {
        assertEquals("Cross-country skiing", english.typeLabel("CROSS_COUNTRY_SKI"))
        assertEquals("Hond uitlaten", dutch.typeLabel("DOG_WALKING"))
        assertEquals("Some new sport", dutch.typeLabel("SOME_NEW_SPORT"))
        assertEquals("Onbekend", dutch.typeLabel("EXERCISE_TYPE_UNSPECIFIED"))
        assertEquals("Onbekend", dutch.typeLabel(null))
        assertEquals("Huishoudelijke klussen", dutch.typeLabel("HOUSEHOLD_CHORES"))
    }
}
