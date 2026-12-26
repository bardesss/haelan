package com.haelan.android.app

import com.haelan.android.glance.GlanceUiState
import com.haelan.android.pages.PageState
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

    @Test
    fun `a new session keeps what is on screen until it has something to draw`() {
        val shown = PageState("yesterday", 1L, reachable = false, loading = false, problem = PageState.Problem.SignedOut)
        val starting = PageState<String>(null, null, reachable = true, loading = true, problem = null)
        assertEquals(PageState("yesterday", 1L, reachable = false, loading = true, problem = null), starting.orStill(shown))

        val read = PageState("today", 2L, reachable = true, loading = false, problem = null)
        assertEquals(read, read.orStill(shown))
        // Read, and there is nothing: what was there is gone too.
        assertEquals(starting.copy(loading = false), starting.copy(loading = false).orStill(shown))
    }
}
