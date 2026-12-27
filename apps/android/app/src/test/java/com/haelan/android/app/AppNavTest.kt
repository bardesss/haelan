package com.haelan.android.app

import com.haelan.android.app.AppRoute.Day
import com.haelan.android.app.AppRoute.Tab
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppNavTest {

    @Test
    fun `each tab keeps its place`() {
        val nav = AppNav.start().press(AppTab.MORE).open(AppRoute.Health).press(AppTab.SLEEP)
        assertEquals(Tab(AppTab.SLEEP), nav.current)
        assertEquals(AppRoute.Health, nav.press(AppTab.MORE).current)
    }

    @Test
    fun `the open tab again goes to its root`() {
        val nav = AppNav.start().press(AppTab.MORE).open(AppRoute.Health).open(AppRoute.Workout("a"))
        assertEquals(Tab(AppTab.MORE), nav.press(AppTab.MORE).current)
    }

    @Test
    fun `the open tab again goes to its root first and then to today`() {
        val month = Day(AppTab.SLEEP, Span.DAYS_30, "2026-08-07")
        val nav = AppNav.start().open(month).open(AppRoute.Workout("a"))
        val root = nav.press(AppTab.SLEEP)
        assertEquals(month, root.current)
        assertEquals(Tab(AppTab.SLEEP), root.press(AppTab.SLEEP).current)
    }

    @Test
    fun `back goes up, then to the dashboard, then out`() {
        val deep = AppNav.start().press(AppTab.MORE).open(AppRoute.Weight)
        val more = checkNotNull(deep.back())
        assertEquals(Tab(AppTab.MORE), more.current)
        val dashboard = checkNotNull(more.back())
        assertEquals(Tab(AppTab.DASHBOARD), dashboard.current)
        assertNull(dashboard.back())
    }

    @Test
    fun `the old sync screen's name opens Phone sync, with More behind it`() {
        val nav = AppNav.start().press(AppTab.MORE).open(AppRoute.Weight).press(AppTab.SLEEP).toPhoneSync()
        assertEquals(AppRoute.PhoneSync, nav.current)
        assertEquals(Tab(AppTab.MORE), nav.back()?.current)
    }

    @Test
    fun `a page opened from the dashboard goes back to the dashboard`() {
        val nav = AppNav.start().open(AppRoute.Workout("a"))
        assertEquals(AppTab.DASHBOARD, nav.tab)
        assertEquals(AppNav.start().current, nav.back()?.current)
    }

    @Test
    fun `another day of a tab replaces the one it showed`() {
        val nav = AppNav.start().open(Day(AppTab.SLEEP, Span.DAY, "2026-09-06")).open(Day(AppTab.SLEEP, Span.DAY, "2026-09-05"))
        assertEquals(listOf(Day(AppTab.SLEEP, Span.DAY, "2026-09-05")), nav.stack)
        assertEquals(AppTab.DASHBOARD, nav.back()?.tab)
    }

    @Test
    fun `opening the page on screen again changes nothing`() {
        val nav = AppNav.start().open(AppRoute.Health)
        assertEquals(nav, nav.open(AppRoute.Health))
    }

    /** Every website page a tab has shown is kept, so without this a card could open last month's. */
    @Test
    fun `a tab opened from another page starts afresh and leaves the others`() {
        val visits = mapOf(AppTab.SLEEP to 1)
        assertEquals(mapOf(AppTab.SLEEP to 1, AppTab.RECOVERY to 1), visits.afterOpening(Tab(AppTab.RECOVERY)))
        assertEquals(mapOf(AppTab.SLEEP to 2), visits.afterOpening(Day(AppTab.SLEEP, Span.DAY, "2026-09-06")))
        assertEquals(visits, visits.afterOpening(AppRoute.Health))
    }

    @Test
    fun `survives being saved and restored`() {
        // Each on its own as well, so one that does not come back cannot hide behind the others.
        for (route in EVERY_ROUTE) {
            val nav = AppNav.start().press(AppTab.ACTIVITY).open(route)
            assertEquals(nav, AppNav.restore(nav.save()))
        }
        val all = EVERY_ROUTE.fold(AppNav.start(), AppNav::open)
        assertEquals(all, AppNav.restore(all.save()))
    }

    @Test
    fun `a broken saved state starts fresh`() {
        val good = AppNav.start().press(AppTab.MORE).open(AppRoute.Health).save()
        val broken = listOf(
            null, "", "nothing like it", "{}", good.dropLast(4),
            good.replace("MORE", "MUCH_MORE"),
            good.replace("health", "a page of a later version"),
            // A tab without its own page, or with another tab's, would have no way back.
            """{"tab":"MORE","stacks":{"MORE":[]}}""",
            """{"tab":"MORE","stacks":{"MORE":[{"page":"health"}]}}""",
            """{"tab":"MORE","stacks":{"MORE":[{"page":"tab","tab":"SLEEP"}]}}""",
        )
        for (saved in broken) assertEquals(saved, AppNav.start(), AppNav.restore(saved))
        assertEquals(AppRoute.Health, AppNav.restore(good).current)
    }
}
