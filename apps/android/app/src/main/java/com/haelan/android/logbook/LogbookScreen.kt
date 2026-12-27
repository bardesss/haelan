package com.haelan.android.logbook

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.Figures
import com.haelan.android.app.OrWebsite
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.picked
import com.haelan.android.app.refresh
import com.haelan.android.app.stillToday
import com.haelan.android.app.webPathOf
import com.haelan.android.dashboard.DayStrip
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.LogPage
import com.haelan.android.glance.LogSheetState
import com.haelan.android.glance.SheetProblem
import com.haelan.android.glance.ui.Face
import com.haelan.android.glance.ui.NewerNote
import com.haelan.android.glance.ui.NoteField
import com.haelan.android.glance.ui.ProblemLine
import com.haelan.android.glance.ui.UndoLine
import com.haelan.android.pages.PageState
import com.haelan.android.pages.withoutOldNothing
import com.haelan.android.ui.AllFigures
import com.haelan.android.ui.DayPicker
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.WindowPager

/**
 * The Logbook: how a day felt, what happened on it and a note, for today or any day before, over
 * the last four weeks in one picture. It is the log sheet on a page: every change goes through the
 * same [LogPage]. It has no + of its own, and is there for somebody without quick logging too.
 */
@Composable
fun LogbookScreen(context: PageContext) = context.OrWebsite { leave ->
    val log = checkNotNull(context.logbook) { "the Logbook needs the log" }
    DisposableEffect(log) { onDispose { log.leavePage() } }
    // Null for today, whichever day that has become since.
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }

    context.Figures(LOGBOOK, LogbookOverview::parse, leave) { weeks ->
        // Past midnight the app hears of the new day first, and these weeks still end on the old one.
        LaunchedEffect(context.today) {
            val answered = weeks.value?.today
            if (answered != null && answered < context.today.orEmpty()) context.loader.refresh(LOGBOOK)
        }
        // Either can be a stored copy of an earlier day.
        val today = listOfNotNull(context.today, weeks.value?.today).maxOrNull()
        if (today != null) Logbook(context, log, weeks, today, chosen, { chosen = it }, leave)
        else PageFrame(stringResource(R.string.more_logbook), tab = false, context.back, onLog = null, Modifier.statusBarsPadding()) {
            PageBody(weeks, context.refresh(LOGBOOK), context.zone) {}
        }
    }
}

@Composable
private fun Logbook(
    context: PageContext,
    log: LogPage,
    weeks: PageState<LogbookOverview>,
    today: String,
    chosen: String?,
    choose: (String?) -> Unit,
    tooOld: @Composable () -> Unit,
) {
    val words = rememberLogbookWords()
    val day = chosen?.takeIf { it < today } ?: today
    // What the words may call today: nothing while the newest copy is of a day that is over by now.
    val current = if (weeks.value?.today == today) stillToday(weeks.fetchedAtMs, System.currentTimeMillis(), context.zone) else context.current
    // A value and not a function: Compose takes two references to a function for the same one, whatever day they know.
    val show: (String) -> Unit = { to -> choose(to.takeIf { it < today }) }
    val pick: (String) -> Unit = { to -> choose(picked(to, today, current)) }

    // Read again whenever the app comes back, and saved whenever it goes.
    LifecycleResumeEffect(log, day, today) {
        log.showPage(day, today)
        onPauseOrDispose { log.commitNote() }
    }
    val shown by log.page.collectAsStateWithLifecycle()

    val title = stringResource(R.string.more_logbook)
    PageFrame(
        title,
        tab = false,
        onBack = context.back,
        onLog = null,
        Modifier.statusBarsPadding().imePadding(),
        actions = { context.DayPicker(day, today, pick, current) },
        above = { DayStrip(day, today, context.locale, pick) },
    ) {
        WindowPager(day, today, Span.DAY, show) { at ->
            context.Figures(dayLogKey(at), GlanceParser::parseDayLog, tooOld, older = false) { stored ->
                // The day in front can be changed; one that is still being swiped in is only looked at.
                val live = shown?.takeIf { it.day == at }
                LaunchedEffect(stored.value, live?.day) { stored.value?.let { log.drawFrom(at, it) } }
                val sheet = live?.takeIf { it.log != null } ?: stored.value?.let { LogSheetState.open(at, today, it).copy(today = today, generation = COPY) }
                val reachable = stored.reachable && weeks.reachable
                val state = PageState(sheet, stored.fetchedAtMs, reachable, stored.loading || weeks.loading, stored.problem)
                val refresh = context.refresh(dayLogKey(at), LOGBOOK)
                val again: () -> Unit = {
                    refresh()
                    // As on a return to the app: what is typed is saved, and the note waits for the read.
                    log.refreshPage(day, today)
                }
                PageBody(state, again, context.zone) {
                    if (sheet != null) {
                        val cannot = when (val problem = live?.loadProblem) {
                            is SheetProblem.Said -> problem.message
                            SheetProblem.Unreachable -> words.offline
                            // The weeks failing alone is no reason: the day itself can be written.
                            null -> words.offline.takeUnless { stored.reachable }
                        }
                        // Until the server has confirmed the day, its note could be an old one.
                        DayLogged(sheet, sheet.isToday && current, words, log, ready = cannot == null && live?.log != null && live.confirmed, cannot)
                    }
                    val over = !current || weeks.value?.today != today
                    weeks.withoutOldNothing(over) { it.loggedNow == 0 && it.rows().isEmpty() }.value?.let { LastWeeks(it, words) }
                    AllFigures({ context.nav(AppRoute.Web(webPathOf(AppRoute.Logbook), title)) })
                }
            }
        }
    }
}

/** No generation of the model's: the note's field starts over once the model has the day. */
private const val COPY = -1

/** The controls of one day. They answer only when [ready]; [cannot] says why they never will for now. */
@Composable
private fun DayLogged(sheet: LogSheetState, isToday: Boolean, words: LogbookWords, log: LogPage, ready: Boolean, cannot: String?) {
    val look = if (cannot == null) Modifier else Modifier.alpha(OFF)
    PartCard {
        Label(words.moodQuestion(isToday))
        Moods(sheet.mood, words, ready, look, log::chooseMood)
        sheet.moodProblem?.let { ProblemLine(words.log.problem(it)) }
        if (cannot != null) Text(cannot, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
    }

    // Open for a day with a note, and once asked for.
    var noting by rememberSaveable(sheet.day) { mutableStateOf(false) }
    // Only as it is asked for, so coming back to the day does not bring up the keyboard.
    var asked by remember { mutableStateOf(false) }
    val hasNote = noting || sheet.noteText.isNotEmpty() || sheet.noteSaved.isNotEmpty()
    PartCard {
        Label(stringResource(R.string.log_panel_chips_label))
        val gap = Arrangement.spacedBy(dimensionResource(R.dimen.space_2))
        FlowRow(look.padding(top = dimensionResource(R.dimen.space_3)), gap, gap) {
            for (kind in sheet.log?.presets.orEmpty()) {
                val count = sheet.count(kind)
                Pill(words.chip(kind, count), words.log.chipName(kind, count, isToday), count > 0, ready) { log.tap(kind) }
            }
            if (!hasNote) Pill(words.addNote, stringResource(R.string.log_panel_note_label), on = false, ready) {
                noting = true
                asked = true
            }
        }
        UndoLine(sheet, words.log, log)
        sheet.chipsProblem?.let { ProblemLine(words.log.problem(it)) }
        if (hasNote) DayNote(sheet, words, log, ready, cannot == null, look, asked) { asked = false }
    }
}

/** The day's note, in the card of what happened. The keyboard comes with it when it was [asked] for. */
@Composable
private fun DayNote(
    sheet: LogSheetState,
    words: LogbookWords,
    log: LogPage,
    ready: Boolean,
    enabled: Boolean,
    look: Modifier,
    asked: Boolean,
    onFocus: () -> Unit,
) {
    Column(Modifier.padding(top = dimensionResource(R.dimen.space_3))) {
        Label(stringResource(R.string.log_panel_note_label))
        val focus = remember { FocusRequester() }
        // Read-only until the day is confirmed: a field that is off loses its focus, and the keyboard with it.
        NoteField(sheet, log, look.padding(top = dimensionResource(R.dimen.space_2)).focusRequester(focus), enabled, readOnly = !ready)
        sheet.noteProblem?.let { ProblemLine(words.log.problem(it)) }
        NewerNote(sheet, log)
        LaunchedEffect(asked) {
            if (asked) focus.requestFocus()
            onFocus()
        }
    }
}

/** How faint a control is that cannot be used. */
private const val OFF = 0.45f

/** Five faces side by side have no room to grow in past this, and each is said aloud as well. */
private const val FACE_LETTERS = 1.4f

/** The five faces. The chosen one pressed again is taken back: no answer is an answer too. */
@Composable
private fun Moods(mood: Int?, words: LogbookWords, ready: Boolean, modifier: Modifier, onChoose: (Int?) -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(FACE_LETTERS))) {
        Row(modifier.fillMaxWidth().selectableGroup()) {
            for (score in 1..5) {
                val on = score == mood
                CompositionLocalProvider(LocalContentColor provides colorResource(if (on) R.color.accent else R.color.text_primary)) {
                    Column(
                        Modifier.weight(1f).heightIn(min = 64.dp)
                            // A button, since Android gives a chosen radio button nothing to press, and this one can be taken back.
                            .selectable(on, ready, Role.Button) { onChoose(if (on) null else score) }
                            .padding(vertical = dimensionResource(R.dimen.space_2)),
                        Arrangement.spacedBy(4.dp),
                        Alignment.CenterHorizontally,
                    ) {
                        Face(score, Modifier.size(36.dp))
                        Text(
                            words.log.mood(score),
                            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (on) FontWeight.Bold else FontWeight.Normal),
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }
        }
    }
}

/** A thing to tap, filled once it is [on]. */
@Composable
private fun Pill(text: String, spoken: String, on: Boolean, ready: Boolean, onTap: () -> Unit) {
    Box(
        Modifier.heightIn(min = 48.dp).clip(CircleShape)
            .background(colorResource(if (on) R.color.accent else R.color.surface_inset))
            .clickable(ready, role = Role.Button, onClick = onTap)
            .semantics { contentDescription = spoken }
            .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_2)),
        Alignment.Center,
    ) {
        Box(Modifier.clearAndSetSemantics {}) {
            Text(
                text,
                style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (on) FontWeight.Bold else FontWeight.Normal),
                color = colorResource(if (on) R.color.surface_page else R.color.text_primary),
            )
        }
    }
}

/** What stands small above a part. */
@Composable
internal fun Label(text: String) =
    Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
