package com.haelan.android.dashboard

import com.haelan.android.dashboard.DashboardTile.ACTIVE
import com.haelan.android.dashboard.DashboardTile.ACTIVITY
import com.haelan.android.dashboard.DashboardTile.BODY_AGE
import com.haelan.android.dashboard.DashboardTile.HEART_RATE
import com.haelan.android.dashboard.DashboardTile.SLEEP
import com.haelan.android.dashboard.DashboardTile.STEPS
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.day
import com.haelan.android.glance.figure
import com.haelan.android.glance.glance
import com.haelan.android.glance.recovery
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DayTilesTest {

    private val bodyAge = BodyAge(39.7, -2.7)
    private val none = figure("steps", null)

    private val today: Glance =
        GlanceParser.parse(checkNotNull(javaClass.getResourceAsStream("/glance/today.json")).bufferedReader().readText())

    @Test
    fun `recovery without a score gives the night the top`() {
        assertEquals(TopCard.RECOVERY, topCard(glance()))
        val unscored = recovery(index = figure("recovery_index", null), band = null)
        assertEquals(TopCard.NIGHT, topCard(glance(recovery = unscored)))
        assertEquals(TopCard.STEPS, topCard(glance(recovery = unscored, sleep = null)))
        assertNull(topCard(glance(recovery = unscored, sleep = null, day = day(steps = none))))
    }

    @Test
    fun `what is at the top is not a tile as well`() {
        val unscored = recovery(index = figure("recovery_index", null), band = null)
        assertEquals(listOf(SLEEP, STEPS), tileRows(glance(), null, isToday = true).first())
        assertEquals(listOf(STEPS), tileRows(glance(recovery = unscored), null, isToday = true).first())
        assertEquals(listOf(ACTIVE), tileRows(glance(recovery = unscored, sleep = null), null, isToday = true).first())
    }

    @Test
    fun `a full day has every tile, two to a row`() {
        assertEquals(
            listOf(listOf(SLEEP, STEPS), listOf(HEART_RATE, ACTIVE), listOf(BODY_AGE, ACTIVITY)),
            tileRows(today, bodyAge, isToday = true),
        )
    }

    @Test
    fun `no activity gives body age the full width`() {
        assertEquals(listOf(BODY_AGE), lastRow(glance(), bodyAge, isToday = true))
        assertEquals(emptyList<DashboardTile>(), lastRow(glance(), null, isToday = true))
    }

    @Test
    fun `a past day has no body age`() {
        assertEquals(listOf(ACTIVITY), lastRow(today, bodyAge, isToday = false))
    }

    @Test
    fun `the latest activity comes first, and one left out does not count`() {
        val one = today.day.workouts.first().copy(excluded = false)
        val workouts = listOf(
            one.copy(id = "early", startMs = 1),
            one.copy(id = "late", startMs = 3),
            one.copy(id = "left out", startMs = 4, excluded = true),
        )
        assertEquals(listOf("late", "early"), activities(glance(day = day().copy(workouts = workouts))).map { it.id })
    }
}
