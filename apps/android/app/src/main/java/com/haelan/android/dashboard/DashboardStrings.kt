package com.haelan.android.dashboard

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.haelan.android.R
import com.haelan.android.glance.ui.GLANCE_STRING_IDS
import com.haelan.android.ui.CHART_STRING_IDS
import com.haelan.android.ui.rememberPartText
import com.haelan.android.ui.rememberStrings
import java.time.ZoneId

/** Every key [DashboardWords] asks for, and its resource: the page's own, and those of the figures and sentences it reuses. */
internal val DASHBOARD_STRING_IDS: Map<String, Int> = GLANCE_STRING_IDS + CHART_STRING_IDS + mapOf(
    "dashboard_range_today" to R.string.dashboard_range_today,
    "dashboard_this_week" to R.string.dashboard_this_week,
    "dashboard_that_week" to R.string.dashboard_that_week,
    "dashboard_younger" to R.string.dashboard_younger,
    "dashboard_older" to R.string.dashboard_older,
    "dashboard_same_age" to R.string.dashboard_same_age,
    "dashboard_more" to R.string.dashboard_more,
    "frame_tab_sleep" to R.string.frame_tab_sleep,
    "glance_day_nav_today" to R.string.glance_day_nav_today,
    "more_body_age" to R.string.more_body_age,
    "type_heart_rate" to R.string.type_heart_rate,
)

@Composable
internal fun rememberDashboardWords(zone: ZoneId): DashboardWords {
    val strings = rememberStrings(DASHBOARD_STRING_IDS)
    val locale = rememberPartText().locale
    return remember(strings, locale, zone) { DashboardWords(strings, locale, zone) }
}
