package com.haelan.android.app

import com.haelan.android.WebPagePolicy
import com.haelan.android.app.AppRoute.Day
import com.haelan.android.app.AppRoute.Tab
import com.haelan.android.pages.PageKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/** One of every kind of route, and for the kinds that differ inside, one of each. */
internal val EVERY_ROUTE: List<AppRoute> = listOf(
    Tab(AppTab.DASHBOARD), Tab(AppTab.SLEEP), Tab(AppTab.RECOVERY), Tab(AppTab.ACTIVITY), Tab(AppTab.MORE),
    Day(AppTab.SLEEP, Span.DAY, "2026-09-06"),
    Day(AppTab.RECOVERY, Span.DAYS_30, null),
    AppRoute.Workout("a/b c+d"),
    AppRoute.Web("/records#run", "Records"),
    AppRoute.Chart(PageKey("weight?range=30days"), "weight", Span.DAYS_30),
    AppRoute.HealthDay("2026-09-05"),
    AppRoute.Health, AppRoute.Weight, AppRoute.BodyAge, AppRoute.Nutrition, AppRoute.Logbook, AppRoute.Records,
    AppRoute.PhoneSync, AppRoute.WhatToSync,
)

class PagesTest {

    @Test
    fun `a page without a native screen names its web path`() {
        val paths = mapOf(
            Tab(AppTab.DASHBOARD) to "/",
            Tab(AppTab.SLEEP) to "/sleep",
            Tab(AppTab.RECOVERY) to "/recovery",
            Tab(AppTab.ACTIVITY) to "/activity",
            Tab(AppTab.MORE) to "/",
            Day(AppTab.DASHBOARD, Span.DAY, "2026-09-06") to "/?day=2026-09-06",
            Day(AppTab.DASHBOARD, Span.DAY, null) to "/",
            Day(AppTab.SLEEP, Span.DAY, "2026-09-06") to "/sleep/night/2026-09-06",
            Day(AppTab.SLEEP, Span.DAY, null) to "/sleep",
            Day(AppTab.SLEEP, Span.DAYS_30, null) to "/sleep?range=month",
            Day(AppTab.RECOVERY, Span.DAY, "2026-09-06") to "/recovery?range=day&on=2026-09-06",
            Day(AppTab.RECOVERY, Span.DAYS_7, "2026-09-06") to "/recovery?range=week&on=2026-09-06",
            Day(AppTab.ACTIVITY, Span.DAYS_90, null) to "/activity?range=3months",
            Day(AppTab.ACTIVITY, Span.MONTHS_12, null) to "/activity?range=year",
            AppRoute.Workout("a/b c+d") to "/activity/a%2Fb%20c%2Bd",
            AppRoute.Web("/records#run", "Records") to "/records#run",
            AppRoute.Chart(PageKey("weight?range=30days"), "weight", Span.DAYS_30) to "/",
            AppRoute.Health to "/health",
            AppRoute.HealthDay("2026-09-05") to "/health?range=week&on=2026-09-05",
            AppRoute.Weight to "/weight",
            AppRoute.BodyAge to "/body-age",
            AppRoute.Nutrition to "/nutrition",
            AppRoute.Logbook to "/logbook",
            AppRoute.Records to "/records",
            AppRoute.PhoneSync to "/settings/sync",
            AppRoute.WhatToSync to "/settings/sync",
        )
        for ((route, path) in paths) assertEquals(path, webPathOf(route))
        assertEquals(EVERY_ROUTE.map { it::class }.toSet(), paths.keys.map { it::class }.toSet())
    }

    @Test
    fun `every web path is a page of the server`() {
        for (route in EVERY_ROUTE) assertNotNull("$route", WebPagePolicy.pageUrl("http://nas:4235", webPathOf(route)))
    }

    @Test
    fun `a card's link opens the route it stands for`() {
        assertEquals(Tab(AppTab.RECOVERY), routeOf("/recovery", "Recovery"))
        assertEquals(Day(AppTab.SLEEP, Span.DAY, "2026-09-06"), routeOf("/sleep/night/2026-09-06", "Last night"))
        assertEquals(AppRoute.Workout("a/b c+d"), routeOf("/activity/a%2Fb%20c%2Bd", "Running"))
        assertEquals(AppRoute.Health, routeOf("/health", "Health"))
    }

    @Test
    fun `a link that says more than a route can keeps its path and its title`() {
        for (path in listOf("/health?range=week&on=2026-09-06", "/records#run", "/activity?range=week", "/settings"))
            assertEquals(AppRoute.Web(path, "Title"), routeOf(path, "Title"))
    }

    @Test
    fun `what the server called today is today until midnight where the person is`() {
        val zone = ZoneId.of("Europe/Amsterdam")
        fun at(time: String) = Instant.parse(time).toEpochMilli()
        val evening = at("2026-09-06T19:00:00Z")
        assertTrue(stillToday(evening, at("2026-09-06T21:59:00Z"), zone))
        assertFalse(stillToday(evening, at("2026-09-06T22:01:00Z"), zone))
        assertTrue("nothing said yet", stillToday(null, evening, zone))
    }

    @Test
    fun `a page listed for one tab is not another tab's page`() {
        val sleep = Page(Tab::class, AppTab.SLEEP) { _, _ -> }
        val weight = Page(AppRoute.Weight::class) { _, _ -> }
        val pages = listOf(sleep, weight)
        assertSame(sleep, pageFor(Tab(AppTab.SLEEP), pages))
        assertSame(weight, pageFor(AppRoute.Weight, pages))
        assertNull(pageFor(Tab(AppTab.RECOVERY), pages))
        assertNull(pageFor(AppRoute.Health, pages))
    }

    @Test
    fun `a large chart belongs to the page its figures come from`() {
        fun chart(path: String) = AppRoute.Chart(PageKey(path), "sleep_asleep_minutes", Span.DAYS_30)
        val sleep = Page(AppRoute.Chart::class, source = "sleep/period") { _, _ -> }
        val weight = Page(AppRoute.Chart::class, source = "weight/period") { _, _ -> }
        val pages = listOf(sleep, weight)
        assertSame(sleep, pageFor(chart("sleep/period?range=30days&anchor=2026-09-06"), pages))
        assertSame(weight, pageFor(chart("weight/period?range=30days"), pages))
        assertNull(pageFor(chart("recovery/period?range=30days"), pages))
        assertNull(pageFor(Tab(AppTab.SLEEP), pages))
    }

    @Test
    fun `a day picked in the calendar stays that day, unless it is today`() {
        assertEquals("2026-09-05", picked("2026-09-05", today = "2026-09-06", current = true))
        assertNull("the page goes along past midnight", picked("2026-09-06", today = "2026-09-06", current = true))
        assertEquals("a today that is over", "2026-09-06", picked("2026-09-06", today = "2026-09-06", current = false))
        assertEquals("2026-09-05", picked("2026-09-05", today = "2026-09-06", current = false))
    }
}
