package com.haelan.android.glance

import com.haelan.android.glance.QuickLogClient.Answer
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The log sheet's calls, driven through a fake instance: what is read and when, what a write
 * refreshes, and what a reopened sheet shows while the answers behind it are still out.
 *
 * Unconfined unless a test needs an answer held back, when [QueueDispatcher] runs the calls in the
 * order the test chooses.
 */
class LogSheetModelTest {

    private val today = "2026-09-27"
    private val glanceLog = DayLog(listOf("caffeine", "alcohol"), 3, mapOf("caffeine" to 1), "Slept badly.", today)
    private val calls = FakeCalls()
    private var refreshed = 0
    private var signedOut = 0

    private fun model(dispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.Unconfined) =
        LogSheetModel({ calls }, dispatcher, onWrote = { refreshed++ }, onSignedOut = { signedOut++ })

    private val model = model()
    private val sheet get() = model.state.value

    @Test
    fun `the screen's day opens from the glance's log, without a read`() {
        model.open(today, glanceLog)
        assertEquals(glanceLog, sheet?.log)
        assertEquals(emptyList<String>(), calls.sent)
    }

    @Test
    fun `a write that lands refreshes the glance, and one that fails does not`() {
        model.open(today, glanceLog)
        model.tap("caffeine")
        assertEquals(1, refreshed)
        calls.tapAnswer = Answer.Refused("2026-09-28 is after today")
        model.tap("caffeine")
        assertEquals(1, refreshed)
        assertEquals(SheetProblem.Said("2026-09-28 is after today"), sheet?.chipsProblem)
        assertEquals(2, sheet?.count("caffeine"))
    }

    @Test
    fun `a step saves the typed note to its own day, then reads the stepped day`() {
        model.open(today, glanceLog)
        model.typeNote("Birthday")
        model.step("2026-09-26")
        assertEquals(listOf("note 2026-09-27 Birthday", "day 2026-09-26"), calls.sent)
        assertEquals("2026-09-26", sheet?.day)
        assertEquals(calls.dayAnswer.let { (it as Answer.Ok).value }, sheet?.log)
    }

    @Test
    fun `stepping back to the screen's day draws what the sheet left there, and reads it again`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.tap("alcohol")
        held.step("2026-09-26")
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        held.step(today)
        assertEquals(1, held.state.value?.count("alcohol"))
        assertEquals(listOf("tap alcohol 2026-09-27", "day 2026-09-26"), calls.sent)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals("day 2026-09-27", calls.sent.last())
        assertEquals(1, held.state.value?.count("travel"))
    }

    @Test
    fun `a note cannot be typed before the day is read again`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.step("2026-09-26")
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        held.step(today)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        calls.dayAnswer = Answer.Ok(DayLog(listOf("travel"), 2, emptyMap(), "From the website", today))
        held.step("2026-09-26")
        held.typeNote("Old, and more")
        assertEquals("", held.state.value?.noteText)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals("From the website", held.state.value?.noteText)
        held.typeNote("From the website, and more")
        assertEquals("From the website, and more", held.state.value?.noteText)
    }

    @Test
    fun `today's note changed elsewhere is what the sheet opens with the second time`() {
        model.open(today, glanceLog)
        model.dismiss()
        val newer = glanceLog.copy(note = "From the website")
        model.glanceArrived(today, newer)
        calls.dayAnswer = Answer.Ok(newer)
        model.open(today, newer)
        assertEquals("From the website", sheet?.noteText)
    }

    @Test
    fun `a glance that is not from just now is drawn, and read again`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "From the website"))
        held.open(today, glanceLog, fresh = false)
        assertEquals("Slept badly.", held.state.value?.noteText)
        assertEquals(false, held.state.value?.confirmed)
        queue.runFirst()
        assertEquals("From the website", held.state.value?.noteText)
    }

    @Test
    fun `today opened without an answer of the glance is read, also when an old glance let the kept day go`() {
        model.open(today, glanceLog)
        model.dismiss()
        model.glanceArrived(today, glanceLog)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "From the website"))
        model.openOn(today, today)
        assertEquals("From the website", sheet?.noteText)
    }

    @Test
    fun `a sheet left open is read again when the app is back, unless a note is being written`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.resumed()
        held.open(today, glanceLog)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "From the website"))
        held.resumed()
        assertEquals(false, held.state.value?.confirmed)
        queue.runFirst()
        assertEquals("From the website", held.state.value?.noteText)
        held.typeNote("From the website, and more")
        held.resumed()
        assertEquals(true, held.state.value?.confirmed)
        assertEquals(0, queue.tasks.size)
    }

    @Test
    fun `a sheet left open is read again after a failed note and under a tap still out`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        calls.noteAnswer = Answer.Unreachable(RuntimeException("down"))
        held.open(today, glanceLog)
        held.typeNote("Birthday")
        held.commitNote()
        queue.runFirst()
        held.tap("caffeine")
        held.resumed()
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "From the website"))
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(true, held.state.value?.confirmed)
        assertEquals("Birthday", held.state.value?.noteText)
        held.dismiss()
        assertEquals("not sent over the newer one", 1, calls.sent.count { it.startsWith("note ") })
    }

    @Test
    fun `only the newest read of a day counts`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog, fresh = false)
        held.dismiss()
        held.open(today, glanceLog, fresh = false)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "Older"))
        queue.runFirst()
        assertEquals("the first read says nothing any more", false, held.state.value?.confirmed)
        assertEquals("Slept badly.", held.state.value?.noteText)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "Newer"))
        queue.runFirst()
        assertEquals("Newer", held.state.value?.noteText)
        assertEquals(true, held.state.value?.confirmed)
    }

    @Test
    fun `a slow read says nothing over a glance answered after it`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog, fresh = false)
        held.dismiss()
        held.glanceArrived(today, glanceLog)
        val newer = glanceLog.copy(note = "Newer")
        held.open(today, newer)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "Older"))
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(newer, held.state.value?.log)
    }

    @Test
    fun `a read waits for the chips saved on another day`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.step("2026-09-26")
        queue.runFirst()
        held.startEdit()
        held.addSuggestion("caffeine")
        held.saveEdit()
        held.step(today)
        queue.runLast()
        assertEquals("today is not asked for yet", listOf("day 2026-09-26"), calls.sent)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(listOf("day 2026-09-26", "presets travel,caffeine", "day 2026-09-27"), calls.sent)
    }

    @Test
    fun `a day that could not be read again says why, and its note waits for the retry`() {
        model.open(today, glanceLog)
        model.dismiss()
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.open(today, glanceLog)
        assertEquals(SheetProblem.Unreachable, sheet?.loadProblem)
        assertEquals("what is known is still drawn", 3, sheet?.mood)
        model.typeNote("Old, and more")
        model.dismiss()
        assertEquals(listOf("day 2026-09-27"), calls.sent)
        model.open(today, glanceLog)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "From the website"))
        var asking: SheetProblem? = SheetProblem.Unreachable
        calls.onDay = { asking = sheet?.loadProblem }
        model.retryLoad()
        assertNull("no reason, and no second retry, while it is asked", asking)
        assertNull(sheet?.loadProblem)
        assertEquals("From the website", sheet?.noteText)
        assertEquals(true, sheet?.confirmed)
    }

    @Test
    fun `a new today confirmed under an open sheet retitles it in place, and the typed note survives unsent`() {
        val queue = QueueDispatcher()
        val model = model(queue)
        model.open(today, glanceLog)
        model.typeNote("Birthday")
        model.todayConfirmed("2026-09-28")
        val open = model.state.value
        assertEquals(today, open?.day)
        assertEquals(false, open?.isToday)
        assertEquals("2026-09-28", open?.nextDay)
        assertEquals("Birthday", open?.noteText)
        assertEquals(0, queue.tasks.size)

        // The draft goes out only when the reader leaves the sheet, and to the day it was typed for.
        model.dismiss()
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(listOf("note 2026-09-27 Birthday"), calls.sent)
    }

    @Test
    fun `the same today confirmed again leaves the open sheet alone`() {
        model.open(today, glanceLog)
        model.typeNote("Birthday")
        model.todayConfirmed(today)
        assertEquals(today, sheet?.day)
        assertEquals("Birthday", sheet?.noteText)
    }

    @Test
    fun `dismiss saves the note once, after a blur already saved it`() {
        model.open(today, glanceLog)
        model.typeNote("Birthday")
        model.commitNote()
        model.dismiss()
        assertEquals(listOf("note 2026-09-27 Birthday"), calls.sent)
        assertNull(sheet)
    }

    @Test
    fun `a sheet reopened before the glance catches up shows the note saved as it closed`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.typeNote("Birthday")
        held.dismiss()
        queue.runFirst()
        held.open(today, glanceLog)
        assertEquals("Birthday", held.state.value?.noteText)
    }

    @Test
    fun `a glance that has caught up is what the next opening draws`() {
        model.open(today, glanceLog)
        model.typeNote("Birthday")
        model.dismiss()
        val newer = glanceLog.copy(note = "Birthday", counts = mapOf("caffeine" to 4))
        model.glanceArrived(today, newer)
        model.open(today, newer)
        assertEquals(4, sheet?.count("caffeine"))
    }

    @Test
    fun `an older glance arriving does not take the saved note back`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.typeNote("Birthday")
        held.dismiss()
        queue.runFirst()
        held.glanceArrived(today, glanceLog)
        held.open(today, glanceLog)
        assertEquals("Birthday", held.state.value?.noteText)
    }

    @Test
    fun `a note save failing after the sheet closed is there again at the next opening, with its reason`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        calls.noteAnswer = Answer.Unreachable(RuntimeException("down"))
        held.open(today, glanceLog)
        held.typeNote("Birthday")
        held.dismiss()
        held.open(today, glanceLog)
        assertEquals("Birthday", held.state.value?.noteText)
        held.dismiss()
        queue.runFirst()
        held.open(today, glanceLog)
        assertEquals("Birthday", held.state.value?.noteText)
        assertEquals("Slept badly.", held.state.value?.noteSaved)
        assertEquals(SheetProblem.Unreachable, held.state.value?.noteProblem)
        // A glance that says the same as the last read is no reason to let this one go.
        held.dismiss()
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        held.glanceArrived(today, glanceLog.copy(note = null))
        held.open(today, glanceLog.copy(note = null))
        assertEquals("Birthday", held.state.value?.noteText)
        assertEquals(0, refreshed)
    }

    @Test
    fun `a tap still out when the sheet closes lands in its own day`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.tap("alcohol")
        held.dismiss()
        queue.runFirst()
        held.open(today, glanceLog)
        assertEquals(1, held.state.value?.count("alcohol"))
        assertEquals(1, held.state.value?.log?.counts?.get("alcohol"))
    }

    @Test
    fun `a stepped day's read waits for that day's note save`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.step("2026-09-26")
        queue.runFirst()
        held.typeNote("Rainy")
        held.step(today)
        held.step("2026-09-26")
        // The second read of 09-26 is queued behind the note save sent for it.
        queue.runLast()
        assertEquals(listOf("day 2026-09-26"), calls.sent)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(listOf("day 2026-09-26", "note 2026-09-26 Rainy", "day 2026-09-27", "day 2026-09-26"), calls.sent)
    }

    @Test
    fun `stepping back to the screen's day after a glance caught up draws that glance, not the one it opened with`() {
        model.open(today, glanceLog)
        model.typeNote("Birthday")
        model.step("2026-09-26")
        // The refresh after the save arrives while the sheet is on the day before.
        model.glanceArrived(today, glanceLog.copy(note = "Birthday"))
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.step(today)
        assertEquals("Birthday", sheet?.noteText)
        assertEquals("Birthday", sheet?.log?.note)
    }

    @Test
    fun `a stepped day's read waits for a tap still out on that day`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.step("2026-09-26")
        queue.runFirst()
        held.tap("travel")
        held.step(today)
        held.step("2026-09-26")
        // The read runs first, and waits: the tap goes out before it asks.
        queue.runLast()
        assertEquals(listOf("day 2026-09-26"), calls.sent)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(listOf("day 2026-09-26", "tap travel 2026-09-26", "day 2026-09-27", "day 2026-09-26"), calls.sent)
        assertEquals(1, held.state.value?.count("travel"))
    }

    @Test
    fun `a read answered while a write started is asked again once the write is answered`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.open(today, glanceLog)
        held.step("2026-09-26")
        var tapped = false
        calls.onDay = { if (!tapped) { tapped = true; held.tap("travel") } }
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(listOf("day 2026-09-26", "tap travel 2026-09-26", "day 2026-09-26"), calls.sent)
        assertEquals(1, held.state.value?.count("travel"))
        assertEquals(emptyMap<String, Int>(), held.state.value?.deltas)
    }

    @Test
    fun `chips saved on one day are every kept day's chips`() {
        model.open(today, glanceLog)
        model.step("2026-09-26")
        model.startEdit()
        model.addSuggestion("caffeine")
        model.saveEdit()
        // Without an answer today is drawn from what is kept.
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.step(today)
        assertEquals(listOf("travel", "caffeine"), sheet?.log?.presets)
    }

    @Test
    fun `chips saved on another day reach the screen's day even after its kept sheet was let go`() {
        model.open(today, glanceLog)
        model.step("2026-09-26")
        // The glance caught up while the sheet was on the day before: today's kept sheet is let
        // go, so stepping back rebuilds it from the screen's log, which must carry the new chips.
        model.glanceArrived(today, glanceLog)
        model.startEdit()
        model.addSuggestion("caffeine")
        model.saveEdit()
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.step(today)
        assertEquals(listOf("travel", "caffeine"), sheet?.log?.presets)
    }

    @Test
    fun `Done with the chips unchanged sends nothing and refreshes nothing`() {
        model.open(today, glanceLog)
        model.startEdit()
        model.saveEdit()
        assertEquals(emptyList<String>(), calls.sent)
        assertEquals(0, refreshed)
        assertNull(sheet?.edit)
    }

    @Test
    fun `Done adds a typed kind before saving, rather than dropping it`() {
        model.open(today, glanceLog)
        model.startEdit()
        model.typeDraft(" travel ")
        model.saveEdit()
        assertEquals(listOf("presets caffeine,alcohol,travel"), calls.sent)
        assertEquals(listOf("caffeine", "alcohol", "travel"), sheet?.log?.presets)
        assertNull(sheet?.edit)
    }

    @Test
    fun `Add puts the typed kind on the list, empties the field, and sends nothing until Done`() {
        model.open(today, glanceLog)
        model.startEdit()
        model.typeDraft("travel")
        model.addDraft()
        assertEquals(listOf("caffeine", "alcohol", "travel"), sheet?.edit?.kinds)
        assertEquals("", sheet?.edit?.draft)
        assertEquals(emptyList<String>(), calls.sent)
    }

    @Test
    fun `Done with a duplicate typed kind shows why, and sends nothing`() {
        model.open(today, glanceLog)
        model.startEdit()
        model.typeDraft("Caffeine")
        model.saveEdit()
        assertEquals(emptyList<String>(), calls.sent)
        assertEquals(EditProblem.Duplicate("caffeine"), sheet?.edit?.problem)
        assertEquals(0, refreshed)
    }

    @Test
    fun `undo deletes the latest tap's event`() {
        model.open(today, glanceLog)
        calls.nextEventId = "e9"
        model.tap("alcohol")
        model.undo()
        assertEquals(listOf("tap alcohol 2026-09-27", "undo e9"), calls.sent)
        assertEquals(0, sheet?.count("alcohol"))
    }

    @Test
    fun `the mood and the chips are sent as chosen`() {
        model.open(today, glanceLog)
        model.chooseMood(3)
        model.chooseMood(null)
        model.startEdit()
        model.moveKind("alcohol", -1)
        model.saveEdit()
        assertEquals(listOf("mood 2026-09-27 3", "mood 2026-09-27 null", "presets alcohol,caffeine"), calls.sent)
        assertEquals(listOf("alcohol", "caffeine"), sheet?.log?.presets)
        assertNull(sheet?.edit)
    }

    @Test
    fun `a 401 signs out`() {
        model.open(today, glanceLog)
        calls.moodAnswer = Answer.Unauthorised
        model.chooseMood(5)
        assertEquals(1, signedOut)
        assertEquals(3, sheet?.mood)
    }

    // On a page instead of in the sheet.

    private val yesterday = "2026-09-26"
    private val page get() = model.page.value

    @Test
    fun `the log is on the page or in the sheet, never both`() {
        model.showPage(today, today)
        assertEquals(today, page?.day)
        assertNull(sheet)
        model.open(today, glanceLog)
        assertEquals(today, sheet?.day)
        assertNull(page)
        model.leavePage()
        assertEquals("a page that is gone leaves the sheet open", today, sheet?.day)
    }

    @Test
    fun `a page reads its day, and again when it comes back to the front, and keeps what is typed`() {
        model.showPage(today, today)
        model.typeNote("Birth")
        model.showPage(today, today)
        assertEquals(listOf("day $today", "day $today"), calls.sent)
        assertEquals("Birth", page?.noteText)
    }

    @Test
    fun `an unfinished note survives another day`() {
        model.showPage(today, today)
        model.typeNote("Birthday")
        model.showPage(yesterday, today)
        assertEquals(listOf("day $today", "note $today Birthday", "day $yesterday"), calls.sent)
        assertEquals("", page?.noteText)
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.showPage(today, today)
        assertEquals("Birthday", page?.noteText)
    }

    @Test
    fun `a note that could not be saved is still there on the way back, with its reason`() {
        calls.noteAnswer = Answer.Refused("too long")
        model.showPage(today, today)
        model.typeNote("Birthday")
        model.showPage(yesterday, today)
        model.glanceArrived(today, DayLog(listOf("travel"), 2, mapOf("travel" to 1), null, today))
        model.showPage(today, today)
        assertEquals("Birthday", page?.noteText)
        assertEquals(SheetProblem.Said("too long"), page?.noteProblem)
    }

    @Test
    fun `leaving the page saves its note, once`() {
        model.showPage(today, today)
        model.typeNote("Birthday")
        model.commitNote()
        model.leavePage()
        model.leavePage()
        assertEquals(listOf("day $today", "note $today Birthday"), calls.sent)
        assertNull(page)
    }

    @Test
    fun `the phone's copy is drawn until the instance answers, and never after`() {
        val queue = QueueDispatcher()
        val model = model(queue)
        model.showPage(today, today)
        model.drawFrom(yesterday, glanceLog)
        assertNull("another day's", model.page.value?.log)
        model.drawFrom(today, glanceLog.copy(today = yesterday))
        assertEquals(3, model.page.value?.mood)
        assertEquals(false, model.page.value?.confirmed)
        assertEquals("a copy may be of an earlier today", today, model.page.value?.today)
        queue.runFirst()
        assertEquals(2, model.page.value?.mood)
        assertEquals(true, model.page.value?.confirmed)
        model.drawFrom(today, glanceLog)
        assertEquals(2, model.page.value?.mood)
    }

    @Test
    fun `a newer copy takes the place of an older one`() {
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.showPage(today, today)
        model.drawFrom(today, glanceLog.copy(note = "Old"))
        model.drawFrom(today, glanceLog.copy(note = "Newer"))
        assertEquals("Newer", model.page.value?.noteText)
        assertEquals("still not to be changed", false, model.page.value?.confirmed)
        assertEquals(SheetProblem.Unreachable, model.page.value?.loadProblem)
    }

    @Test
    fun `a page asked again saves what is typed first, and holds the note until the read has landed`() {
        val queue = QueueDispatcher()
        val held = model(queue)
        held.showPage(today, today)
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        held.typeNote("Birthday")
        calls.sent.clear()
        held.refreshPage(today, today)
        held.typeNote("Birthday, and more")
        assertEquals("Birthday", held.page.value?.noteText)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "Birthday"))
        while (queue.tasks.isNotEmpty()) queue.runFirst()
        assertEquals(listOf("note $today Birthday", "day $today"), calls.sent)
        assertEquals(true, held.page.value?.confirmed)
    }

    @Test
    fun `a page asked again does not send a note that failed before it has read`() {
        calls.dayAnswer = Answer.Ok(glanceLog)
        model.showPage(today, today)
        calls.noteAnswer = Answer.Refused("no")
        model.typeNote("Birthday")
        model.commitNote()
        calls.noteAnswer = Answer.Ok(Unit)
        calls.dayAnswer = Answer.Ok(glanceLog.copy(note = "From the website"))
        calls.sent.clear()
        model.refreshPage(today, today)
        assertEquals(listOf("day $today"), calls.sent)
        assertEquals("Birthday", model.page.value?.noteText)
        assertEquals(true, model.page.value?.newerNote)
        model.takeNewerNote()
        assertEquals("From the website", model.page.value?.noteText)
    }

    @Test
    fun `a read that failed says so over the phone's copy, whichever came first`() {
        calls.dayAnswer = Answer.Refused("no")
        val queue = QueueDispatcher()
        val model = model(queue)
        model.showPage(today, today)
        model.drawFrom(today, glanceLog)
        queue.runFirst()
        assertEquals(SheetProblem.Said("no"), model.page.value?.loadProblem)
        model.showPage(yesterday, today)
        queue.runFirst()
        model.drawFrom(yesterday, glanceLog)
        assertEquals(SheetProblem.Said("no"), model.page.value?.loadProblem)
    }

    @Test
    fun `the sheet after a page that never got past the phone's copy draws the glance's log`() {
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.showPage(today, today)
        model.drawFrom(today, glanceLog.copy(note = "Old"))
        model.leavePage()
        model.open(today, glanceLog.copy(note = "Newer"))
        assertEquals("Newer", sheet?.noteText)
    }

    @Test
    fun `a note saved on the page is in the sheet, also when nothing could be read since`() {
        model.showPage(today, today)
        model.typeNote("Birthday")
        model.leavePage()
        calls.dayAnswer = Answer.Unreachable(RuntimeException("down"))
        model.showPage(today, today)
        model.leavePage()
        model.open(today, glanceLog)
        assertEquals("Birthday", sheet?.noteText)
    }

    @Test
    fun `the sheet reads a day again that a page was on`() {
        model.showPage(today, today)
        model.leavePage()
        calls.dayAnswer = Answer.Ok(DayLog(listOf("travel"), 2, emptyMap(), "From the website", today))
        model.open(today, glanceLog)
        assertEquals("From the website", sheet?.noteText)
    }

    @Test
    fun `a note that could not be saved on the page is there in the sheet`() {
        calls.noteAnswer = Answer.Refused("too long")
        model.showPage(today, today)
        model.typeNote("Birthday")
        model.leavePage()
        model.open(today, glanceLog)
        assertEquals("Birthday", sheet?.noteText)
        assertEquals(SheetProblem.Said("too long"), sheet?.noteProblem)
    }

    @Test
    fun `a day come back to is confirmed again before it can be changed`() {
        val queue = QueueDispatcher()
        val model = model(queue)
        model.showPage(today, today)
        queue.runFirst()
        for (back in listOf({ }, { model.showPage(yesterday, today) }, { model.leavePage() })) {
            back()
            model.showPage(today, today)
            assertEquals(2, model.page.value?.mood)
            assertEquals(false, model.page.value?.confirmed)
            while (queue.tasks.isNotEmpty()) queue.runFirst()
            assertEquals(true, model.page.value?.confirmed)
        }
        model.typeNote("Birth")
        model.showPage(today, today)
        assertEquals("not under somebody's typing", true, model.page.value?.confirmed)
    }

    @Test
    fun `a write that lands names its day`() {
        val days = mutableListOf<String>()
        val model = LogSheetModel({ calls }, Dispatchers.Unconfined, onWrote = { days += it }, onSignedOut = {})
        model.showPage(yesterday, today)
        model.chooseMood(4)
        assertEquals(listOf(yesterday), days)
    }

    private class FakeCalls : QuickLogCalls {
        val sent = mutableListOf<String>()
        var dayAnswer: Answer<DayLog> = Answer.Ok(DayLog(listOf("travel"), 2, mapOf("travel" to 1), null, "2026-09-27"))
        var tapAnswer: Answer<LoggedEvent>? = null
        var nextEventId = "e1"
        var moodAnswer: Answer<Unit> = Answer.Ok(Unit)
        var noteAnswer: Answer<Unit> = Answer.Ok(Unit)

        var onDay: () -> Unit = {}

        override fun dayLog(localDate: String): Answer<DayLog> {
            sent += "day $localDate"
            onDay()
            return dayAnswer
        }
        override fun tap(kind: String, day: String): Answer<LoggedEvent> {
            sent += "tap $kind $day"
            return tapAnswer ?: Answer.Ok(LoggedEvent(nextEventId, kind, day))
        }
        override fun undo(eventId: String): Answer<Unit> = Answer.Ok(Unit).also { sent += "undo $eventId" }
        override fun setMood(day: String, score: Int?): Answer<Unit> = moodAnswer.also { sent += "mood $day $score" }
        override fun savePresets(kinds: List<String>): Answer<List<String>> =
            Answer.Ok(kinds).also { sent += "presets ${kinds.joinToString(",")}" }
        override fun saveNote(day: String, body: String): Answer<Unit> = noteAnswer.also { sent += "note $day $body" }
    }
}
