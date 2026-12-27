package com.haelan.android.pages

import com.haelan.android.pages.PageState.Problem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** One part of a page, or a page that turns out to have nothing on it. */
class PagePartsTest {

    private val read = PageState("steps", 100L, reachable = true, loading = false, problem = null)
    private val stored = read.copy(reachable = false)
    private val earlier = stored.copy(older = true)

    @Test
    fun `a part is as old and as reachable as its page`() {
        assertEquals(PageState(5, 100L, reachable = true, loading = false, problem = null), read.part { it.length })
        assertEquals(PageState(5, 100L, reachable = false, loading = false, problem = null, older = true), earlier.part { it.length })
    }

    @Test
    fun `a page that was read without the part says there is nothing`() {
        assertEquals(PageState<Int>(null, 100L, reachable = true, loading = false, problem = Problem.Nothing), read.part<String, Int> { null })
        assertEquals("the same day's copy knew it too", Problem.Nothing, stored.part<String, Int> { null }.problem)
    }

    @Test
    fun `an earlier day's copy without the part says nothing about the day that was asked for`() {
        assertEquals(PageState<Int>(null, 100L, reachable = false, loading = false, problem = null), earlier.part<String, Int> { null })
        assertNull(earlier.orNothing { true }.problem)
    }

    @Test
    fun `the copy of a today that is over does not either, until the server has answered`() {
        assertNull(stored.orNothing(over = true) { true }.problem)
        assertEquals(Problem.Nothing, read.orNothing(over = true) { true }.problem)
        assertEquals("steps", stored.orNothing(over = true) { false }.value)
    }

    @Test
    fun `a page that draws nothing itself loses only an earlier day's nothing`() {
        assertEquals(PageState<String>(null, 100L, reachable = false, loading = false, problem = null), earlier.withoutOldNothing(over = false) { true })
        assertNull(stored.withoutOldNothing(over = true) { true }.value)
        assertNull("still being asked", read.copy(loading = true).withoutOldNothing(over = true) { true }.value)
        assertEquals("the same day's copy knew it", stored, stored.withoutOldNothing(over = false) { true })
        assertEquals("the server has answered", read, read.withoutOldNothing(over = true) { true })
        assertEquals("there is something", earlier, earlier.withoutOldNothing(over = true) { false })
    }

    @Test
    fun `a page that was never read has no opinion, and what the server said stays`() {
        assertNull(PageState<String>(null, null, reachable = true, loading = true, problem = null).part { it.length }.problem)
        assertEquals(Problem.Refused("no"), read.copy(problem = Problem.Refused("no")).orNothing { true }.problem)
    }

    @Test
    fun `only an empty page is nothing`() {
        assertEquals(read, read.orNothing { it.isEmpty() })
        assertEquals(earlier, earlier.orNothing { it.isEmpty() })
        assertEquals(Problem.Nothing, read.orNothing { it.isNotEmpty() }.problem)
    }
}
