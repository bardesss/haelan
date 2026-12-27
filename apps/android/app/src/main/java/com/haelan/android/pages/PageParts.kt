package com.haelan.android.pages

import com.haelan.android.pages.PageState.Problem

/**
 * What [read] finds in this page, as a page of its own. A page that was read and does not have it
 * says there is nothing. An earlier day's copy does not: it knows nothing about the day that was
 * asked for, so without the part there is only a connection to wait for.
 */
fun <T, R : Any> PageState<T>.part(read: (T) -> R?): PageState<R> {
    val part = value?.let(read)
    val nothing = Problem.Nothing.takeIf { value != null && part == null && !older }
    return PageState(part, fetchedAtMs, reachable, loading, problem ?: nothing, older && part != null)
}

/**
 * This page, or one that says there is nothing when [isNothing] of what was read. [over] when the page
 * ends on a today that is over by now: then its own stored copy is an earlier day's as well.
 */
fun <T : Any> PageState<T>.orNothing(over: Boolean = false, isNothing: (T) -> Boolean): PageState<T> =
    (if (over && !reachable) copy(older = true) else this).part { read -> read.takeUnless(isNothing) }
