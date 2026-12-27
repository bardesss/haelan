package com.haelan.android.glance

import kotlinx.coroutines.CoroutineDispatcher
import kotlin.coroutines.CoroutineContext

/** A fixture under `glance/`, written by the server's own fixture test (see GlanceParserTest). */
internal fun glanceFixture(name: String): String =
    checkNotNull(GlanceStoreTest::class.java.getResourceAsStream("/glance/$name")) {
        "glance/$name is not on the test classpath"
    }.bufferedReader().readText()

/** The store's bytes in memory: what the sealed file holds on a phone. */
internal class MemoryStorage : GlanceStore.Storage {
    var bytes: ByteArray? = null
    var failWrites = false

    override fun read(): ByteArray? = bytes

    override fun write(bytes: ByteArray) {
        if (failWrites) throw IllegalStateException("no key")
        this.bytes = bytes
    }

    override fun delete() {
        bytes = null
    }
}

/** A dispatcher that runs nothing until told to, and in the order the test picks. */
internal class QueueDispatcher : CoroutineDispatcher() {
    val tasks = ArrayDeque<Runnable>()

    override fun dispatch(context: CoroutineContext, block: Runnable) {
        tasks.addLast(block)
    }

    fun runLast() = tasks.removeLast().run()

    fun runFirst() = tasks.removeFirst().run()
}
