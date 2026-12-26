package com.haelan.android.app

import com.haelan.android.pages.PageKey

/** The five tabs, in the order the bar shows them. */
enum class AppTab { DASHBOARD, SLEEP, RECOVERY, ACTIVITY, MORE }

/** Everywhere the app can be. A page without a native screen yet opens its website page ([webPathOf]). */
sealed interface AppRoute {
    /** A tab's own page, as it opens: today. */
    data class Tab(val tab: AppTab) : AppRoute

    /** A tab's own page at another time. [anchor] is the last day of [span], or null for today. */
    data class Day(val tab: AppTab, val span: Span, val anchor: String?) : AppRoute

    data class Workout(val sessionId: String) : AppRoute

    /** One figure of a page over time: [metric] as [source] gives it. */
    data class Chart(val source: PageKey, val metric: String, val span: Span) : AppRoute

    /** Any page of the website: [path] with its query, and the [title] above it. */
    data class Web(val path: String, val title: String) : AppRoute

    data object Health : AppRoute

    /** Health on the day [date]. */
    data class HealthDay(val date: String) : AppRoute

    data object Weight : AppRoute
    data object BodyAge : AppRoute
    data object Nutrition : AppRoute
    data object Logbook : AppRoute
    data object Records : AppRoute
    data object PhoneSync : AppRoute
    data object WhatToSync : AppRoute
}
