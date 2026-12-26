package com.haelan.android.pages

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

    companion object {
        /** Today's dashboard: the page that names the person's today, and the last one to lose its place. */
        val GLANCE = PageKey("glance")

        private val ROLLING = setOf("range=7days", "range=30days", "range=90days", "range=12months")
    }
}
