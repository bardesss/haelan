package com.haelan.android.dashboard

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalResources
import com.haelan.android.R
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.GLANCE_STRING_IDS
import com.haelan.android.glance.ui.glanceLocale
import com.haelan.android.ui.CHART_STRING_IDS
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
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    return remember(resources, LocalConfiguration.current, zone) {
        val strings = object : Strings {
            override fun has(key: String) = key in DASHBOARD_STRING_IDS
            override fun get(key: String, args: Map<String, String>) =
                Strings.fill(resources.getString(checkNotNull(DASHBOARD_STRING_IDS[key]) { "no string resource for $key" }), args)
        }
        DashboardWords(strings, glanceLocale(resources.getString(R.string.glance_locale)), zone)
    }
}
