package com.haelan.android.dashboard

import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceNav
import com.haelan.android.glance.PersonZone
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.ui.DayPicker
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.WindowPager
import kotlinx.coroutines.launch
import java.time.LocalDate

/**
 * The dashboard: one day at a glance, today first. Another day comes by swiping, by the strip of
 * days or by the calendar. Pressing the tab again starts the page over, and so goes back to today.
 */
@Composable
internal fun PageContext.DashboardPage() {
    val words = rememberDashboardWords(zone)
    // Until the server has ever said which day it is, the phone's own, in the person's zone.
    val now = today ?: LocalDate.now(zone).toString()
    // Null for today, so a page left open over midnight goes on to the new day.
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val shown = chosen?.takeIf { it < now } ?: now
    // A stored dashboard may be of a day that is over by now, until the server has answered.
    val current = glance.fetchedAtMs.let { it == null || PersonZone.sameDay(it, System.currentTimeMillis(), zone) }
    fun show(day: String) {
        chosen = day.takeIf { it < now }
    }

    // The days on either side of each day seen, as the server names them.
    val sides = remember { mutableStateMapOf<String, GlanceNav>() }
    // A swipe that came to rest on a day without anything goes on to this one.
    var goOnTo by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(goOnTo) {
        goOnTo?.let(::show)
        goOnTo = null
    }

    var bodyAge by remember { mutableStateOf<BodyAge?>(null) }
    // Without an answer there is no tile, and that is all: the rest of the page is not about it.
    Figures(BODY_AGE, ::bodyAgeOf, tooOld = {}) { state -> LaunchedEffect(state.value) { bodyAge = state.value } }

    PageFrame(
        words.title(shown, now.takeIf { current }),
        tab = true,
        onBack = null,
        onLog = if (logAllowed) ({ log(shown.takeIf { it != now || !current }) }) else null,
        modifier = Modifier.statusBarsPadding(),
        actions = { DayPicker(shown, now, ::show) },
        above = { DayStrip(shown, now, locale, ::show) },
    ) {
        WindowPager(
            shown, now, Span.DAY,
            onAnchor = { to ->
                val end = swipedTo(shown, to, sides[shown], now)
                show(to)
                if (end != to) goOnTo = end
            },
        ) { day ->
            key(day) {
                if (day == now) {
                    Day(PageKey.GLANCE, glance, words, bodyAge, sides, current)
                } else {
                    // On its way past an empty day, that day has no say in where the swipe ends.
                    PastDay(day, words, sides, inFront = day == shown && goOnTo == null) { problem -> insteadOf(problem, now)?.let(::show) }
                }
            }
        }
    }
}

/** A day before today. What keeps it from being shown is for the page, once it is [inFront]: that goes to another day. */
@Composable
private fun PageContext.PastDay(
    day: String,
    words: DashboardWords,
    sides: MutableMap<String, GlanceNav>,
    inFront: Boolean,
    onProblem: (PageState.Problem) -> Unit,
) {
    val key = pastDay(day)
    @Composable
    fun problem(problem: PageState.Problem) = LaunchedEffect(problem, inFront) { if (inFront) onProblem(problem) }
    Figures(key, remember(day) { glanceOf(day) }, tooOld = { problem(PageState.Problem.ServerTooOld) }) { state ->
        if (state.value == null) state.problem?.let { problem(it) }
        Day(key, state, words, bodyAge = null, sides)
    }
}

/** One day of the pager: its figures, or why there are none. */
@Composable
private fun PageContext.Day(
    key: PageKey,
    state: PageState<Glance>,
    words: DashboardWords,
    bodyAge: BodyAge?,
    sides: MutableMap<String, GlanceNav>,
    /** False for a stored day that was today when it was fetched, and is over. */
    current: Boolean = true,
) {
    val scope = rememberCoroutineScope()
    val shown = state.value
    if (shown != null) LaunchedEffect(shown) { sides[shown.today] = shown.nav }
    PageBody(
        state,
        onRefresh = {
            scope.launch { loader.refresh(key) }
            if (key == PageKey.GLANCE) scope.launch { loader.refresh(BODY_AGE) }
        },
        zone,
    ) { if (shown != null) DayFigures(shown, bodyAge, isToday = key == PageKey.GLANCE, current, words, zone, nav) }
}
