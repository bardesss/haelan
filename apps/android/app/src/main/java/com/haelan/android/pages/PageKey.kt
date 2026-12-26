package com.haelan.android.pages

import java.time.LocalDate

/** Whose pages these are: the same person id on another server is somebody else. */
data class Owner(val server: String, val personId: String)

/**
 * One page: its [path] under `/api/v1/p/:personId/`, query included, with the parameters in a fixed
 * order, so the same page always has the same key. A date in it comes from the server
 * ([PageLoader.keyForToday]), never from the phone's clock.
 */
data class PageKey(val path: String) {

    /** Asks for a period that counts back from today, which a server before those ranges refuses. */
    internal val hasRollingRange: Boolean
        get() = path.substringAfter('?', "").split('&').any { it in ROLLING }

    /**
     * This page as it was asked for on each of the [DAYS_BACK] days before [today], the last one
     * first; empty for a page that does not ask for [today].
     */
    internal fun before(today: String): Sequence<PageKey> {
        val asked = path.split(DATE_EDGE)
        if (today !in asked) return emptySequence()
        val day = runCatching { LocalDate.parse(today) }.getOrNull() ?: return emptySequence()
        return (1L..DAYS_BACK).asSequence().map { PageKey(path.replace(today, day.minusDays(it).toString())) }
    }

    companion object {
        /** Older than this, a page says nothing about now any more. */
        private const val DAYS_BACK = 31L

        /** What stands around a date in a path. */
        private val DATE_EDGE = Regex("[/?&=]")

        /** Today's dashboard: the page that names the person's today, and the last one to lose its place. */
        val GLANCE = PageKey("glance")

        private val ROLLING = setOf("range=7days", "range=30days", "range=90days", "range=12months")
    }
}
