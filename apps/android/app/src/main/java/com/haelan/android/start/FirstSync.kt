package com.haelan.android.start

import com.haelan.android.SyncRunState
import com.haelan.android.SyncRunState.Mark
import com.haelan.android.sync.SyncController
import com.haelan.android.sync.SyncGroupName
import kotlinx.coroutines.flow.first

/** How far one group of data is: [done] of its [of] kinds have an answer, of which [failed] a bad one. */
data class GroupProgress(val group: SyncGroupName, val done: Int, val of: Int, val failed: Int, val state: State) {
    enum class State { WAITING, BUSY, DONE, NOT_ALL }

    /** What the bar shows: a kind that failed did not come along. */
    val part: Float get() = (done - failed).toFloat() / of
}

/** The first sync as its screen draws it. Without groups yet, it has not begun. */
data class FirstSync(val groups: List<GroupProgress>, val state: State) {
    enum class State { BUSY, DONE, NOT_ALL }

    /** 0 to 1 over every kind that is switched on. */
    val part: Float
        get() = if (state == State.DONE) 1f else groups.sumOf { it.done - it.failed }.toFloat() / groups.sumOf { it.of }.coerceAtLeast(1)
}

/**
 * [run] in the three groups. A kind counts as done once it has its answer, also when the phone had
 * nothing of it. [stopped] says that the run could not go on, or could not begin.
 */
fun firstSyncOf(run: SyncRunState.Status, stopped: Boolean): FirstSync {
    val over = stopped || (!run.running && run.sending.isNotEmpty())
    val groups = SyncGroupName.entries.mapNotNull { group ->
        val marks = group.keys.filter { it in run.sending }.map { run.marks[it] ?: Mark.IDLE }
        if (marks.isEmpty()) return@mapNotNull null
        val done = marks.count { it.answered }
        val failed = marks.count { it == Mark.FAILED }
        val state = when {
            done == marks.size -> if (failed == 0) GroupProgress.State.DONE else GroupProgress.State.NOT_ALL
            over -> GroupProgress.State.NOT_ALL
            done == 0 && Mark.RUNNING !in marks -> GroupProgress.State.WAITING
            else -> GroupProgress.State.BUSY
        }
        GroupProgress(group, done, marks.size, failed, state)
    }
    val state = when {
        !over -> FirstSync.State.BUSY
        !stopped && groups.all { it.state == GroupProgress.State.DONE } -> FirstSync.State.DONE
        else -> FirstSync.State.NOT_ALL
    }
    return FirstSync(groups, state)
}

/**
 * Starts the first sync, once. [started] says that this screen did so before: after a rotation its
 * run is still there, and after Android ended the app it is not, and starts over. A run that was
 * already going may be of whoever was signed in before, so it ends first.
 */
suspend fun startFirstSync(controller: SyncController, started: Boolean, onStarted: () -> Unit) {
    val run = controller.state.value.run
    if (started && run.sending.isNotEmpty()) return
    controller.state.first { !it.run.running }
    val before = controller.state.value.run
    controller.syncNow()
    // Without Health Connect, or with every kind switched off, none began, and what stands there is an older one.
    if (controller.state.value.run !== before) onStarted()
}
