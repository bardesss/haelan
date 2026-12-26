package com.haelan.android.sleep

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.webPathOf
import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.geometry.HypnoStage
import com.haelan.android.glance.geometry.HypnogramLayout
import com.haelan.android.glance.geometry.hypnogramLayout
import com.haelan.android.pages.DayFigure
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
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.RangeBar
import com.haelan.android.ui.RangeValues
import com.haelan.android.ui.Sentence
import com.haelan.android.ui.SpanPicker
import com.haelan.android.ui.StackedBars
import com.haelan.android.ui.Tile
import com.haelan.android.ui.WindowPager
import com.haelan.android.ui.chart
import com.haelan.android.ui.chartSpan
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.points
import com.haelan.android.ui.rememberPartText
import com.haelan.android.ui.week
import kotlinx.coroutines.launch
import org.json.JSONObject

private val SPANS = listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/**
 * Sleep: one night, or the average over a stretch of them. It opens on last night, the night of the
 * day the server calls today, and every earlier one is a swipe or a day in the calendar away.
 */
@Composable
fun SleepScreen(route: AppRoute, context: PageContext) {
    // A server from before these answers has the website's page, which brings its own title.
    var tooOld by remember { mutableStateOf(false) }
    if (tooOld) return context.website()
    val leave: @Composable () -> Unit = { LaunchedEffect(Unit) { tooOld = true } }

    // The app's own today stands still while the dashboard is on a past day, and before the first
    // answer there is none, so the page asks too. The later of the two is the person's today.
    var named by remember { mutableStateOf<String?>(null) }
    val today = listOfNotNull(context.today, named).maxOrNull()
    // Once there is a day, only the night's own answer says whether the server is too old.
    context.Figures(PageKey.GLANCE, { JSONObject(it).getString("today") }, if (today == null) leave else ({})) { state ->
        LaunchedEffect(state.value) { state.value?.let { named = it } }
        if (today == null) {
            PageFrame(
                stringResource(R.string.frame_tab_sleep), tab = true, onBack = null, onLog = null, Modifier.statusBarsPadding(),
            ) { PageBody(state, refreshOf(context, PageKey.GLANCE), context.zone) {} }
        }
    }
    if (today != null) Sleep(route, context, today, leave)
}

@Composable
private fun Sleep(route: AppRoute, context: PageContext, today: String, tooOld: @Composable () -> Unit) {
    val opened = route as? AppRoute.Day
    val words = rememberSleepWords()
    // A night opened from elsewhere takes the place of the tab's page, so it has no way back either.
    var span by rememberSaveable { mutableStateOf(opened?.span ?: Span.DAY) }
    // The last day on screen, or null for today, whichever day that has become since. A day that was
    // opened by its date stays that day, also when it only looked like today.
    var chosen by rememberSaveable { mutableStateOf(opened?.anchor) }
    val anchor = chosen ?: today
    fun show(day: String) {
        chosen = day.takeIf { it < today }
    }

    val title = stringResource(R.string.frame_tab_sleep)
    PageFrame(
        title,
        tab = true,
        onBack = null,
        onLog = if (context.logAllowed) ({ context.log(chosen.takeIf { span == Span.DAY }) }) else null,
        Modifier.statusBarsPadding(),
        actions = { context.DayPicker(anchor, today, ::show) },
        above = { SpanPicker(SPANS, words.spanNight, span, { span = it }) },
    ) {
        WindowPager(anchor, today, span, ::show) { end ->
            val key = sleepKey(span, end)
            val refresh = refreshOf(context, key)
            fun chart(metric: String) = chartSpan(span).let { context.nav(AppRoute.Chart(sleepKey(it, end), metric, it)) }
            fun website() = context.nav(
                AppRoute.Web(webPathOf(AppRoute.Day(AppTab.SLEEP, span, end.takeIf { span == Span.DAY || it < today })), title),
            )
            if (span == Span.DAY) {
                context.Figures(key, NightPage::parse, tooOld) { state ->
                    PageBody(state, refresh, context.zone, nothing = words.noNight) {
                        state.value?.let { Night(it, today, words, ::chart) }
                        AllFigures(::website)
                    }
                }
            } else {
                context.Figures(key, SleepPeriod::parse, tooOld) { state ->
                    PageBody(state, refresh, context.zone, nothing = words.noNights) {
                        val period = state.value ?: return@PageBody
                        if (period.asleep.value == null) Sentence(words.noNights) else Nights(period, span, words, ::chart)
                        AllFigures(::website)
                    }
                }
            }
        }
    }
}

/** One figure of a stretch of nights, large. */
@Composable
fun SleepChart(route: AppRoute.Chart, context: PageContext) {
    val name = rememberSleepWords().name(route.metric)
    var span by rememberSaveable { mutableStateOf(route.span) }
    val key = sleepKey(span, anchorOf(route.source))
    val refresh = refreshOf(context, key)
    context.Figures(key, SleepPeriod::parse) { state ->
        val chart = state.value?.figure(route.metric)?.chart(name)
        ChartScreen(
            name,
            // An answer without this figure has nothing to draw, which is not a page still to come.
            PageState(chart, state.fetchedAtMs, state.reachable, state.loading, if (state.value != null && chart == null) PageState.Problem.Nothing else state.problem),
            span, { span = it }, refresh, context.back,
            onOpenDay = { context.nav(AppRoute.Day(AppTab.SLEEP, Span.DAY, it)) },
            context.zone, Modifier.statusBarsPadding(),
        )
    }
}

@Composable
private fun refreshOf(context: PageContext, key: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { scope.launch { context.loader.refresh(key) } }
}

@Composable
private fun rememberSleepWords(): SleepWords {
    val resources = LocalResources.current
    val text = rememberPartText()
    return remember(resources, text) {
        val strings = object : Strings {
            override fun has(key: String) = key in SLEEP_STRING_IDS
            override fun get(key: String, args: Map<String, String>) = Strings.fill(resources.getString(SLEEP_STRING_IDS.getValue(key)), args)
        }
        SleepWords(strings, text.words, text.locale)
    }
}

@Composable
private fun Night(night: NightPage, today: String, words: SleepWords, onChart: (String) -> Unit) {
    night.asleep?.let { asleep ->
        val week = asleep.week(words.name(asleep.metric))
        Tile(
            words.night(night.date, today), words.text(asleep) ?: return@let,
            detail = words.verdict(asleep.standing, asleep.unit), judged = asleep.judged, large = true,
            onOpen = { onChart(asleep.metric) },
            aside = if (week.points.isEmpty()) null else ({ Bars(week, week.points.lastIndex, 60.dp, Modifier.width(104.dp)) }),
        )
    }
    val times = night.stages.all.mapNotNull { stage ->
        words.text(stage)?.let { StageTime(stage.metric, it, words.range(stage.value, stage.usual, stage.standing, stage.judged, stage.unit), { onChart(stage.metric) }) }
    }
    if (night.isStaged || times.isNotEmpty()) {
        PartCard {
            if (night.isStaged) Hypnogram(night, words)
            if (times.isNotEmpty()) StageTimes(times, words)
        }
    }
    val efficiency = night.efficiency
    val heart = night.lowestHeartRate
    val breathing = night.breathing
    val skin = night.skinTemperature
    if (listOfNotNull(efficiency, heart, breathing, skin).isEmpty()) return
    FigureRows {
        if (efficiency != null) NightRow(efficiency, words) { onChart(efficiency.metric) }
        // A period has no lowest heart rate, so there is no chart behind this one.
        if (heart != null) NightRow(heart, words, words.lowestHeartRate, onOpen = null)
        if (breathing != null) NightRow(breathing, words) { onChart(breathing.metric) }
        if (skin != null) {
            words.skinTemperature(night)?.let { text ->
                // On either side of its usual it is neither better nor worse, so the mark has no colour.
                FigureRow(words.name(skin.metric), text, words.range(skin.value, skin.usual, skin.standing, null, skin.unit)) { onChart(skin.metric) }
            }
        }
    }
}

@Composable
private fun Nights(period: SleepPeriod, span: Span, words: SleepWords, onChart: (String) -> Unit) {
    val asleep = period.asleep
    val name = words.name(asleep.metric)
    val bars = remember(period) { period.bars() }
    Tile(
        words.period(period.header, span), words.text(asleep) ?: return,
        detail = words.verdict(asleep.standing, asleep.unit), judged = asleep.judged, large = true,
        onOpen = { onChart(asleep.metric) },
    ) {
        if (bars.isEmpty()) {
            Bars(asleep.chart(name, zeroBased = true), null, CHART_HEIGHT)
        } else {
            val colors = listOf(R.color.stage_deep, R.color.stage_light, R.color.stage_rem, R.color.text_faint).map { colorResource(it) }
            StackedBars(name, bars, colors, null, CHART_HEIGHT)
        }
        ChartDates(asleep.points().map { it.from to it.to })
    }
    // A year is sent by weeks, and without one that has enough nights there is no chart to open.
    fun open(figure: PeriodFigure): (() -> Unit)? = if (figure.points().any { it.value != null }) ({ onChart(figure.metric) }) else null
    val times = period.stages.all.mapNotNull { stage -> words.text(stage)?.let { StageTime(stage.metric, it, null, open(stage)) } }
    if (times.isNotEmpty()) PartCard { StageTimes(times, words) }
    val rows = listOfNotNull(period.bedtime, period.waketime, period.efficiency)
    if (rows.isEmpty()) return
    FigureRows {
        rows.forEach { row ->
            val text = words.text(row) ?: return@forEach
            FigureRow(words.name(row.metric), text, words.range(row.value, row.usual, row.standing, row.judged, row.unit), open(row))
        }
    }
}

private val CHART_HEIGHT = 140.dp

private fun SleepWords.text(figure: DayFigure): FigureText? = figure.value?.let { figure(figure.metric, it, figure.unit, figure.precision) }
private fun SleepWords.text(figure: PeriodFigure): FigureText? = figure.value?.let { figure(figure.metric, it, figure.unit, figure.precision) }

/** A value on its usual range, or null while there is none to put it on. */
private fun SleepWords.range(value: Double?, usual: GlanceBaseline?, standing: GlanceStanding?, judged: GlanceJudgement?, unit: String) =
    usual?.let { RangeValues(value, it.low, it.high, judged, verdict(standing, unit).orEmpty()) }

@Composable
private fun NightRow(figure: DayFigure, words: SleepWords, name: String = words.name(figure.metric), onOpen: (() -> Unit)?) {
    FigureRow(name, words.text(figure) ?: return, words.range(figure.value, figure.usual, figure.standing, figure.judged, figure.unit), onOpen)
}

/** The night on its four rows, awake at the top, joined where one stage goes over into the next. */
@Composable
private fun Hypnogram(night: NightPage, words: SleepWords) {
    val colors = HypnoStage.entries.associateWith { stageColor(it) }
    val joint = colorResource(R.color.border_subtle)
    // The times in each stage under it say in words what this shows.
    Canvas(Modifier.fillMaxWidth().height(96.dp).clearAndSetSemantics {}) {
        val blocks = hypnogramLayout(night.segments, night.startMs, size.width).blocks
        val row = size.height / HypnogramLayout.ROWS
        fun middle(stage: HypnoStage) = (stage.row + 0.5f) * row
        blocks.zipWithNext().forEach { (before, after) ->
            if (after.left - before.right < 1.dp.toPx()) {
                drawLine(joint, Offset(after.left, middle(before.stage)), Offset(after.left, middle(after.stage)), 1.dp.toPx())
            }
        }
        val tall = row * 0.92f
        blocks.forEach { block ->
            val wide = maxOf(block.right - block.left, 1.dp.toPx())
            drawRoundRect(
                colors.getValue(block.stage), Offset(block.left, middle(block.stage) - tall / 2), Size(wide, tall),
                CornerRadius(minOf(4.dp.toPx(), wide / 2)),
            )
        }
    }
    val bed = GlanceFormat.clock(night.startMs, night.bedOffset)
    val up = GlanceFormat.clock(night.endMs, night.wakeOffset)
    val spoken = "${words.name("sleep_bedtime_minutes")} $bed, ${words.name("sleep_waketime_minutes")} $up"
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = dimensionResource(R.dimen.space_1), bottom = dimensionResource(R.dimen.space_3))
            .clearAndSetSemantics { contentDescription = spoken },
        Arrangement.SpaceBetween,
    ) {
        for (time in listOf(bed, up)) Text(time, style = MaterialTheme.typography.bodySmall, color = colorResource(R.color.text_faint))
    }
}

@Composable
private fun stageColor(stage: HypnoStage): Color = colorResource(
    when (stage) {
        HypnoStage.DEEP -> R.color.stage_deep
        HypnoStage.LIGHT -> R.color.stage_light
        HypnoStage.REM -> R.color.stage_rem
        HypnoStage.AWAKE -> R.color.stage_awake
    },
)

private class StageTime(val metric: String, val time: FigureText, val range: RangeValues?, val onOpen: (() -> Unit)?)

private fun stageOf(metric: String): HypnoStage = when (metric) {
    "sleep_deep_minutes" -> HypnoStage.DEEP
    "sleep_rem_minutes" -> HypnoStage.REM
    "sleep_awake_minutes" -> HypnoStage.AWAKE
    else -> HypnoStage.LIGHT
}

/** The time in each stage beside each other; two by two, or under each other, for larger letters. */
@Composable
private fun StageTimes(times: List<StageTime>, words: SleepWords) {
    val gap = dimensionResource(R.dimen.space_2)
    Layout({ times.forEach { StageCell(it, words) } }, Modifier.fillMaxWidth()) { cells, constraints ->
        val space = gap.roundToPx()
        fun share(across: Int) = (constraints.maxWidth - space * (across - 1)) / across
        val wanted = cells.maxOf { it.maxIntrinsicWidth(Constraints.Infinity) }
        val across = listOf(cells.size, 2).firstOrNull { it <= cells.size && share(it) >= wanted } ?: 1
        val rows = cells.map { it.measure(Constraints.fixedWidth(share(across))) }.chunked(across)
        val heights = rows.map { row -> row.maxOf { it.height } }
        layout(constraints.maxWidth, heights.sum() + space * (rows.size - 1)) {
            var y = 0
            rows.forEachIndexed { index, row ->
                row.forEachIndexed { column, cell -> cell.placeRelative(column * (share(across) + space), y) }
                y += heights[index] + space
            }
        }
    }
}

@Composable
private fun StageCell(stage: StageTime, words: SleepWords) {
    val type = MaterialTheme.typography
    val opens = stage.onOpen?.let { Modifier.clickable(role = Role.Button, onClick = it) } ?: Modifier.semantics(mergeDescendants = true) {}
    Column(opens.heightIn(min = 48.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.space_1)), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).background(stageColor(stageOf(stage.metric)), CircleShape))
            Text(words.name(stage.metric), style = type.bodyMedium, color = colorResource(R.color.text_muted))
        }
        Text(stage.time.toString(), style = type.bodyLarge.copy(fontWeight = FontWeight.Bold), color = colorResource(R.color.text_primary))
        stage.range?.let { RangeBar(it.value, it.low, it.high, it.judged, it.spoken, Modifier.padding(top = dimensionResource(R.dimen.space_1))) }
    }
}
