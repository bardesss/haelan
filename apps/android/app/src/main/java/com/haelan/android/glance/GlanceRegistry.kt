package com.haelan.android.glance

/**
 * Every page loader that is open in the process, so a sign-out can close them all before it deletes
 * what they stored. A list rather than one slot: two of the app's screens can exist for a moment
 * (a relaunch before the old one is destroyed), and a slot overwritten by the second and cleared by
 * whichever is destroyed first would leave the other running, its read in flight free to write a
 * page back after the delete.
 *
 * Plain Kotlin, no Android: whatever owns a loader registers it when it builds one and closes
 * it through [close], as FrameModel does with the one of PageLoader.of.
 * Synchronised, since the sign-out closes from the IO thread while screens open on the main one.
 */
class GlanceRegistry {

    private val open = mutableListOf<AutoCloseable>()

    /** Registers [loader] as open and hands it back, for `val loader = registry.register(...)`. */
    fun <T : AutoCloseable> register(loader: T): T {
        synchronized(open) { open += loader }
        return loader
    }

    /** Closes [loader] and forgets it; closing one already closed by [closeAll] is harmless. */
    fun close(loader: AutoCloseable) {
        synchronized(open) { open.remove(loader) }
        loader.close()
    }

    /** Closes every loader still open, oldest first, and forgets them all. */
    fun closeAll() {
        val all = synchronized(open) { open.toList().also { open.clear() } }
        all.forEach { it.close() }
    }

    /** How many are open; for tests. */
    internal val size: Int get() = synchronized(open) { open.size }

    companion object {
        /** The process's registry: the screens register here and the sign-out closes it. */
        val app = GlanceRegistry()
    }
}

/**
 * **Forgets everything read from the server: close every page loader, then delete the stored pages
 * and the stored glance.** Signing out does it, and so does somebody else signing in. A blocking
 * read cannot be interrupted, so one in flight can still answer 200 afterwards; a closed loader
 * never writes that answer (PageLoader's KDoc), and its close waits for a write that is under way,
 * so once [GlanceRegistry.closeAll] returns there is none.
 * Deleting after it is what makes the delete final. Runs off the main thread: the delete is disk.
 */
fun forgetGlances(registry: GlanceRegistry, clearPages: () -> Unit, deleteStore: () -> Unit) {
    registry.closeAll()
    try {
        clearPages()
    } finally {
        deleteStore()
    }
}
