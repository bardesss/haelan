package com.haelan.android.glance.ui

import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.DayLog
import com.haelan.android.glance.LogSheetModel
import com.haelan.android.glance.LoggedEvent
import com.haelan.android.glance.QuickLogCalls
import com.haelan.android.glance.QuickLogClient.Answer
import kotlinx.coroutines.Dispatchers
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.time.ZoneId

/** The log sheet on a day it was on before, whose note may have been changed elsewhere since. */
@RunWith(AndroidJUnit4::class)
class LogSheetTest : DrawnScreen() {

    private val calls = object : QuickLogCalls {
        @Volatile
        var day: Answer<DayLog> = Answer.Unreachable(IOException("no route"))

        override fun dayLog(localDate: String) = day
        override fun tap(kind: String, day: String): Answer<LoggedEvent> = Answer.Ok(LoggedEvent("e1", kind, day))
        override fun undo(eventId: String): Answer<Unit> = Answer.Ok(Unit)
        override fun setMood(day: String, score: Int?): Answer<Unit> = Answer.Ok(Unit)
        override fun savePresets(kinds: List<String>): Answer<List<String>> = Answer.Ok(kinds)
        override fun saveNote(day: String, body: String): Answer<Unit> = Answer.Unreachable(IOException("no route"))
    }

    private val model = LogSheetModel({ calls }, Dispatchers.IO, onWrote = {}, onSignedOut = {})

    @After
    fun closeModel() = model.close()

    private fun log(note: String) = DayLog(listOf("caffeine"), 3, emptyMap(), note, TODAY)

    private fun note(text: String) = nodes().firstOrNull { it.text?.toString() == text }

    @Test
    fun theNoteWaitsForTheDayToBeReadAgain() {
        model.open(TODAY, log("Old"))
        model.dismiss()
        model.open(TODAY, log("Old"))
        show("en") {
            val state by model.state.collectAsStateWithLifecycle()
            state?.let { LogSheet(it, rememberCardText(ZoneId.of("Europe/Amsterdam")), model) }
        }
        await("the reason") { find("This instance did not answer.") }
        assertFalse("the old note cannot be edited", await("the old note") { note("Old") }.isEnabled)
        picture("log-sheet-not-read")

        calls.day = Answer.Ok(log("From the website"))
        val retry = await("the retry") { nodes().firstOrNull { it.isClickable && "Try again" in it.texts() } }
        assertTrue(retry.performAction(AccessibilityAction.ACTION_CLICK.id))
        val field = await("the newer note") { note("From the website")?.takeIf { it.isEnabled && it.isEditable } }
        val typed = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "And more") }
        assertTrue(field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, typed))
        await("what was typed") { note("And more") }
        assertEquals("And more", model.state.value?.noteText)
    }

    @Test
    fun aNewerNoteIsToldOfBesideTheReason() {
        model.open(TODAY, log("Old"))
        show("en") {
            val state by model.state.collectAsStateWithLifecycle()
            state?.let { LogSheet(it, rememberCardText(ZoneId.of("Europe/Amsterdam")), model) }
        }
        model.typeNote("Mine")
        model.commitNote()
        await("the reason") { find("This instance did not answer.") }
        val newer = "This day has a newer note, and your text would replace it."
        assertNull(find(newer))
        calls.day = Answer.Ok(log("From the website"))
        model.resumed()
        await("the newer note") { find(newer) }
        assertNotNull("the reason stays", find("This instance did not answer."))
        assertNotNull("what was typed stays", note("Mine"))
        picture("log-sheet-newer-note")

        val take = await("the way to take it") { nodes().firstOrNull { it.isClickable && "Use the newer note" in it.texts() } }
        assertTrue(take.performAction(AccessibilityAction.ACTION_CLICK.id))
        await("the note from the website") { note("From the website") }
        assertNull(find(newer))
        assertNull(find("This instance did not answer."))
    }

    private companion object {
        const val TODAY = "2026-09-27"
    }
}
