package com.haelan.android.app

import java.net.URLDecoder
import java.net.URLEncoder

/** The website's page for [route]: what the frame shows while there is no native one. */
fun webPathOf(route: AppRoute): String = when (route) {
    is AppRoute.Tab -> pathOf(route.tab)
    is AppRoute.Day -> dayPath(route)
    is AppRoute.Workout -> "/activity/" + URLEncoder.encode(route.sessionId, "UTF-8").replace("+", "%20")
    is AppRoute.Web -> route.path
    // The website draws a figure over time inside its pages, and has no page for one alone.
    is AppRoute.Chart -> "/"
    AppRoute.Health -> "/health"
    // The website has no page for one day of it: the week that holds the day is the nearest.
    is AppRoute.HealthDay -> "/health?range=${webRangeOf(Span.DAYS_7)}&on=${route.date}"
    AppRoute.Weight -> "/weight"
    AppRoute.BodyAge -> "/body-age"
    AppRoute.Nutrition -> "/nutrition"
    AppRoute.Logbook -> "/logbook"
    AppRoute.Records -> "/records"
    // The website has no page for the phone's own sync; this is where it says what is fetched.
    AppRoute.PhoneSync, AppRoute.WhatToSync -> "/settings/sync"
}

/** The website has no page of its own for More, which is always native here. */
private fun pathOf(tab: AppTab): String = when (tab) {
    AppTab.DASHBOARD, AppTab.MORE -> "/"
    AppTab.SLEEP -> "/sleep"
    AppTab.RECOVERY -> "/recovery"
    AppTab.ACTIVITY -> "/activity"
}

private fun dayPath(route: AppRoute.Day): String {
    val (tab, span, anchor) = route
    val path = pathOf(tab)
    return when {
        path == "/" -> if (anchor == null) path else "$path?day=$anchor"
        tab == AppTab.SLEEP && span == Span.DAY -> if (anchor == null) path else "$path/night/$anchor"
        else -> "$path?range=${webRangeOf(span)}" + if (anchor == null) "" else "&on=$anchor"
    }
}

/** The website's own word for the period nearest to [span]: it keeps the calendar's weeks and months. */
internal fun webRangeOf(span: Span): String = when (span) {
    Span.DAY -> "day"
    Span.DAYS_7 -> "week"
    Span.DAYS_30 -> "month"
    Span.DAYS_90 -> "3months"
    Span.MONTHS_12 -> "year"
}

/**
 * The route behind a link the server or a card gives as a website path, so it opens the native page
 * as soon as there is one. A path that asks for more than a route can say, such as a week of
 * `/health`, stays the website's page, under [title].
 */
fun routeOf(path: String, title: String): AppRoute = when {
    path == "/sleep" -> AppRoute.Tab(AppTab.SLEEP)
    path == "/recovery" -> AppRoute.Tab(AppTab.RECOVERY)
    path == "/activity" -> AppRoute.Tab(AppTab.ACTIVITY)
    path == "/health" -> AppRoute.Health
    path == "/weight" -> AppRoute.Weight
    path == "/body-age" -> AppRoute.BodyAge
    path == "/nutrition" -> AppRoute.Nutrition
    path == "/logbook" -> AppRoute.Logbook
    path == "/records" -> AppRoute.Records
    NIGHT.matches(path) -> AppRoute.Day(AppTab.SLEEP, Span.DAY, path.substringAfterLast('/'))
    WORKOUT.matches(path) -> AppRoute.Workout(URLDecoder.decode(path.substringAfterLast('/').replace("+", "%2B"), "UTF-8"))
    else -> AppRoute.Web(path, title)
}

private val NIGHT = Regex("/sleep/night/\\d{4}-\\d{2}-\\d{2}")
private val WORKOUT = Regex("/activity/[^/?#]+")
