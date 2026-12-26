package com.haelan.android.app

import com.haelan.android.glance.GlanceUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameModelTest {

    @Test
    fun `a person is shown by the name they chose, else by the one they sign in with`() {
        assertEquals(Person("Sam", quickLog = true), Person.parse("""{"displayName":"Sam","username":"sam1","quickLogEnabled":true}"""))
        assertEquals(Person("sam1", quickLog = false), Person.parse("""{"displayName":null,"username":"sam1","quickLogEnabled":false}"""))
        assertEquals(Person("sam1", quickLog = false), Person.parse("""{"displayName":" ","username":"sam1"}"""))
        assertNull(Person.parse("<html>"))
    }

    private val waiting =
        GlanceUiState(shownDay = null, glance = null, fetchedAtMs = null, reachable = true, loading = true, problem = null)

    @Test
    fun `the opening shows only while a dashboard is on its way`() {
        assertTrue(isOpening(AppNav.start(), waiting))
        // Not reached, or answered: the dashboard has its own words for both.
        assertFalse(isOpening(AppNav.start(), waiting.copy(loading = false)))
        // Back from the system on another page: that page is what opens.
        assertFalse(isOpening(AppNav.start().press(AppTab.MORE), waiting))
    }
}
