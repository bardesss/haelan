package com.haelan.android.health

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.webPathOf
import com.haelan.android.app.webRangeOf
import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageState.Problem
import com.haelan.android.ui.Bars
import com.haelan.android.ui.ChartDates
import com.haelan.android.ui.ChartScreen
import com.haelan.android.ui.DayPicker
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.Sentence
import com.haelan.android.ui.SpanPicker
import com.haelan.android.ui.Tile
import com.haelan.android.ui.Tiles
import com.haelan.android.ui.WindowPager
import com.haelan.android.ui.chart
import com.haelan.android.ui.chartSpan
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.points
import com.haelan.android.ui.rememberPartText
import kotlinx.coroutines.launch
import org.json.JSONObject

private val SPANS = listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/**
 * Health: how many vitals are outside their usual and each of them, on a day or as the average of 7
 * days, 30 days or 12 months, and the latest of what was recorded beside them.
 */
@Composable
fun HealthScreen(route: AppRoute, context: PageContext) {
    var span by rememberSaveable { mutableStateOf(Span.DAY) }
    // The last day of what is on screen; null while that is today, so the page goes along past midnight.
    var anchor by rememberSaveable { mutableStateOf((route as? AppRoute.HealthDay)?.date) }
    var old by remember { mutableStateOf(false) }
    // The website's page brings its own title, so it takes the place of this page as a whole.
    if (old) return context.website()
    val tooOld = @Composable { LaunchedEffect(Unit) { old = true } }

    // Opened before the app has learned which day it is, so the page asks.
    var named by remember { mutableStateOf<String?>(null) }
    val today = context.today ?: named
    fun show(day: String) {
        anchor = day.takeIf { it != today }
    }
    PageFrame(
        stringResource(R.string.more_health), tab = false, context.back, onLog = null, Modifier.statusBarsPadding(),
        actions = { if (today != null) context.DayPicker(anchor ?: today, today, ::show) },
        above = { SpanPicker(SPANS, stringResource(R.string.glance_day_nav_label), span, { span = it }) },
    ) {
        if (today == null) {
            context.Figures(PageKey.GLANCE, { JSONObject(it).getString("today") }, tooOld) { state ->
                LaunchedEffect(state.value) { named = state.value }
                PageBody(state, context.refresh(PageKey.GLANCE), context.zone) {}
            }
        } else {
            WindowPager(anchor ?: today, today, span, ::show) { end ->
                // What the words may call today: nothing while a stored day is over by now.
                val named = today.takeIf { context.current }
                if (span == Span.DAY) context.Day(end, named, tooOld) else context.Period(span, end, named, tooOld)
            }
        }
    }
}

@Composable
private fun PageContext.refresh(page: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { scope.launch { loader.refresh(page) } }
}

private fun <T> PageState<T>.orNothing(isNothing: Boolean): PageState<T> =
    if (isNothing) copy(value = null, problem = problem ?: Problem.Nothing) else this

@Composable
private fun PageContext.Day(date: String, today: String?, tooOld: @Composable () -> Unit) {
    val words = rememberHealthWords()
    val page = healthKey(Span.DAY, date)
    Figures(page, HealthDay::parse, tooOld) { state ->
        val shown = state.orNothing(state.value?.isNothing == true)
        PageBody(shown, refresh(page), zone, nothing = words.nothing(state.value?.date ?: date, today)) {
            shown.value?.let { DayFigures(it, today, words, this@Day) }
        }
    }
}

@Composable
private fun DayFigures(day: HealthDay, today: String?, words: HealthWords, context: PageContext) {
    val count = day.count
    if (count != null) {
        Tile(words.label(day.date, today), words.count(count), large = true, aside = { Dots(count) })
    } else {
        // The count carries the date, and so does the sentence of a day without vitals; otherwise it stands alone.
        if (day.date != today && day.vitals.isNotEmpty()) {
            Text(words.date(day.date), style = MaterialTheme.typography.titleMedium, color = colorResource(R.color.text_primary))
        }
        // An ECG of last week does not say that today has nothing yet.
        if (day.vitals.isEmpty()) Sentence(words.nothing(day.date, today)) else day.noCount?.let { Sentence(words.noCount(it)) }
    }
    if (day.vitals.isNotEmpty()) FigureRows {
        val chart = chartSpan(Span.DAY)
        day.vitals.forEach { vital ->
            val value = vital.value ?: return@forEach
            Vital(
                vital.metric, value, vital.unit, vital.precision, vital.usual, vital.standing, vital.judged, day.skinDifference, words,
                onOpen = { context.nav(AppRoute.Chart(healthKey(chart, day.date), vital.metric, chart)) },
            )
        }
    }
    Recorded(day.latest, words, context)
    AllFigures(webPathOf(if (day.date == today) AppRoute.Health else AppRoute.HealthDay(day.date)), context)
}

/** One dot for every vital that could be compared, filled for those outside. The figure beside it says the same. */
@Composable
private fun Dots(count: Outside) {
    Row(Modifier.clearAndSetSemantics {}, Arrangement.spacedBy(dimensionResource(R.dimen.space_2)), Alignment.CenterVertically) {
        repeat(count.of) { nth ->
            val dot = Modifier.size(18.dp)
            Box(if (nth < count.outside) dot.background(colorResource(R.color.text_primary), CircleShape) else dot.border(2.dp, colorResource(R.color.border_chosen), CircleShape))
        }
    }
}

/** A vital with where it lies in its usual range. */
@Composable
private fun Vital(
    metric: String,
    value: Double,
    unit: String,
    precision: Int,
    usual: GlanceBaseline?,
    standing: GlanceStanding?,
    judged: GlanceJudgement?,
    skinDifference: Double?,
    words: HealthWords,
    onOpen: (() -> Unit)?,
) = FigureRow(
    words.name(metric),
    words.vital(metric, value, unit, precision, skinDifference),
    words.range(value, usual, standing, judged, unit),
    onOpen,
)

/** What was recorded beside the vitals: an ECG and a rhythm alert, then the readings taken by hand. */
@Composable
private fun Recorded(latest: Latest, words: HealthWords, context: PageContext) {
    val title = stringResource(R.string.more_health)
    if (latest.events.isNotEmpty()) {
        FigureRows {
            latest.events.forEach { event ->
                // The website lists every one of them, by the month.
                EventRow(event, words) { context.nav(AppRoute.Web("${webPathOf(AppRoute.Health)}?range=${webRangeOf(Span.DAYS_30)}&on=${event.date}", title)) }
            }
        }
        Text(
            words.notAssessed(stringResource(R.string.app_name)), Modifier.padding(horizontal = dimensionResource(R.dimen.space_4)),
            style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted),
        )
    }
    if (latest.readings.isNotEmpty()) Tiles {
        latest.readings.forEach { Tile(words.name(it.metric), words.figure(it.metric, it.value, it.unit, it.precision), detail = words.date(it.date)) }
    }
}

/** What the device recorded and when. It has no colour: the app does not say what it means. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EventRow(event: HealthEvent, words: HealthWords, onOpen: () -> Unit) {
    val line = words.event(event)
    val gap = dimensionResource(R.dimen.space_3)
    val primary = colorResource(R.color.text_primary)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .heightIn(min = 64.dp)
            .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_2)),
        Arrangement.spacedBy(gap),
        Alignment.CenterVertically,
    ) {
        val icon = if (event.kind == EventKind.ECG) R.drawable.ic_page_health else R.drawable.ic_page_recovery
        Icon(painterResource(icon), contentDescription = null, Modifier.size(24.dp), tint = colorResource(R.color.text_muted))
        // What it said stands under the name when the two do not fit beside each other.
        FlowRow(Modifier.weight(1f), Arrangement.SpaceBetween) {
            Column(Modifier.padding(end = gap)) {
                Text(line.name, style = MaterialTheme.typography.bodyLarge, color = primary)
                Text(line.time, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            }
            Text(line.said, Modifier.align(Alignment.CenterVertically), style = MaterialTheme.typography.bodyLarge, color = primary)
        }
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, Modifier.size(18.dp), tint = colorResource(R.color.text_faint))
    }
}

/** The way to the website's page, over the whole width: this page has no + to stand beside it. */
@Composable
private fun AllFigures(path: String, context: PageContext) {
    val title = stringResource(R.string.more_health)
    FigureRows { FigureRow(stringResource(R.string.page_all_figures), FigureText(""), onOpen = { context.nav(AppRoute.Web(path, title)) }) }
}

/** The [span] that ends on [end]. */
@Composable
private fun PageContext.Period(span: Span, end: String, today: String?, tooOld: @Composable () -> Unit) {
    val words = rememberHealthWords()
    val page = healthKey(span, end)
    Figures(page, HealthPeriod::parse, tooOld) { state ->
        val shown = state.orNothing(state.value?.isNothing == true)
        PageBody(shown, refresh(page), zone, nothing = words.nothing(state.value?.header, today)) {
            shown.value?.let { PeriodFigures(it, page, span, today, words, this@Period) }
        }
    }
}

@Composable
private fun PeriodFigures(period: HealthPeriod, page: PageKey, span: Span, today: String?, words: HealthWords, context: PageContext) {
    val open = { metric: String -> context.nav(AppRoute.Chart(page, metric, span)) }
    val perDay = period.perDay
    // Until the averages have a usual to be compared with, the days themselves say what there is.
    val lead = period.count?.let(words::count) ?: words.perDay(perDay)
    if (lead != null) {
        val drawn = perDay.points().any { it.value != null }
        Tile(
            words.label(period.header, today), lead,
            detail = if (period.count != null) words.averageLine(perDay) else period.noCount?.let(words::noCount),
            large = true,
            onOpen = if (drawn) ({ open(perDay.metric) }) else null,
            picture = if (drawn) ({
                val chart = perDay.chart(words.name(perDay.metric), zeroBased = true)
                Bars(chart, selected = null, 96.dp)
                ChartDates(chart.points.map { it.from to it.to })
            }) else null,
        )
    } else {
        if (period.header.to != today) {
            Text(words.dates(period.header), style = MaterialTheme.typography.titleMedium, color = colorResource(R.color.text_primary))
        }
        if (period.vitals.isEmpty()) Sentence(words.nothing(header = null, today)) else period.noCount?.let { Sentence(words.noCount(it)) }
    }
    if (period.vitals.isNotEmpty()) FigureRows {
        period.vitals.forEach { vital ->
            val value = vital.value ?: return@forEach
            Vital(
                vital.metric, value, vital.unit, vital.precision, vital.usual, vital.standing, vital.judged, period.skinDifference, words,
                onOpen = if (vital.points().any { it.value != null }) ({ open(vital.metric) }) else null,
            )
        }
    }
    Recorded(period.latest, words, context)
    val on = if (period.header.to == today) "" else "&on=${period.header.to}"
    AllFigures("${webPathOf(AppRoute.Health)}?range=${webRangeOf(span)}$on", context)
}

/** One figure of this page over time, large. */
@Composable
fun HealthChart(route: AppRoute.Chart, context: PageContext) {
    var span by rememberSaveable { mutableStateOf(route.span) }
    val page = healthKey(span, route.source.path.substringAfter("anchor="))
    val words = rememberHealthWords()
    context.Figures(page, HealthPeriod::parse) { state ->
        val data = remember(state.value, words) { state.value?.let { chartOf(it, route.metric, words) } }
        val title = data?.title ?: words.name(route.metric)
        ChartScreen(
            title,
            // An answer without this figure has nothing to draw, which is not a page still to come.
            PageState(data, state.fetchedAtMs, state.reachable, state.loading, state.problem ?: Problem.Nothing.takeIf { state.value != null && data == null }),
            span,
            onSpan = { span = it },
            onRefresh = context.refresh(page),
            onBack = context.back,
            // What is measured asleep says "Open this night", so that is what opens.
            onOpenDay = { day ->
                context.nav(
                    when {
                        data?.metric?.startsWith("sleep_") == true -> AppRoute.Day(AppTab.SLEEP, Span.DAY, day)
                        // Today as today, so the page goes along past midnight.
                        day == context.today -> AppRoute.Health
                        else -> AppRoute.HealthDay(day)
                    },
                )
            },
            zone = context.zone,
            modifier = Modifier.statusBarsPadding(),
        )
    }
}

/** [metric] of a period as a chart, or null when the person has none of it. */
internal fun chartOf(period: HealthPeriod, metric: String, words: HealthWords): ChartData? {
    val figure = period.figure(metric)?.takeIf { of -> of.points().any { it.value != null } } ?: return null
    // Named by what the period shows, which can be the other rate of breathing than the day that opened it.
    val chart = figure.chart(words.name(figure.metric), zeroBased = figure.metric == OUTSIDE)
    // One day's count says of how many, since a new device raises both; a week is an average, over days that can differ in that.
    if (figure.metric == OUTSIDE) return chart.copy(points = chart.points.map { point -> point.copy(figure = period.counts[point.from]?.takeIf { point.from == point.to }?.let(words::count)) })
    // The average is of one rate of breathing, so it does not belong under days that count the other.
    return if (period.mixedBreathing && figure.metric in BREATHING) chart.copy(average = null) else chart
}

@Composable
private fun rememberHealthWords(): HealthWords {
    val resources = LocalResources.current
    val text = rememberPartText()
    return remember(resources, text) {
        val strings = object : Strings {
            override fun has(key: String) = key in HEALTH_STRING_IDS
            override fun get(key: String, args: Map<String, String>) = Strings.fill(resources.getString(HEALTH_STRING_IDS.getValue(key)), args)
        }
        HealthWords(strings, text.words, text.locale)
    }
}
