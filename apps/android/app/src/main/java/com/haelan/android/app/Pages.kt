package com.haelan.android.app

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import com.haelan.android.R
import java.time.ZoneId
import java.util.Locale
import kotlin.reflect.KClass

/**
 * A native page. The five tabs share their routes, so a page for one of those says which [tab] it
 * is; every other page is its [route] alone.
 */
class Page(
    val route: KClass<out AppRoute>,
    val tab: AppTab? = null,
    val content: @Composable (AppRoute, PageContext) -> Unit,
)

/** What a page is given besides its route. */
class PageContext(
    /** Opens another page. */
    val nav: (AppRoute) -> Unit,
    /** The person's own today, as the server last named it. */
    val today: String,
    /** The person's zone, for a clock time. */
    val zone: ZoneId,
    /** The language the words are in, for a number or a date among them. */
    val locale: Locale,
    /** Whether the person has quick logging on: without it a page has no +. */
    val logAllowed: Boolean,
    /** Opens the log sheet for a day, or for today. */
    val log: (String?) -> Unit,
)

/** The native pages, one line each. A route not listed opens its website page ([webPathOf]). */
val PAGES: List<Page> = emptyList()

fun pageFor(route: AppRoute, pages: List<Page> = PAGES): Page? =
    pages.firstOrNull { it.route.isInstance(route) && (it.tab == null || it.tab == tabOf(route)) }

private fun tabOf(route: AppRoute): AppTab? = when (route) {
    is AppRoute.Tab -> route.tab
    is AppRoute.Day -> route.tab
    else -> null
}

/** The title above [route]'s page; null for a website page, which brings its own. */
@StringRes
internal fun titleOf(route: AppRoute): Int? = when (route) {
    is AppRoute.Tab -> tabName(route.tab)
    is AppRoute.Day -> tabName(route.tab)
    is AppRoute.Workout -> R.string.frame_tab_activity
    is AppRoute.Web -> null
    AppRoute.Health -> R.string.more_health
    AppRoute.Weight -> R.string.more_weight
    AppRoute.BodyAge -> R.string.more_body_age
    AppRoute.Nutrition -> R.string.more_nutrition
    AppRoute.Logbook -> R.string.more_logbook
    AppRoute.Records -> R.string.more_records
    AppRoute.PhoneSync, AppRoute.WhatToSync -> R.string.more_phone_sync
}

@StringRes
internal fun tabName(tab: AppTab): Int = when (tab) {
    AppTab.DASHBOARD -> R.string.frame_tab_dashboard
    AppTab.SLEEP -> R.string.frame_tab_sleep
    AppTab.RECOVERY -> R.string.frame_tab_recovery
    AppTab.ACTIVITY -> R.string.frame_tab_activity
    AppTab.MORE -> R.string.frame_tab_more
}
