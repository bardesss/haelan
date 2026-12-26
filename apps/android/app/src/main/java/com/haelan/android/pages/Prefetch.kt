package com.haelan.android.pages

/**
 * Fetches pages nobody has opened yet, so they open at once and without a connection too. One after
 * another, since the page on screen may be asking the same small server.
 */
class Prefetch(private val loader: PageLoader) {

    /** Reads [keys] in order. False when it stopped because going on was no use: no connection, or no session. */
    suspend fun run(keys: List<PageKey>): Boolean {
        for (key in keys) {
            when (loader.read(key)) {
                null, is PageRead.Unreachable, PageRead.Unauthorised -> return false
                else -> Unit
            }
        }
        return true
    }
}
