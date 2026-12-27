package com.haelan.android.ui

import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import com.haelan.android.R
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.glance.CalendarMonth
import com.haelan.android.glance.CalendarUiState
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.ui.CalendarSheet
import com.haelan.android.glance.ui.rememberCardText
import com.haelan.android.pages.PageKey

/**
 * The calendar button beside a tab's title, and the month behind it: the way to another day for
 * somebody who does not swipe. [selected] is the day on screen and [today] the last one to pick.
 * It is not called today, and has no button of its own, unless it is [current].
 * Until the month has answered its days are grey, as they are without a connection the first time.
 */
@Composable
fun PageContext.DayPicker(selected: String, today: String, onPick: (String) -> Unit, current: Boolean = this.current) {
    // The month that is open, or null while the sheet is closed.
    var month by rememberSaveable { mutableStateOf<String?>(null) }
    IconButton(
        { month = selected.take(MONTH) },
        colors = IconButtonDefaults.iconButtonColors(
            containerColor = colorResource(R.color.surface_card), contentColor = colorResource(R.color.text_primary),
        ),
    ) { Icon(painterResource(R.drawable.ic_calendar), stringResource(R.string.glance_day_nav_calendar)) }

    val open = month ?: return
    var answer by remember { mutableStateOf<CalendarMonth?>(null) }
    // Only read here and drawn below: a sheet inside would slide in again for every month.
    Figures(PageKey("glance/calendar?month=$open"), GlanceParser::parseCalendar, tooOld = {}) { state ->
        LaunchedEffect(state.value) { state.value?.let { answer = it } }
    }
    CalendarSheet(
        // The first day there is anything of holds for every month, so the last answer still says it.
        CalendarUiState(open, selected, today, loaded = answer?.takeIf { it.month == open }, firstDay = answer?.firstDay),
        rememberCardText(zone),
        onShowMonth = { month = it },
        onPick = onPick,
        onToday = if (current) ({ onPick(today) }) else null,
        onDismiss = { month = null },
    )
}

/** The length of "2026-09". */
private const val MONTH = 7
