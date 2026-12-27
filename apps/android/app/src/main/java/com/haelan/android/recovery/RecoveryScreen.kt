package com.haelan.android.recovery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.stillToday
import com.haelan.android.app.webPathOf
import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.ui.AllFigures
import com.haelan.android.ui.Bars
import com.haelan.android.ui.ChartDates
import com.haelan.android.ui.ChartScreen
import com.haelan.android.ui.DayPicker
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.LineChart
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.PartText
import com.haelan.android.ui.RangeValues
import com.haelan.android.ui.ScoreRing
import com.haelan.android.ui.SpanPicker
import com.haelan.android.ui.Tile
import com.haelan.android.ui.Tiles
import com.haelan.android.ui.WindowPager
import com.haelan.android.ui.chart
import com.haelan.android.ui.chartSpan
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.judgedColor
import com.haelan.android.ui.points
import com.haelan.android.ui.rememberPartText
import kotlinx.coroutines.launch

private val SPANS = listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/**
 * Recovery: one day's score with what it is made from, or the average over a period. It opens on
 * today, and every earlier day is a swipe or a day in the calendar away.
 */
@Composable
fun RecoveryScreen(route: AppRoute, context: PageContext) {
    // A server from before these answers has the website's page, which brings its own title.
    var tooOld by remember { mutableStateOf(false) }
    if (tooOld) return context.website()
    val leave: @Composable () -> Unit = { LaunchedEffect(Unit) { tooOld = true } }

    // Out here, so a new sign-in or Android starting the app again leaves the page where it was.
    val opened = route as? AppRoute.Day
    val span = rememberSaveable { mutableStateOf(opened?.span ?: Span.DAY) }
    // The last day on screen, or null for today, whichever day that has become since.
    val chosen = rememberSaveable { mutableStateOf(opened?.anchor) }

    context.Figures(PageKey.GLANCE, { RecoveryDay.parse(it) }, leave) { state ->
        // Past midnight the app hears of the new day first, and this answer is still the old one's.
        LaunchedEffect(context.today) {
            val answered = state.value?.localDate
            if (answered != null && answered < context.today.orEmpty()) context.loader.refresh(PageKey.GLANCE)
        }
        // The app's own today moves on only when the dashboard is read for today, and a stored copy
        // can be an old one: the later of the two is the person's today.
        val today = listOfNotNull(context.today, state.value?.localDate).maxOrNull()
        if (today != null) Recovery(context, today, state, span, chosen, leave)
        else PageFrame(
            stringResource(R.string.frame_tab_recovery), tab = true, onBack = null, onLog = null, Modifier.statusBarsPadding(),
        ) { PageBody(state, refreshOf(context, PageKey.GLANCE), context.zone) {} }
    }
}

@Composable
private fun Recovery(
    context: PageContext,
    today: String,
    now: PageState<RecoveryDay>,
    spanState: MutableState<Span>,
    chosenState: MutableState<String?>,
    tooOld: @Composable () -> Unit,
) {
    val words = rememberRecoveryWords()
    var span by spanState
    var chosen by chosenState
    // Compared only here: today can turn out to be later than it was when the day was chosen.
    val past = chosen?.takeIf { it < today }
    val anchor = past ?: today
    fun show(day: String) {
        chosen = day.takeIf { it < today }
    }

    // What the words may call today: nothing while the newest copy is of a day that is over by now.
    val current = if (now.value?.localDate == today) stillToday(now.fetchedAtMs, System.currentTimeMillis(), context.zone) else context.current
    val named = today.takeIf { current }

    val title = stringResource(R.string.frame_tab_recovery)
    PageFrame(
        title,
        tab = true,
        onBack = null,
        onLog = if (context.logAllowed) ({ context.log((past ?: today.takeUnless { current }).takeIf { span == Span.DAY }) }) else null,
        Modifier.statusBarsPadding(),
        actions = { context.DayPicker(anchor, today, ::show, current) },
        above = { SpanPicker(SPANS, words.spanDay, span, { span = it }) },
    ) {
        WindowPager(anchor, today, span, ::show) { end ->
            val key = recoveryKey(span, end)
            fun chart(metric: String) = context.nav(AppRoute.Chart(key, metric, chartSpan(span)))
            fun website() = context.nav(AppRoute.Web(webPathOf(AppRoute.Day(AppTab.RECOVERY, span, end.takeIf { it < today })), title))
            // One day stands beside the score of the other answer, so it may never be of an earlier day.
            context.Figures(key, RecoveryPeriod::parse, tooOld, older = span != Span.DAY) { period ->
                if (span == Span.DAY) {
                    val draw: @Composable (PageKey, PageState<RecoveryDay>) -> Unit = { dayKey, day ->
                        val state = oneDay(end, period, day)
                        PageBody(state, refreshOf(context, key, dayKey), context.zone) {
                            state.value?.let { OneDay(it, end, named, words, ::chart) }
                            AllFigures(::website)
                        }
                    }
                    val pastKey = PageKey("glance?day=$end")
                    if (end == today) draw(PageKey.GLANCE, now)
                    else context.Figures(pastKey, { RecoveryDay.parse(it, asked = end) }, tooOld) { draw(pastKey, it) }
                } else {
                    PageBody(period, refreshOf(context, key), context.zone) {
                        period.value?.let { value ->
                            Period(value, span, named, words, ::chart) { context.nav(AppRoute.Day(AppTab.RECOVERY, Span.DAY, it)) }
                        }
                        AllFigures(::website)
                    }
                }
            }
        }
    }
}

/** One figure of a period, large. */
@Composable
fun RecoveryChart(route: AppRoute.Chart, context: PageContext) {
    val words = rememberRecoveryWords()
    var span by rememberSaveable { mutableStateOf(route.span) }
    val key = recoveryKey(span, anchorOf(route.source))
    val name = RecoveryFigure.entries.firstOrNull { route.metric in it.metrics }?.let(words::nameOnChart) ?: words.index
    context.Figures(key, RecoveryPeriod::parse) { state ->
        val chart = state.value?.let { period -> (period.figures + period.score).firstOrNull { it.metric == route.metric } }?.chart(name)
        ChartScreen(
            name,
            // An answer without this figure has nothing to draw, which is not a page still to come.
            PageState(chart, state.fetchedAtMs, state.reachable, state.loading, if (state.value != null && chart == null) PageState.Problem.Nothing else state.problem),
            span, { span = it }, refreshOf(context, key), context.back,
            onOpenDay = { context.nav(AppRoute.Day(AppTab.RECOVERY, Span.DAY, it)) },
            context.zone, Modifier.statusBarsPadding(), open = stringResource(R.string.chart_open_day),
        )
    }
}

@Composable
private fun refreshOf(context: PageContext, vararg keys: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { keys.forEach { key -> scope.launch { context.loader.refresh(key) } } }
}

@Composable
private fun rememberRecoveryWords(): RecoveryWords {
    val resources = LocalResources.current
    val text = rememberPartText()
    return remember(resources, text) {
        val strings = object : Strings {
            override fun has(key: String) = key in RECOVERY_STRING_IDS
            override fun get(key: String, args: Map<String, String>) = Strings.fill(resources.getString(RECOVERY_STRING_IDS.getValue(key)), args)
        }
        RecoveryWords(strings, text.locale)
    }
}

@Composable
private fun OneDay(page: RecoveryOneDay, end: String, today: String?, words: RecoveryWords, onChart: (String) -> Unit) {
    val (week, day) = page
    val text = rememberPartText()
    val shown = day?.shownDay ?: end
    // A score that was not read is not one that is missing: then only the day is named.
    if (day != null) Score(day, today, words)
    else Label(words.day(shown, today), Modifier.padding(horizontal = dimensionResource(R.dimen.space_4)))
    val rows = week.figures.mapNotNull { figure -> figure.on(shown)?.let { figure to it } }
    if (rows.isNotEmpty()) FigureRows {
        rows.forEach { (figure, point) ->
            FigureRow(
                RecoveryFigure.of(figure)?.let { words.nameOnDay(it, isToday = end == today) }.orEmpty(),
                text.figure(figure.metric, point.value ?: return@forEach, figure.unit, figure.precision),
                text.range(point.value, point.usual, point.standing, point.judged, figure.unit),
            ) { onChart(figure.metric) }
        }
    }
    if (week.score.daily.any { it.value != null }) PartCard(Modifier.semantics(mergeDescendants = true) {}, onOpen = { onChart(week.score.metric) }) {
        Label(words.lastDays(end, today))
        Column(Modifier.padding(top = dimensionResource(R.dimen.space_3))) {
            LineChart(week.score.chart(words.index), null, 120.dp)
            ChartDates(week.score.points().map { it.from to it.to })
        }
    }
}

/** What stands small above a figure or a chart. */
@Composable
private fun Label(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))

/** From this letter size on, the verdict stands under the ring: beside it, its longest word would break. */
private const val STACK_FROM = 1.3f

/** The ring with the day it is of and the verdict, or why there is none. */
@Composable
private fun Score(day: RecoveryDay, today: String?, words: RecoveryWords) {
    PartCard(Modifier.semantics(mergeDescendants = true) {}) {
        val gap = Arrangement.spacedBy(dimensionResource(R.dimen.space_5))
        val parts: @Composable () -> Unit = {
            ScoreRing(day.score, day.judged, words.notScored, words.ring(day))
            Column {
                Label(words.day(day.shownDay, today))
                words.verdict(day, over = day.finished || today == null)?.let { verdict ->
                    if (day.score == null) Text(verdict, style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
                    else Text(verdict, style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold), color = judgedColor(day.judged))
                }
            }
        }
        if (LocalDensity.current.fontScale >= STACK_FROM) Column(verticalArrangement = gap) { parts() }
        else Row(horizontalArrangement = gap, verticalAlignment = Alignment.CenterVertically) { parts() }
    }
}

@Composable
private fun Period(period: RecoveryPeriod, span: Span, today: String?, words: RecoveryWords, onChart: (String) -> Unit, onDay: (String) -> Unit) {
    val text = rememberPartText()
    val score = period.score
    val average = score.value
    val title = words.average(period.header, span, today)
    if (average == null) {
        PartCard {
            Label(title)
            Text(words.noScores, style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
        }
    } else {
        val chart = score.chart(words.index, zeroBased = true)
        Tile(
            title, text.figure(score.metric, average, score.unit, score.precision),
            detail = text.verdict(score.standing, score.unit), judged = score.judged, large = true,
            onOpen = { onChart(score.metric) },
        ) {
            Bars(chart, null, 140.dp)
            ChartDates(chart.points.map { it.from to it.to })
        }
    }
    if (period.figures.any { it.value != null }) FigureRows {
        period.figures.forEach { figure ->
            FigureRow(
                RecoveryFigure.of(figure)?.let(words::name).orEmpty(),
                text.figure(figure.metric, figure.value ?: return@forEach, figure.unit, figure.precision),
                text.range(figure.value, figure.usual, figure.standing, figure.judged, figure.unit),
                openOf(figure, onChart),
            )
        }
    }
    val highest = period.highest
    val lowest = period.lowest
    if (highest != null && lowest != null) Tiles {
        for ((name, extreme) in listOf(stringResource(R.string.chart_highest) to highest, stringResource(R.string.chart_lowest) to lowest)) {
            Tile(
                name, text.figure(score.metric, extreme.value, score.unit, score.precision),
                detail = words.date(extreme.localDate), onOpen = { onDay(extreme.localDate) },
            )
        }
    }
}

/** No chart to open where a server sends a year by weeks alone and none of them has enough days. */
private fun openOf(figure: PeriodFigure, onChart: (String) -> Unit): (() -> Unit)? =
    if (figure.points().any { it.value != null }) ({ onChart(figure.metric) }) else null

/** The server's verdict in words, or null when it gave none. */
private fun PartText.verdict(standing: GlanceStanding?, unit: String): String? = chart.verdict(ChartPoint("", "", null, standing = standing), unit)

/** A value on its usual range, or null while there is none to put it on. */
private fun PartText.range(value: Double?, usual: GlanceBaseline?, standing: GlanceStanding?, judged: GlanceJudgement?, unit: String) =
    usual?.let { RangeValues(value, it.low, it.high, judged, verdict(standing, unit).orEmpty()) }
