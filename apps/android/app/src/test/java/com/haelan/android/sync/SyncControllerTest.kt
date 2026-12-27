package com.haelan.android.sync

import com.haelan.android.MemoryPreferences
import com.haelan.android.R
import com.haelan.android.RouteLedger
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRunState
import com.haelan.android.SyncStatus
import com.haelan.android.SyncTypes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The sync behind the screen: what a row says, what starts a run, and what a run's end starts. */
class SyncControllerTest {

    private val now = 1_000_000_000_000L
    private val prefs = MemoryPreferences()
    private val runs = SyncRunState()
    private val session = SyncEngine.Session("https://h.example", "p1", "cookie-1")

    private inner class FakePhone : SyncController.Phone {
        val started = mutableListOf<Set<String>>()
        var held: Set<String> = PermissionState.ASKED
        var noAnswer: NoAnswer? = null

        override suspend fun granted(): Answer<Set<String>> = noAnswer?.let { Answer.None(it) } ?: Answer.Got(held)
        override fun mayRunInBackground() = true
        override fun start(sending: Set<String>): NoAnswer? {
            if (noAnswer == null && runs.begin(sending)) started += sending
            return noAnswer
        }
        override fun sentence(why: SyncEngine.Skip) = why.name
    }

    private class FakeScreen : SyncScreen {
        override var inFront = true
        val said = mutableListOf<Int>()
        val failures = mutableListOf<Throwable>()
        var over = 0
        var endedOk = 0

        override fun say(text: Int, long: Boolean) {
            said += text
        }
        override fun failed(error: Throwable) {
            failures += error
        }
        override fun sessionOver() {
            over++
        }
        override fun runEndedOk() {
            endedOk++
        }
        override fun askForRoute(id: String) = Unit
    }

    private val phone = FakePhone()
    private val screen = FakeScreen()

    private fun controller(screen: SyncScreen? = this.screen) =
        SyncController(prefs, session, phone, runs, screen, Dispatchers.Unconfined) { now }

    @Test
    fun `23 rows in groups of 7, 10 and 6`() {
        val rows = controller().state.value.rows
        assertEquals(23, rows.size)
        assertEquals(
            mapOf(SyncGroupName.ACTIVITY to 7, SyncGroupName.BODY to 10, SyncGroupName.HEART to 6),
            rows.groupingBy { it.group }.eachCount(),
        )
        assertEquals(SyncTypes.KEYS, rows.map { it.key })
    }

    @Test
    fun `turning a kind off keeps its cursor`() {
        SyncStatus.finished(prefs, "steps", now, empty = false)
        prefs.edit().putString("changes_token", "t1").apply()
        val before = prefs.values.toMap()
        val controller = controller()

        controller.setOn("steps", false)

        assertEquals(before + ("sync_steps" to false), prefs.values)
        val row = controller.state.value.rows.first { it.key == "steps" }
        assertFalse(row.on)
        assertEquals(now, row.lastMs)
    }

    @Test
    fun `a kind that is off does not travel`() = runBlocking {
        val controller = controller()
        controller.setOn("sleep", false)
        controller.syncNow()
        assertEquals(listOf(SyncTypes.KEYS.toSet() - "sleep"), phone.started)
    }

    @Test
    fun `with everything off a tap says so and starts nothing`() = runBlocking {
        val controller = controller()
        SyncTypes.KEYS.forEach { controller.setOn(it, false) }
        controller.syncNow()
        assertEquals(listOf(R.string.sync_none), screen.said)
        assertTrue(phone.started.isEmpty())
    }

    @Test
    fun `pressing Sync now twice starts one run`() = runBlocking {
        val controller = controller()
        controller.syncNow()
        controller.syncNow()
        assertEquals(1, phone.started.size)
        assertTrue(screen.said.isEmpty())
    }

    @Test
    fun `without an answer of Health Connect a tap says why`() = runBlocking {
        phone.noAnswer = NoAnswer.MISSING
        controller().syncNow()
        phone.noAnswer = NoAnswer.SILENT
        controller().syncNow()
        assertEquals(listOf(R.string.perm_unavailable, R.string.perm_no_answer), screen.said)
        assertTrue(phone.started.isEmpty())
    }

    @Test
    fun `a tap that works takes back that Health Connect does not respond`() = runBlocking {
        val controller = controller()
        phone.noAnswer = NoAnswer.SILENT
        controller.syncNow()
        assertEquals(NoAnswer.SILENT, controller.state.value.noAnswer)

        val steps = SyncEngine.readPermissionOf("steps")
        phone.noAnswer = null
        phone.held = PermissionState.ASKED - steps
        controller.syncNow()
        assertEquals(1, phone.started.size)
        assertNull(controller.state.value.noAnswer)
        assertEquals("what it allows is known too", setOf(steps), controller.state.value.missingPermissions)
    }

    @Test
    fun `a screen that comes back starts a run once the last one is a quarter of an hour old`() = runBlocking {
        SyncStatus.finished(prefs, "steps", now - SyncController.ON_OPEN_GAP_MS + 1, empty = false)
        controller().syncIfStale()
        assertTrue(phone.started.isEmpty())

        SyncStatus.finished(prefs, "steps", now - SyncController.ON_OPEN_GAP_MS, empty = false)
        controller().syncIfStale()
        assertEquals(1, phone.started.size)
    }

    @Test
    fun `a row says why its kind does not go`() {
        SyncStatus.skipped(prefs, "nutrition", SyncEngine.Skip.NO_PERMISSION, now)
        val controller = controller()
        runs.begin(setOf("steps"))
        runs.mark("steps", SyncRunState.Mark.FAILED, "the server is full")

        val problems = controller.state.value.rows.associate { it.key to it.problem }
        assertEquals("NO_PERMISSION", problems["nutrition"])
        assertEquals("the server is full", problems["steps"])
        assertNull(problems["sleep"])
    }

    @Test
    fun `what the background has made good since is no failure any more`() {
        val controller = controller()
        runs.begin(setOf("steps", "sleep"))
        runs.mark("steps", SyncRunState.Mark.FAILED, "the server is full")
        runs.mark("sleep", SyncRunState.Mark.FAILED, "the server is full")
        runs.failed(IllegalStateException("no"))
        runs.finish(nowMs = now)
        controller.resumed()
        assertEquals(setOf("steps", "sleep"), controller.state.value.run.reasons.keys)
        assertTrue(controller.state.value.run.stopped != null)

        SyncStatus.finished(prefs, "steps", now + 1, empty = false)
        controller.resumed()
        assertTrue("one kind does not make good the rest", controller.state.value.run.stopped != null)
        assertEquals(setOf("sleep"), controller.state.value.run.reasons.keys)
        assertNull(controller.state.value.rows.first { it.key == "steps" }.problem)
        assertTrue(controller.state.value.run.hasFailed("sleep"))

        for (key in SyncTypes.KEYS - "vo2") SyncStatus.finished(prefs, key, now + 2, empty = true)
        SyncStatus.skipped(prefs, "vo2", SyncEngine.Skip.NO_PERMISSION, now + 2)
        controller.resumed()
        assertNull(controller.state.value.run.stopped)
        assertTrue(controller.state.value.run.reasons.isEmpty())
    }

    @Test
    fun `a run that ends well while the screen is in front is passed on once`() {
        controller()
        runs.begin(setOf("exercise"))
        runs.mark("exercise", SyncRunState.Mark.SENT)
        runs.finish()
        assertEquals(1, screen.endedOk)
    }

    @Test
    fun `a run that threw, met a 401, or ended behind another screen is not`() {
        controller()
        runs.begin(setOf("exercise"))
        runs.failed(IllegalStateException("no"))
        runs.finish()
        assertEquals(1, screen.failures.size)

        screen.inFront = false
        runs.begin(setOf("exercise"))
        runs.finish()
        screen.inFront = true

        runs.begin(setOf("exercise"))
        runs.expired()
        runs.finish()
        assertEquals(0, screen.endedOk)
    }

    @Test
    fun `a 401 met behind another screen waits for the return`() {
        screen.inFront = false
        val controller = controller()
        runs.begin(setOf("steps"))
        runs.expired()
        assertEquals(0, screen.over)
        assertTrue(controller.sessionEnded)

        screen.inFront = true
        runs.expired()
        assertEquals(1, screen.over)
    }

    @Test
    fun `a grant during a run starts the next one when it ends`() {
        SyncStatus.skipped(prefs, "nutrition", SyncEngine.Skip.NO_PERMISSION, now)
        val controller = controller()
        runs.begin(setOf("exercise"))
        assertTrue(controller.permissionsAnswered(PermissionState.ASKED).isEmpty())
        assertTrue(phone.started.isEmpty())

        runs.finish()

        assertEquals(1, phone.started.size)
        assertEquals("the routes wait for the second run", 0, screen.endedOk)
    }

    @Test
    fun `a permission that is missing is known once it is read`() = runBlocking {
        val controller = controller()
        assertTrue(controller.state.value.missingPermissions.isEmpty())
        val steps = SyncEngine.readPermissionOf("steps")
        phone.held = PermissionState.ASKED - steps
        assertEquals(setOf(steps), controller.checkPermissions())
        assertEquals(setOf(steps), controller.state.value.missingPermissions)
        assertNull(controller.state.value.noAnswer)
        for (why in NoAnswer.entries) {
            phone.noAnswer = why
            assertNull(controller.checkPermissions())
            assertEquals(why, controller.state.value.noAnswer)
        }
    }

    @Test
    fun `the routes that wait are counted again when a run ends`() {
        val controller = controller()
        runs.begin(setOf("exercise"))
        RouteLedger.record(prefs, RouteLedger.ownerOf(session), mapOf("w1" to RouteLedger.Seen.WITHHELD))
        runs.finish()
        assertEquals(1, controller.state.value.routesWaiting)
    }

    @Test
    fun `one that only watches sees the run and starts nothing`() {
        val watcher = controller(screen = null)
        val front = controller()
        runs.begin(setOf("exercise"))
        runs.mark("exercise", SyncRunState.Mark.SENT)
        assertTrue(watcher.state.value.run.running)

        front.close()
        runs.finish()

        assertFalse(watcher.state.value.run.running)
        assertEquals(0, screen.endedOk)
        assertTrue(phone.started.isEmpty())
    }
}
