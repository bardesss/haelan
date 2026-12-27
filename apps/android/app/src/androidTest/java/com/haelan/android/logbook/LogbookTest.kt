package com.haelan.android.logbook

import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.PageContext
import com.haelan.android.app.pageFor
import com.haelan.android.glance.DayLog
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.LogSheetModel
import com.haelan.android.glance.LoggedEvent
import com.haelan.android.glance.QuickLogCalls
import com.haelan.android.glance.QuickLogClient.Answer
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The Logbook on a real Android, with the answers the server really gives (apps/server/test/android-logbook-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class LogbookTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "logbook-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null
    private var model: LogSheetModel? = null
    private val opened = CopyOnWriteArrayList<AppRoute>()

    /** The day the app last heard is today. */
    private var heard by mutableStateOf<String?>(null)

    @After
    fun clean() {
        model?.close()
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open("logbook/$name.json").bufferedReader().use { it.readText() }

    /** A server that keeps what is logged on it, as the real one does. */
    private inner class Server(private val overview: String = "overview", today: String = "today") : QuickLogCalls {
        val sent = CopyOnWriteArrayList<String>()

        @Volatile
        var online = true

        /** Holds a tap's answer back, and then refuses it. */
        @Volatile
        var refusal: CountDownLatch? = null

        private val days = mutableMapOf(TODAY to JSONObject(fixture(today)), YESTERDAY to JSONObject(fixture("yesterday")))

        private fun day(date: String) = days.getOrPut(date) { JSONObject(fixture("empty-today")) }

        @Synchronized
        fun answer(path: String): InstanceClient.Outcome<InstanceClient.Reply> = when {
            !online -> InstanceClient.Outcome.Failed(IOException("no route"))
            path == LOGBOOK.path -> ok(fixture(overview))
            path.startsWith("quick-log/day/") -> ok(day(path.substringAfterLast('/')).toString())
            else -> refused(404, """{"error":{"code":"not_found","message":"none"}}""")
        }

        private fun <T> reached(value: () -> T): Answer<T> = if (online) Answer.Ok(value()) else Answer.Unreachable(IOException("no route"))

        @Synchronized
        override fun dayLog(localDate: String): Answer<DayLog> = reached { GlanceParser.parseDayLog(day(localDate).toString()) }

        override fun tap(kind: String, day: String): Answer<LoggedEvent> {
            sent += "tap $kind $day"
            refusal?.let {
                it.await(30, TimeUnit.SECONDS)
                return Answer.Refused("Too many today")
            }
            return synchronized(this) {
                reached {
                    val counts = day(day).getJSONObject("counts")
                    counts.put(kind, (if (counts.has(kind)) counts.getInt(kind) else 0) + 1)
                    LoggedEvent("e${sent.size}", kind, day)
                }
            }
        }

        override fun undo(eventId: String): Answer<Unit> = reached { sent += "undo $eventId" }

        @Synchronized
        override fun setMood(day: String, score: Int?): Answer<Unit> {
            sent += "mood $day $score"
            return reached { day(day).put("mood", score ?: JSONObject.NULL) }
        }

        override fun savePresets(kinds: List<String>): Answer<List<String>> = reached { kinds }

        @Synchronized
        override fun saveNote(day: String, body: String): Answer<Unit> {
            sent += "note $day $body"
            return reached { day(day).put("note", body) }
        }
    }

    private fun ok(body: String) = InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))

    private fun refused(status: Int, body: String) = InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(status, body))

    private fun logbook(
        server: Server,
        language: String = "en",
        fontScale: Float = 1f,
        today: String? = TODAY,
        logAllowed: Boolean = true,
        before: (PageLoader) -> Unit = {},
        answer: (String) -> InstanceClient.Outcome<InstanceClient.Reply> = server::answer,
    ) {
        model?.close()
        loader?.close()
        opened.clear()
        heard = today
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ -> answer(path.removePrefix("/api/v1/p/p1/")) })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        before(reads)
        val log = LogSheetModel({ server }, Dispatchers.IO, onWrote = { day -> runBlocking { reads.refresh(dayLogKey(day)) } }, onSignedOut = {})
        model = log
        fun context(today: String?) = PageContext(
            loader = reads, nav = { opened += it }, back = {}, today = today, zone = ZoneId.of("Europe/Amsterdam"),
            locale = Locale.forLanguageTag(language), logAllowed = logAllowed, log = {}, website = { Text("The website's page") },
            signedOut = {}, logbook = log,
        )
        show(language, fontScale) {
            AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) {
                checkNotNull(pageFor(AppRoute.Logbook)).content(AppRoute.Logbook, context(heard))
            }
        }
    }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun AccessibilityNodeInfo.says(text: String) = this.text?.toString() == text || contentDescription?.toString() == text

    /** The control that says [text], or null while it is not on the screen. */
    private fun control(text: String) = nodes().firstOrNull { node ->
        (node.isClickable || node.isCheckable || node.isSelected || !node.isEnabled) && node.within().any { it.says(text) }
    }

    private fun press(text: String) {
        val node = await(text) { (control(text) ?: null.also { scrollOn() })?.takeIf { it.isEnabled } }
        assertTrue(text, node.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    /** Whether the face [name] is the chosen one. */
    private fun chosen(name: String) = control(name)?.let { it.isSelected || it.isChecked } == true

    /** From just under the strip of days, where no field can be. */
    private fun swipe(toEarlier: Boolean) {
        val strip = await("the strip") { control("Sunday, September 6") }.bounds()
        val width = instrumentation.targetContext.resources.displayMetrics.widthPixels
        val (left, right) = width / 5 to width * 4 / 5
        val y = strip.bottom + strip.height() / 2
        if (toEarlier) swipe(left to y, right to y, 200) else swipe(right to y, left to y, 200)
    }

    private fun field() = nodes().firstOrNull { it.isEditable }

    private fun type(text: String) {
        val typed = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        assertTrue(await("the note's field") { field()?.takeIf { it.isEnabled } ?: null.also { scrollOn() } }.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, typed))
        await("the typed note") { field()?.takeIf { it.text?.toString() == text } }
    }

    private fun noted(text: String) =
        await(text) { field()?.takeIf { it.text?.toString() == text } ?: null.also { scrollOn() } }

    @Test
    fun aMoodTappedTwiceIsTakenBack() {
        val server = Server()
        logbook(server)
        await("the mood of today") { true.takeIf { chosen("Good") } }
        press("Great")
        await("the other face") { true.takeIf { chosen("Great") && !chosen("Good") } }
        await("the save") { server.sent.firstOrNull { it == "mood $TODAY 5" } }
        assertTrue("somebody with TalkBack can press it again", checkNotNull(control("Great")).isClickable)
        press("Great")
        await("no face") { true.takeIf { control("Great") != null && !chosen("Great") } }
        await("the save") { server.sent.firstOrNull { it == "mood $TODAY null" } }
    }

    @Test
    fun aRefusedTapTakesItsCountBack() {
        val server = Server()
        val held = CountDownLatch(1)
        server.refusal = held
        logbook(server)
        press("Caffeine, 1 today")
        await("the tap counted at once") { control("Caffeine, 2 today") }
        held.countDown()
        await("the count taken back") { control("Caffeine, 1 today") }
        await("the reason") { find("Too many today") ?: null.also { scrollOn() } }
    }

    @Test
    fun aTapThatLandsCanBeUndone() {
        val server = Server()
        logbook(server)
        press("Sauna")
        await("its count") { control("Sauna, 1 today") }
        press("Undo")
        await("the undo") { server.sent.firstOrNull { it.startsWith("undo ") } }
        await("no count") { true.takeIf { model?.page?.value?.count("sauna") == 0 } }
    }

    @Test
    fun offlineTheControlsAreOffAndSayWhy() {
        store.save(owner, LOGBOOK, PageStore.Kept(fixture("overview"), null, System.currentTimeMillis()))
        store.save(owner, dayLogKey(TODAY), PageStore.Kept(fixture("today"), null, System.currentTimeMillis()))
        val server = Server().apply { online = false }
        logbook(server, today = null)
        await("why") { find("Logging needs a connection.") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        assertTrue("what was logged is still there", chosen("Good"))
        for (name in listOf("Bad", "Great", "Caffeine, 1 today", "Note")) {
            assertFalse("$name is off", await(name) { control(name) ?: null.also { scrollOn() } }.isEnabled)
        }
        picture("logbook-offline")

        server.online = true
        gone()
        logbook(server)
        press("Great")
        await("the save") { server.sent.firstOrNull { it == "mood $TODAY 5" } }
        assertNull(find("Logging needs a connection."))
    }

    @Test
    fun anEarlierDaysLogIsNeverShownAsTodays() {
        store.save(owner, LOGBOOK, PageStore.Kept(fixture("overview"), null, System.currentTimeMillis()))
        store.save(owner, dayLogKey(YESTERDAY), PageStore.Kept(fixture("yesterday"), null, System.currentTimeMillis()))
        // The dashboard has said which day it is, and then the connection is gone.
        val dashboard = JSONObject().put("today", TODAY).toString()
        logbook(
            Server().apply { online = false },
            before = { reads ->
                reads.open(PageKey.GLANCE) { it }
                await<PageKey>("which day it is") { reads.keyForToday(::dayLogKey) }
            },
        ) { path -> if (path == PageKey.GLANCE.path) ok(dashboard) else InstanceClient.Outcome.Failed(IOException("no route")) }
        await("why there is nothing") { find("This page needs a connection the first time you open it.") }
        assertNull(find("How do you feel?"))
        assertNull(find("Birthday at the lake."))
    }

    @Test
    fun aDayIsLoggedAlsoWhenOnlyTheWeeksFail() {
        val server = Server()
        logbook(server) { path ->
            if (path == LOGBOOK.path) InstanceClient.Outcome.Failed(IOException("no route")) else server.answer(path)
        }
        press("Great")
        await("the save") { server.sent.firstOrNull { it == "mood $TODAY 5" } }
        assertNull(find("Logging needs a connection."))
    }

    @Test
    fun anUnfinishedNoteSurvivesASwipeToAnotherDay() {
        val server = Server()
        logbook(server)
        press("Note")
        type("Slept in")
        swipe(toEarlier = true)
        await("yesterday") { true.takeIf { control("Saturday, September 5")?.isSelected == true } }
        noted("Birthday at the lake.")
        await("the save") { server.sent.firstOrNull() }
        assertEquals(listOf("note $TODAY Slept in"), server.sent.toList())
        swipe(toEarlier = false)
        await("today") { true.takeIf { control("Sunday, September 6")?.isSelected == true } }
        noted("Slept in")
    }

    @Test
    fun quickLoggingOffStillShowsThePage() {
        val server = Server()
        logbook(server, logAllowed = false)
        press("Great")
        await("the save") { server.sent.firstOrNull { it == "mood $TODAY 5" } }
    }

    @Test
    fun aPastDayIsLoggedOnItsOwnDate() {
        val server = Server()
        logbook(server)
        press("Saturday, September 5")
        await("the question about that day") { find("How did you feel?") }
        assertTrue("${wholeHeight()} dp is longer than a page should be, with a note", wholeHeight() <= LONGEST)
        press("Alcohol, 1 that day")
        await("the tap") { server.sent.firstOrNull { it == "tap alcohol $YESTERDAY" } }
        picture("logbook-yesterday")
    }

    @Test
    fun pastMidnightThePageGoesOnToTheNewDay() {
        val server = Server()
        var overview = JSONObject(fixture("overview")).put("today", YESTERDAY).toString()
        logbook(server, today = YESTERDAY, answer = { if (it == LOGBOOK.path) ok(overview) else server.answer(it) })
        await("the old day") { true.takeIf { control("Saturday, September 5")?.isSelected == true } }
        overview = fixture("overview")
        instrumentation.runOnMainSync { heard = TODAY }
        await("the new day") { true.takeIf { control("Sunday, September 6")?.isSelected == true } }
        press("Great")
        await("the save") { server.sent.firstOrNull { it == "mood $TODAY 5" } }
        // The day that was today is now one to swipe back to.
        swipe(toEarlier = true)
        await("the day before") { true.takeIf { control("Saturday, September 5")?.isSelected == true } }
        await("its question") { find("How did you feel?") }
    }

    /** The page with the weeks as they were stored a day ago, which the server does not give again. */
    private fun weeksOfYesterday(overview: String): Server {
        store.save(owner, LOGBOOK, PageStore.Kept(fixture(overview), null, System.currentTimeMillis() - 26 * 3_600_000L))
        val server = Server()
        logbook(server, answer = { path -> if (path == LOGBOOK.path) InstanceClient.Outcome.Failed(IOException("no route")) else server.answer(path) })
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        return server
    }

    @Test
    fun emptyWeeksOfADayThatIsOverSayNothingAboutTheNewOne() {
        weeksOfYesterday("empty-overview")
        do assertNull(find("Nothing logged yet")) while (scrollOn())
        assertNull(find("Nothing logged yet"))
        assertTrue("the end of the page", control("All figures") != null)
    }

    @Test
    fun aDayThatIsOverPressedInTheStripStaysThatDay() {
        val server = weeksOfYesterday("overview")
        press("Saturday, September 5")
        await("yesterday on screen") { control("Saturday, September 5")?.takeIf { it.isSelected } }
        press("Sunday, September 6")
        await("the day that is over") { control("Sunday, September 6")?.takeIf { it.isSelected } }
        instrumentation.runOnMainSync { heard = "2026-09-07" }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        press("Great")
        await("the save, on the day that was pressed") { server.sent.firstOrNull { it == "mood $TODAY 5" } }
    }

    @Test
    fun aServerWithoutTheLogbookHasTheWebsitesPage() {
        logbook(Server(), answer = { refused(404, """{"error":{"code":"not_found","message":"none"}}""") })
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", find("Logbook"))
    }

    @Test
    fun allFiguresOpensTheWebsitesPage() {
        logbook(Server())
        press("All figures")
        assertEquals(AppRoute.Web("/logbook", "Logbook"), await("another page") { opened.firstOrNull() })
    }

    @Test
    fun somebodyWhoNeverLoggedCanStart() {
        logbook(Server(overview = "empty-overview", today = "empty-today"))
        await("the page") { find("How do you feel?") }
        await("the sentence") { find("Nothing logged yet") ?: null.also { scrollOn() } }
        picture("logbook-empty")
    }

    @Test
    fun theLogbookIsReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for ((language, fontScale) in listOf("en" to 1f, "nl" to 1f, "en" to 2f, "nl" to 2f)) {
                logbook(Server(), language, fontScale)
                await("the page") { find(if (language == "en") "How do you feel?" else "Hoe voel je je?") }
                val name = "logbook-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                if (fontScale == 1f && wholeHeight() > LONGEST) wrong += "$name: ${wholeHeight()} dp is longer than a page should be"
                var piece = 1
                do picture("$name-${piece++}") while (scrollOn())
                gone()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private companion object {
        const val TODAY = "2026-09-06"
        const val YESTERDAY = "2026-09-05"

        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
