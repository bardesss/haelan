package com.haelan.android.dashboard

import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceNav
import com.haelan.android.glance.GlanceParseException
import com.haelan.android.glance.GlanceParser
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState.Problem
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// Which day the dashboard is on, as dates: "2026-09-06". Today has a page of its own (PageKey.GLANCE).

private const val STRIP_DAYS = 7L

/** The seven days of the strip [day] is in, counted back from [today] so that today is the last of its strip. */
fun stripOf(day: String, today: String): List<String> {
    val last = LocalDate.parse(today)
    val back = ChronoUnit.DAYS.between(LocalDate.parse(day), last).coerceAtLeast(0) / STRIP_DAYS * STRIP_DAYS
    return (STRIP_DAYS - 1 downTo 0).map { last.minusDays(back + it).toString() }
}

/**
 * Where a swipe from [from] that came to rest on [to] ends. Days without anything are passed over,
 * as [nav] of the day it started on names the nearest others: forwards at the last at today, and
 * backwards at the first where it was. Two quick swipes can be further than that already, and what
 * lies there is not known here: then, and without [nav], it is [to] itself.
 */
fun swipedTo(from: String, to: String, nav: GlanceNav?, today: String): String = when {
    nav == null || to == today -> to
    to > from -> maxOf(to, nav.next ?: today)
    else -> nav.previous?.let { minOf(to, it) } ?: from
}

/** The day to show instead of a past day the server has nothing for, or null to stay. */
fun insteadOf(problem: Problem?, today: String): String? = when (problem) {
    is Problem.Nearest -> problem.localDate
    // Before the first day there is anything of, after today, or a server that knows only today.
    is Problem.Refused, Problem.ServerTooOld, Problem.Nothing -> today
    Problem.SignedOut, null -> null
}

fun pastDay(day: String) = PageKey("glance?day=$day")

/** Reads [day]'s own glance: a server from before 2.13.0 leaves the day out of account and sends today's. */
fun glanceOf(day: String): (String) -> Glance = { json ->
    GlanceParser.parse(json).also { if (it.today != day) throw GlanceParseException("another day") }
}
