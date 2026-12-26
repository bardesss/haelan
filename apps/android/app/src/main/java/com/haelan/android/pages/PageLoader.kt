package com.haelan.android.pages

import android.content.Context
import android.util.Log
import com.haelan.android.glance.GlanceRegistry
import com.haelan.android.pages.PageState.Problem
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.lang.ref.WeakReference

/** Everything a page draws from, in one value. */
data class PageState<T>(
    /** The page, or null while there has never been one to show. */
    val value: T?,
    /** When the server last confirmed [value]: the "Shown from 07:42" line. */
    val fetchedAtMs: Long?,
    /** Whether the last read reached the server. */
    val reachable: Boolean,
    /** A read is on its way whose answer will be drawn. */
    val loading: Boolean,
    val problem: Problem?,
) {
    /** What a page says instead of, or over, its figures. */
    sealed interface Problem {
        /** The server does not have this page yet: the website's page is shown instead. */
        data object ServerTooOld : Problem

        /** There is no such night, activity or day. */
        data object Nothing : Problem

        /** That day is empty; [localDate] is the nearest one that is not. */
        data class Nearest(val localDate: String) : Problem

        /** The server refused, in its own words. */
        data class Refused(val message: String) : Problem

        /** The session is gone: back to sign-in. */
        data object SignedOut : Problem
    }
}

/**
 * The one way a page gets its figures: the stored copy at once, then the server's answer.
 *
 * Every read belongs to one [PageKey]. Its answer is drawn on that page and stored under that key,
 * whatever the person has opened since. Reads of the same page are numbered as they start, and an
 * answer older than the one already drawn is dropped, so a slow read cannot undo a newer one.
 *
 * **Close it before clearing the store.** A read that blocks cannot be interrupted, so it may still
 * answer after a sign-out or after somebody else has signed in. A closed loader is blank, draws and
 * stores nothing, and [close] waits for a save already under way, so clearing afterwards is final.
 * Make one with [of], which has the sign-out close it.
 *
 * Only a kind of failure is ever logged. A key holds a date and an exception's message can hold a
 * figure, so neither goes to the log.
 *
 * A page that asks for today has nothing stored until it was opened today. Without a connection it
 * then shows the newest copy of an earlier day, which [PageState.reachable] and
 * [PageState.fetchedAtMs] tell apart. That copy is never taken for today's: its ETag is not sent,
 * and an answer about today, whatever it is, takes its place.
 *
 * [open] and [close] may be called from any thread. The reads block, so [dispatcher] is IO.
 */
class PageLoader(
    private val client: PageClient,
    private val store: PageStore,
    private val owner: Owner,
    private val clock: () -> Long,
    dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val log: (String) -> Unit = { Log.w("haelan-pages", it) },
) : AutoCloseable {

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)

    /** Guards the pages and everything drawn. Never held over the disk, since [open] takes it on the main thread. */
    private val lock = Any()

    /** Held over every write, so [close] can wait for one. Whoever holds it never asks for [lock]. */
    private val disk = Any()

    @Volatile
    private var closed = false

    private val pages = mutableMapOf<PageKey, Page>()

    private var today: String? = null

    /** A page somebody looks at or that is being read; guarded by [lock], but for [written]. */
    private class Page(val key: PageKey) {
        val views = mutableListOf<View<*>>()

        /** The copy the views are drawn from, and whose ETag the next read sends. */
        var kept: PageStore.Kept? = null

        /** The server had no such page, so a copy still on the disk is on its way out. */
        var gone = false
        var started = 0

        /** The reads on their way, by number. */
        val running = mutableSetOf<Int>()

        /** The reads not finished with the disk either: until then the page is not forgotten, nor is their order. */
        var unfinished = 0

        /** The newest read the server answered. */
        var answered = 0

        /** The newest read whose answer reached the disk; guarded by [disk]. */
        var written = 0

        val loading get() = running.any { it > answered }
    }

    /** What a [PageState] says beside its value. */
    private data class Status(val reachable: Boolean, val loading: Boolean, val problem: Problem?)

    /** A body one view has parsed, ready to draw. */
    private fun interface Drawing {
        /** [older] when the body is an earlier day's, standing in for the page. */
        fun draw(fetchedAtMs: Long, status: Status, older: Boolean)
    }

    /**
     * One [open]: how it reads the body, and the state it draws. The state is held weakly, so a page
     * the person has left costs nothing once its screen lets go of it.
     */
    private class View<T>(private val parse: (String) -> T, state: MutableStateFlow<PageState<T>>, val takesOlder: Boolean) {
        private val state = WeakReference(state)

        /** What is drawn is an earlier day's; guarded by [lock]. */
        private var older = false

        val alive get() = state.get() != null

        /** Nothing of this page itself is drawn. */
        val blank get() = older || state.get()?.value?.value == null

        /** Has nothing to show, and no word from the server why. */
        val wantsEarlier get() = takesOlder && alive && blank && status?.problem == null
        val status get() = state.get()?.value?.let { Status(it.reachable, it.loading, it.problem) }

        fun parsed(json: String): Drawing? {
            val value = try {
                parse(json)
            } catch (e: Exception) {
                return null
            }
            return Drawing { fetchedAtMs, status, older ->
                this.older = older
                state.get()?.value = PageState(value, fetchedAtMs, status.reachable, status.loading, status.problem)
            }
        }

        fun show(status: Status) {
            val state = state.get() ?: return
            state.value = state.value.copy(reachable = status.reachable, loading = status.loading, problem = status.problem)
        }

        /** Nothing to draw any more. */
        fun blank(status: Status) {
            older = false
            state.get()?.value = PageState(null, null, status.reachable, status.loading, status.problem)
        }
    }

    /** The page's state: the stored copy as soon as it is read, then what the server says. */
    fun <T> open(key: PageKey, parse: (String) -> T): StateFlow<PageState<T>> = open(key, older = true, parse)

    /**
     * As [open] above. Without [older] a page for today is never drawn from an earlier day's copy:
     * for a part that stands beside today's figures from another answer.
     */
    fun <T> open(key: PageKey, older: Boolean, parse: (String) -> T): StateFlow<PageState<T>> {
        val state = MutableStateFlow(PageState<T>(null, null, reachable = true, loading = false, problem = null))
        val (page, number) = begin(key, View(parse, state, older)) ?: return state.asStateFlow()
        scope.launch { ask(page, number) }
        return state.asStateFlow()
    }

    /** Asks again, for whoever has the page open, and returns once that is settled. */
    suspend fun refresh(key: PageKey) {
        read(key)
    }

    /** [refresh], with what it came to; null when the loader was closed meanwhile. */
    internal suspend fun read(key: PageKey): PageRead? {
        val (page, number) = begin(key, null) ?: return null
        var read: PageRead? = null
        // In the loader's own scope: a screen that goes stops waiting, and the answer is still kept.
        scope.launch { read = ask(page, number) }.join()
        return read
    }

    /**
     * The key of a page for today, [build] given the date the server last called today; null until it
     * has. The phone's date is no substitute: past midnight, or in another zone, the two differ.
     */
    fun keyForToday(build: (today: String) -> PageKey): PageKey? = synchronized(lock) { today }?.let(build)

    override fun close() {
        synchronized(lock) {
            closed = true
            // Blank, not only still: whoever is on the screen next may be somebody else, and no read
            // will end the loading any more.
            pages.values.forEach { page ->
                page.views.toList().forEach { view -> view.status?.let { view.blank(it.copy(loading = false)) } }
            }
            pages.clear()
        }
        scope.cancel()
        // Whoever holds it is writing a page; anyone after this sees the loader closed.
        synchronized(disk) { }
    }

    /** Numbers a read of [key] and shows it as loading; null when closed. */
    private fun begin(key: PageKey, view: View<*>?): Pair<Page, Int>? {
        synchronized(lock) {
            if (closed) return null
            pages.values.forEach { page -> page.views.removeAll { !it.alive } }
            pages.values.removeAll { it.views.isEmpty() && it.unfinished == 0 }

            val page = pages.getOrPut(key) { Page(key) }
            if (view != null) page.views += view
            val number = ++page.started
            page.running += number
            page.unfinished++
            // A copy: a collector on the main thread runs at once, and may open something itself.
            page.views.toList().forEach { shown -> shown.status?.let { shown.show(it.copy(loading = true)) } }
            return page to number
        }
    }

    private fun ask(page: Page, number: Int): PageRead? {
        val read = try {
            val stored = drawStored(page)
            if (closed) return null
            client.get(page.key, stored?.etag).also { settle(page, number, stored, it) }
        } catch (e: Exception) {
            // Nobody planned for this one; the page must not go on loading because of it.
            log("a page could not be read: ${e.javaClass.simpleName}")
            PageRead.Unreachable(e).also { unreachable(page, number) }
        } finally {
            synchronized(lock) { page.unfinished-- }
        }
        return if (closed) null else read
    }

    /** Draws the stored copy where nothing is drawn yet. The copy whose ETag may be sent, or null. */
    private fun drawStored(page: Page): PageStore.Kept? {
        val (inMemory, answered) = synchronized(lock) {
            if (page.gone) return null
            page.kept to page.answered
        }
        val stored = inMemory ?: store.load(owner, page.key) ?: return null
        val named = todayIn(page.key, stored.json)
        var unreadable = false
        val sent = withDrawings(page, stored.json) { drawings ->
            // Another read was answered meanwhile, and knows better than the copy, unless it left it as it was.
            val overtaken = page.answered != answered && (inMemory == null || page.kept !== inMemory)
            if (closed || overtaken) return@withDrawings page.kept
            unreadable = nobodyReads(drawings)
            page.kept = if (unreadable) null else stored
            if (unreadable) return@withDrawings null
            if (today == null) today = named
            for ((view, drawing) in drawings) {
                val status = view.status ?: continue
                if (view.blank) drawing?.draw(stored.fetchedAtMs, status.copy(loading = page.loading), older = false)
            }
            stored
        }
        if (unreadable) {
            // An app update can read less than the one that stored it. Its ETag must not be sent:
            // the 304 would leave the page with nothing to draw.
            synchronized(disk) { if (!closed && page.written == 0) store.delete(owner, page.key) }
        }
        return sent
    }

    private fun settle(page: Page, number: Int, sent: PageStore.Kept?, read: PageRead) = when (read) {
        is PageRead.Fresh -> keep(page, number, PageStore.Kept(read.json, read.etag, clock()))
        // The answer to the ETag that was sent, so it confirms that copy and no other.
        PageRead.NotModified ->
            if (sent != null) keep(page, number, sent.copy(fetchedAtMs = clock())) else unreachable(page, number)
        is PageRead.Nearest -> gone(page, number, Problem.Nearest(read.localDate))
        PageRead.Nothing -> gone(page, number, Problem.Nothing)
        PageRead.TooOld -> refused(page, number, Problem.ServerTooOld)
        is PageRead.Refused -> refused(page, number, Problem.Refused(read.message))
        PageRead.Unauthorised -> refused(page, number, Problem.SignedOut)
        is PageRead.Unreachable -> unreachable(page, number)
    }

    /**
     * Draws [kept] on every view of [page], then stores it. A view that cannot read it keeps what it
     * had, a read gone wrong; with nothing drawn, it is most likely a server from before a field the
     * view needs, and calling that unreachable would send the person looking at their network.
     */
    private fun keep(page: Page, number: Int, kept: PageStore.Kept) {
        val named = todayIn(page.key, kept.json)
        val drawn = withDrawings(page, kept.json) { drawings ->
            val useless = nobodyReads(drawings)
            val answered = answer(page, number) { status ->
                if (!useless) {
                    page.kept = kept
                    page.gone = false
                    if (named != null) today = named
                }
                for ((view, drawing) in drawings) when {
                    drawing != null -> drawing.draw(kept.fetchedAtMs, status, older = false)
                    view.blank -> view.blank(status.copy(problem = Problem.ServerTooOld))
                    else -> view.show(status.copy(reachable = false))
                }
            }
            answered && !useless
        }
        if (!drawn) return
        write(page, number) {
            if (!store.save(owner, page.key, kept)) log("a page could not be kept on the phone")
        }
    }

    /** The server says there is no such page, so the copy of when there was one goes too. */
    private fun gone(page: Page, number: Int, problem: Problem) {
        val drawn = answer(page, number) { status ->
            page.kept = null
            page.gone = true
            page.views.forEach { it.blank(status.copy(problem = problem)) }
        }
        if (drawn) write(page, number) { store.delete(owner, page.key) }
    }

    private fun refused(page: Page, number: Int, problem: Problem) {
        answer(page, number) { status ->
            val said = status.copy(problem = problem)
            page.views.forEach { if (it.blank) it.blank(said) else it.show(said) }
        }
    }

    /**
     * No answer: the page stays as it is, and an older read still on its way may yet draw. Where
     * nothing is drawn, an earlier day's copy is.
     */
    private fun unreachable(page: Page, number: Int) {
        val earlier = earlierCopy(page, number)
        if (earlier == null) return synchronized(lock) { failed(page, number, null, emptyMap()) }
        withDrawings(page, earlier.json) { failed(page, number, earlier, it) }
    }

    /** Under [lock]: read [number] of [page] failed, with [earlier] as each view reads it to fall back on. */
    private fun failed(page: Page, number: Int, earlier: PageStore.Kept?, drawings: Map<View<*>, Drawing?>) {
        page.running -= number
        if (closed || number <= page.answered) return
        page.views.toList().forEach { view ->
            val status = view.status?.copy(reachable = false, loading = page.loading) ?: return@forEach
            val drawing = if (view.wantsEarlier && !page.gone) drawings[view] else null
            if (earlier != null && drawing != null) drawing.draw(earlier.fetchedAtMs, status, older = true) else view.show(status)
        }
    }

    /** What to show of [page] when read [number] of it failed: the newest copy of a day before today, or null. */
    private fun earlierCopy(page: Page, number: Int): PageStore.Kept? {
        val day = synchronized(lock) {
            if (closed || page.gone || number <= page.answered || page.views.none { it.wantsEarlier }) return null
            today
        } ?: return null
        return page.key.before(day).firstNotNullOfOrNull { store.load(owner, it) }
    }

    /** Runs [draw] as the answer to read [number], unless the loader is closed or a newer answer is drawn. */
    private fun answer(page: Page, number: Int, draw: (Status) -> Unit): Boolean {
        synchronized(lock) {
            page.running -= number
            if (closed || number < page.answered) return false
            page.answered = number
            draw(Status(reachable = true, loading = page.loading, problem = null))
            return true
        }
    }

    /** Runs [change] on the disk, in the order of the reads and never after [close]. */
    private fun write(page: Page, number: Int, change: () -> Unit) {
        synchronized(disk) {
            if (closed || number < page.written) return
            page.written = number
            change()
        }
    }

    /**
     * Runs [draw] under [lock] with [json] as every view of [page] reads it, null for a view that
     * cannot. The parsing is done outside the lock, so it goes round again for a view opened meanwhile.
     */
    private fun <R> withDrawings(page: Page, json: String, draw: (Map<View<*>, Drawing?>) -> R): R {
        val drawings = mutableMapOf<View<*>, Drawing?>()
        while (true) {
            val unread = synchronized(lock) {
                val unread = page.views.filter { it.alive && it !in drawings }
                if (unread.isEmpty()) return draw(drawings)
                unread
            }
            unread.forEach { drawings[it] = it.parsed(json) }
        }
    }

    private fun nobodyReads(drawings: Map<View<*>, Drawing?>) = drawings.isNotEmpty() && drawings.values.all { it == null }

    /** The day today's dashboard is for; null for any other page. */
    private fun todayIn(key: PageKey, json: String): String? {
        if (key != PageKey.GLANCE) return null
        return runCatching { JSONObject(json).getString("today") }.getOrNull()?.takeIf { it.isNotEmpty() }
    }

    companion object {
        /** The app's loader for this session, closed by a sign-out; its screen closes it through [GlanceRegistry.close]. */
        fun of(context: Context, owner: Owner, cookie: String): PageLoader = GlanceRegistry.app.register(
            PageLoader(PageClient(owner, cookie), PageStore.of(context), owner, System::currentTimeMillis),
        )
    }
}
