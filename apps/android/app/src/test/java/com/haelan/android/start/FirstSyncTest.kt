package com.haelan.android.start

import android.content.SharedPreferences
import com.haelan.android.MemoryPreferences
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRunState
import com.haelan.android.SyncRunState.Mark
import com.haelan.android.SyncTypes
import com.haelan.android.sync.Answer
import com.haelan.android.sync.NoAnswer
import com.haelan.android.sync.SyncController
import com.haelan.android.sync.SyncGroupName
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The first sync: how far it is, how it ended, and that it starts once. */
class FirstSyncTest {

    private val runs = SyncRunState()

    private fun now(stopped: Boolean = false) = firstSyncOf(runs.status(), stopped)

    private fun mark(keys: List<String>, mark: Mark) = keys.forEach { runs.mark(it, mark) }

    private fun FirstSync.of(group: SyncGroupName) = groups.single { it.group == group }

    @Test
    fun `each group counts the kinds that are switched on`() {
        runs.begin(SyncTypes.KEYS.toSet() - "height")
        assertEquals(listOf(7, 9, 6), now().groups.map { it.of })
        assertEquals(setOf(GroupProgress.State.WAITING), now().groups.map { it.state }.toSet())
        assertEquals(0f, now().part, 0f)
    }

    @Test
    fun `a group with everything switched off is left out`() {
        runs.begin(SyncTypes.HEART_KEYS.toSet())
        assertEquals(listOf(SyncGroupName.HEART), now().groups.map { it.group })
    }

    @Test
    fun `progress counts a kind without data as done`() {
        runs.begin(SyncTypes.KEYS.toSet())
        mark(SyncTypes.ACTIVITY_KEYS - "steps", Mark.EMPTY)
        assertEquals(6f / 7, now().of(SyncGroupName.ACTIVITY).part, 0.001f)
        assertEquals(GroupProgress.State.BUSY, now().of(SyncGroupName.ACTIVITY).state)
        runs.mark("steps", Mark.SENT)
        assertEquals(GroupProgress.State.DONE, now().of(SyncGroupName.ACTIVITY).state)
        assertEquals(7f / 23, now().part, 0.001f)
    }

    @Test
    fun `the first kind of a group ends its waiting before it has an answer`() {
        runs.begin(SyncTypes.KEYS.toSet())
        runs.mark("weight", Mark.RUNNING)
        assertEquals(GroupProgress.State.BUSY, now().of(SyncGroupName.BODY).state)
        assertEquals(0f, now().of(SyncGroupName.BODY).part, 0f)
    }

    @Test
    fun `a run in which everything came along is done once it ends`() {
        runs.begin(SyncTypes.KEYS.toSet())
        mark(SyncTypes.KEYS, Mark.SENT)
        runs.mark("nutrition", Mark.SKIPPED)
        assertEquals(FirstSync.State.BUSY, now().state)
        runs.finish()
        assertEquals(FirstSync.State.DONE, now().state)
        assertEquals(1f, now().part, 0f)
    }

    @Test
    fun `a kind that failed keeps the ring from closing`() {
        runs.begin(SyncTypes.KEYS.toSet())
        mark(SyncTypes.KEYS - "steps", Mark.SENT)
        runs.mark("steps", Mark.FAILED, "not allowed")
        runs.finish()
        assertEquals(FirstSync.State.NOT_ALL, now().state)
        assertEquals(22f / 23, now().part, 0.001f)
        assertEquals(GroupProgress.State.NOT_ALL, now().of(SyncGroupName.ACTIVITY).state)
        assertEquals(GroupProgress.State.DONE, now().of(SyncGroupName.HEART).state)
    }

    @Test
    fun `a run that stopped halfway leaves nothing waiting`() {
        runs.begin(SyncTypes.KEYS.toSet())
        mark(SyncTypes.ACTIVITY_KEYS, Mark.SENT)
        runs.finish()
        assertEquals(FirstSync.State.NOT_ALL, now().state)
        assertEquals(GroupProgress.State.NOT_ALL, now().of(SyncGroupName.HEART).state)
    }

    @Test
    fun `a run that could not begin is not busy`() {
        assertEquals(FirstSync.State.BUSY, now().state)
        assertEquals(FirstSync.State.NOT_ALL, now(stopped = true).state)
        assertEquals(0f, now(stopped = true).part, 0f)
    }

    private inner class FakePhone : SyncController.Phone {
        var started = 0

        override suspend fun granted(): Answer<Set<String>> = Answer.Got(emptySet())
        override fun mayRunInBackground() = true
        override fun start(sending: Set<String>): NoAnswer? {
            if (runs.begin(sending)) started++
            return null
        }
        override fun sentence(why: SyncEngine.Skip) = why.name
    }

    private val phone = FakePhone()

    private fun controller(prefs: SharedPreferences = MemoryPreferences()) = SyncController(
        prefs, SyncEngine.Session("https://h.example", "p2", "cookie-2"), phone, runs, null, Dispatchers.Unconfined,
    ) { 1_000_000_000_000L }

    @Test
    fun `closing the screen leaves the run alone`() = runBlocking {
        val controller = controller()
        startFirstSync(controller, started = false) {}
        controller.close()
        assertTrue(runs.status().running)
        runs.mark("steps", Mark.SENT)
        assertEquals(1, controller().state.value.run.marks.size)
    }

    @Test(timeout = 10_000)
    fun `turning the phone starts no second one, also after it has ended`() = runBlocking {
        startFirstSync(controller(), started = false) {}
        startFirstSync(controller(), started = true) {}
        runs.finish()
        startFirstSync(controller(), started = true) {}
        assertEquals(1, phone.started)
    }

    @Test
    fun `an app that Android ended halfway starts it again`() = runBlocking {
        startFirstSync(controller(), started = true) {}
        assertEquals(1, phone.started)
    }

    @Test
    fun `with everything switched off none began, and an older run is not taken for it`() = runBlocking {
        runs.begin(setOf("steps"))
        runs.finish()
        val off = MemoryPreferences().apply { edit().also { edit -> SyncTypes.KEYS.forEach { edit.putBoolean("sync_$it", false) } }.commit() }
        var begun = false
        startFirstSync(controller(off), started = false) { begun = true }
        assertFalse(begun)
        startFirstSync(controller(), started = false) { begun = true }
        assertTrue(begun)
    }

    @Test(timeout = 10_000)
    fun `a run of the person before ends first`() = runBlocking {
        runs.begin(setOf("steps"))
        var begun = false
        val waiting = launch(Dispatchers.Unconfined) { startFirstSync(controller(), started = false) { begun = true } }
        assertFalse(begun)
        assertEquals(0, phone.started)
        runs.finish()
        waiting.join()
        assertTrue(begun)
        assertEquals(SyncTypes.KEYS.toSet(), runs.status().sending)
    }
}
