package com.haelan.android.dashboard

import com.haelan.android.glance.Glance
import com.haelan.android.glance.WorkoutSession

/** What the large card at the top is about. */
enum class TopCard { RECOVERY, NIGHT, STEPS }

enum class DashboardTile { SLEEP, STEPS, HEART_RATE, ACTIVE, BODY_AGE, ACTIVITY }

/** Recovery, or without a score the night, or without a night the steps; null when there is none of them. */
fun topCard(glance: Glance): TopCard? = when {
    glance.recovery.index.value != null -> TopCard.RECOVERY
    glance.sleep?.asleep?.value != null -> TopCard.NIGHT
    glance.day.steps.value != null -> TopCard.STEPS
    else -> null
}

/** The tiles under the top card, two to a row. One without a figure is left out, and the other takes the row. */
fun tileRows(glance: Glance, bodyAge: BodyAge?, isToday: Boolean): List<List<DashboardTile>> {
    val top = topCard(glance)
    return listOf(
        listOfNotNull(
            DashboardTile.SLEEP.takeIf { top != TopCard.NIGHT && glance.sleep?.asleep?.value != null },
            DashboardTile.STEPS.takeIf { top != TopCard.STEPS && glance.day.steps.value != null },
        ),
        listOfNotNull(
            DashboardTile.HEART_RATE.takeIf { heartRates(glance).isNotEmpty() },
            DashboardTile.ACTIVE.takeIf { glance.day.activeMinutes.value != null },
        ),
        lastRow(glance, bodyAge, isToday),
    ).filter { it.isNotEmpty() }
}

/** The server knows a body age for today only. */
fun lastRow(glance: Glance, bodyAge: BodyAge?, isToday: Boolean): List<DashboardTile> = listOfNotNull(
    DashboardTile.BODY_AGE.takeIf { isToday && bodyAge != null },
    DashboardTile.ACTIVITY.takeIf { activities(glance).isNotEmpty() },
)

/** The day's activities that count, the latest first. */
fun activities(glance: Glance): List<WorkoutSession> = glance.day.workouts.filter { !it.excluded }.sortedByDescending { it.startMs }

internal fun heartRates(glance: Glance) = glance.day.heartRate.points.filter { !it.excluded && it.mean != null }
