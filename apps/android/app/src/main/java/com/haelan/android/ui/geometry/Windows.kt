package com.haelan.android.ui.geometry

import com.haelan.android.app.Span
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// A page looks at a window of days that ends on its anchor. Swiping moves it by a whole window, and
// the last one ends today, however many days that is after the one before it.

/** The anchor [steps] windows after [anchor], or before it when negative. Never past [today]. */
fun windowAt(anchor: String, today: String, span: Span, steps: Int): String {
    val from = LocalDate.parse(anchor)
    val last = LocalDate.parse(today)
    val to = if (span == Span.MONTHS_12) from.plusYears(steps.toLong()) else from.plusDays(steps.toLong() * days(span))
    return minOf(to, last).toString()
}

/** How many windows there are after [anchor], up to and with the one that ends [today]. */
fun windowsAhead(anchor: String, today: String, span: Span): Int {
    val from = LocalDate.parse(anchor)
    val last = LocalDate.parse(today)
    if (from >= last) return 0
    if (span == Span.MONTHS_12) return generateSequence(1) { it + 1 }.first { from.plusYears(it.toLong()) >= last }
    return ((ChronoUnit.DAYS.between(from, last) + days(span) - 1) / days(span)).toInt()
}

private fun days(span: Span): Int = when (span) {
    Span.DAY -> 1
    Span.DAYS_7 -> 7
    Span.DAYS_30 -> 30
    Span.DAYS_90 -> 90
    Span.MONTHS_12 -> error("a year is not a number of days")
}
