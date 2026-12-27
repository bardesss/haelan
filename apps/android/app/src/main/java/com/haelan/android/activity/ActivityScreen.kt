package com.haelan.android.activity

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.webPathOf
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.WorkoutSession
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.GLANCE_STRING_IDS
import com.haelan.android.glance.ui.glanceLocale
import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageState.Problem
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.ui.AllFigures
import com.haelan.android.ui.Bars
import com.haelan.android.ui.CHART_STRING_IDS
import com.haelan.android.ui.ChartDates
import com.haelan.android.ui.ChartScreen
import com.haelan.android.ui.DayPicker
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.SpanPicker
import com.haelan.android.ui.Tile
import com.haelan.android.ui.Tiles
import com.haelan.android.ui.WindowPager
import com.haelan.android.ui.ZoneBar
import com.haelan.android.ui.ZonePart
import com.haelan.android.ui.chart
import com.haelan.android.ui.chartSpan
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.points
import com.haelan.android.ui.week
import kotlinx.coroutines.launch

private val SPANS = listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/** The kinds of activity a period names; the website has the rest. */
private const val MOST_SPORTS = 4

/** From this letter size on, an activity's distance stands under its name. */
private const val VALUE_UNDER_FROM = 1.3f

/** The Activity tab: the steps, activities and zones of a day, or of 7 days, 30 days or 12 months. */
@Composable
fun ActivityScreen(route: AppRoute, context: PageContext) {
    var span by rememberSaveable { mutableStateOf((route as? AppRoute.Day)?.span?.takeIf { it in SPANS } ?: Span.DAY) }
    // The last day of what is on screen; null while that is today, so the page goes along past midnight.
    var anchor by rememberSaveable { mutableStateOf((route as? AppRoute.Day)?.anchor) }
    var old by remember { mutableStateOf(false) }
    // The website's page brings its own title, so it takes the place of this page as a whole.
    if (old) return context.website()
    val tooOld = @Composable { LaunchedEffect(Unit) { old = true } }

    // The dashboard names today. Until it has, this page asks for the same answer itself.
    var named by remember { mutableStateOf<String?>(null) }
    val today = context.today ?: named
    fun show(day: String) {
        anchor = day.takeIf { it != today }
    }
    PageFrame(
        title = stringResource(R.string.frame_tab_activity),
        tab = true,
        onBack = null,
        onLog = if (context.logAllowed) ({ context.log((anchor ?: today.takeUnless { context.current }).takeIf { span == Span.DAY }) }) else null,
        modifier = Modifier.statusBarsPadding(),
        actions = {
            if (today != null) context.DayPicker(anchor ?: today, today, ::show)
        },
        above = { SpanPicker(SPANS, stringResource(R.string.glance_day_nav_label), span, { span = it }) },
    ) {
        if (today == null) {
            context.Figures(PageKey.GLANCE, GlanceParser::parse, tooOld) { state ->
                LaunchedEffect(state.value) { named = state.value?.today }
                PageBody(state, context.refresh(PageKey.GLANCE), context.zone) {}
            }
        } else {
            WindowPager(anchor ?: today, today, span, ::show) { end ->
                if (span == Span.DAY) {
                    context.Day(end.takeIf { it != today }, tooOld)
                } else {
                    context.Period(span, end, tooOld) { day ->
                        span = Span.DAY
                        show(day)
                    }
                }
            }
        }
    }
}

/** Asks for [pages] again. */
@Composable
private fun PageContext.refresh(vararg pages: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { pages.forEach { scope.launch { loader.refresh(it) } } }
}

private fun periodKey(span: Span, end: String) = PageKey("$PERIOD?range=${span.range}&anchor=$end")

/** The route every period of this page comes from. */
const val PERIOD = "activity/period"

/** One day: [date], or today when null. It is drawn as soon as its glance is there; the rest joins it. */
@Composable
private fun PageContext.Day(date: String?, tooOld: @Composable () -> Unit) {
    val glancePage = if (date == null) PageKey.GLANCE else PageKey("glance?day=$date")
    val parse: (String) -> Glance = if (date == null) GlanceParser::parse else ({ json -> pastDay(date, json) })
    Figures(glancePage, parse, tooOld) { glance ->
        val shown = glance.value
        if (shown == null) {
            PageBody(glance.orNothing(date), refresh(glancePage), zone, nothing = stringResource(R.string.activity_nothing_day)) {}
        } else {
            val dayPage = PageKey("activity/day/${shown.today}")
            // It stands beside the steps of the first answer, so it may never be of an earlier day.
            Figures(dayPage, ActivityDay::parse, tooOld, older = false) { day ->
                val both = both(glance, day)
                PageBody(both, refresh(glancePage, dayPage), zone, nothing = stringResource(R.string.activity_nothing_day)) {
                    both.value?.let { (first, second) -> DayFigures(first, second, this@Day) }
                }
            }
        }
    }
}

/** A day the server has nothing of, or that lies before the first one it has, is an empty day here. */
private fun PageState<Glance>.orNothing(date: String?): PageState<Glance> = when {
    date != null && (problem is Problem.Nearest || problem is Problem.Refused) -> copy(problem = Problem.Nothing)
    else -> this
}

/** A day's two answers as one page: it is as old as the older, and reached the server if both did. */
internal fun both(glance: PageState<Glance>, day: PageState<ActivityDay>): PageState<Pair<Glance, ActivityDay?>> {
    val shown = glance.value
    val loading = glance.loading || day.loading
    val state = PageState<Pair<Glance, ActivityDay?>>(
        value = shown?.let { it to day.value },
        fetchedAtMs = listOfNotNull(glance.fetchedAtMs, day.fetchedAtMs).minOrNull(),
        reachable = glance.reachable && day.reachable,
        loading = loading,
        problem = glance.problem ?: day.problem,
    )
    if (shown == null || hasAnything(shown, day.value)) return state
    // What the second answer has is not known until it is there.
    return state.copy(value = null, problem = state.problem ?: Problem.Nothing.takeIf { day.value != null })
}

@Composable
private fun DayFigures(glance: Glance, day: ActivityDay?, context: PageContext) {
    val words = rememberActivityWords()
    val open = { metric: String -> context.nav(AppRoute.Chart(periodKey(chartSpan(Span.DAY), glance.today), metric, chartSpan(Span.DAY))) }
    val steps = glance.day.steps
    val taken = steps.value
    if (taken != null) {
        val verdict = words.stepsVerdict(glance)
        Tile(
            words.daySteps(glance, context.isToday(glance.today)), words.figure(steps.metric, taken, steps.unit),
            detail = verdict?.text, judged = verdict?.judged, large = true,
            onOpen = { open(steps.metric) },
            aside = {
                val week = DayFigure(steps.metric, taken, steps.unit, precision = 0, usual = null, standing = null, judged = null, steps.strip)
                    .week(stringResource(R.string.glance_today_steps))
                Bars(week, week.points.lastIndex, 64.dp, Modifier.width(104.dp))
            },
        )
    } else {
        // The steps carry the date; without them it stands alone.
        Text(words.day(glance, context.isToday(glance.today)), style = MaterialTheme.typography.titleMedium, color = colorResource(R.color.text_primary))
    }
    val active = glance.day.activeMinutes
    val small = listOfNotNull(
        active.value?.let { Small(R.string.glance_week_active, words.figure(active.metric, it, active.unit), active.metric) },
        day?.distance?.let { of -> of.value?.let { Small(R.string.activity_distance, words.figure(of.metric, it, of.unit, of.precision), of.metric) } },
        day?.energy?.let { of -> of.value?.let { Small(R.string.activity_energy, words.figure(of.metric, it, of.unit, of.precision), of.metric) } },
    )
    if (small.isNotEmpty()) Tiles {
        small.forEach { Tile(stringResource(it.label), it.figure, small = true, onOpen = { open(it.metric) }) }
    }
    day?.zones?.takeUnless { it.isNothing }?.let { Zones(it, words) }
    if (glance.day.workouts.isNotEmpty()) FigureRows {
        glance.day.workouts.forEach { session -> SessionRow(session, words) { context.nav(AppRoute.Workout(session.id)) } }
    }
    val title = stringResource(R.string.frame_tab_activity)
    // The website has no page for one day of activity: the week that holds it is the nearest.
    val path = if (glance.finished) webPathOf(AppRoute.Day(AppTab.ACTIVITY, Span.DAYS_7, glance.today)) else webPathOf(AppRoute.Tab(AppTab.ACTIVITY))
    AllFigures({ context.nav(AppRoute.Web(path, title)) })
}

private class Small(val label: Int, val figure: FigureText, val metric: String)

@Composable
private fun Zones(zones: ZoneMinutes, words: ActivityWords) {
    PartCard {
        Text(stringResource(R.string.activity_zones), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
        ZoneBar(
            listOf(
                Triple(R.string.activity_zones_fat_burn, zones.fatBurn, R.color.zone_moderate),
                Triple(R.string.activity_zones_cardio, zones.cardio, R.color.zone_vigorous),
                Triple(R.string.activity_zones_peak, zones.peak, R.color.zone_peak),
            ).map { (name, minutes, color) -> ZonePart(stringResource(name), minutes, words.zoneMinutes(minutes), colorResource(color)) },
            Modifier.padding(top = dimensionResource(R.dimen.space_3)),
        )
    }
}

/** One activity, opening its own page. An excluded one stays listed, struck through, with why. */
@Composable
private fun SessionRow(session: WorkoutSession, words: ActivityWords, onOpen: () -> Unit) {
    val line = words.session(session)
    val gap = dimensionResource(R.dimen.space_3)
    val bold = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold, color = colorResource(R.color.text_primary))
    // Large letters leave no room for a name and a value on one line.
    val under = LocalDensity.current.fontScale >= VALUE_UNDER_FROM
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .heightIn(min = 64.dp)
            .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_3)),
        Arrangement.spacedBy(gap),
        Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.ic_page_activity), contentDescription = null, Modifier.size(24.dp), tint = colorResource(R.color.accent))
        Column(Modifier.weight(1f)) {
            Text(line.name, style = bold, textDecoration = TextDecoration.LineThrough.takeIf { session.excluded })
            Text(line.detail, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            line.excluded?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted)) }
            if (under) Text(line.value, style = bold)
        }
        if (!under) Text(line.value, style = bold)
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, Modifier.size(18.dp), tint = colorResource(R.color.text_faint))
    }
}

/** The [span] that ends on [end]. */
@Composable
private fun PageContext.Period(span: Span, end: String, tooOld: @Composable () -> Unit, onOpenDay: (String) -> Unit) {
    val page = periodKey(span, end)
    Figures(page, ActivityPeriod::parse, tooOld) { state ->
        val shown = if (state.value?.isNothing == true) state.copy(value = null, problem = state.problem ?: Problem.Nothing) else state
        PageBody(shown, refresh(page), zone, nothing = stringResource(R.string.activity_nothing_period)) {
            shown.value?.let { PeriodFigures(it, page, span, this@Period, onOpenDay) }
        }
    }
}

@Composable
private fun PeriodFigures(period: ActivityPeriod, page: PageKey, span: Span, context: PageContext, onOpenDay: (String) -> Unit) {
    val words = rememberActivityWords()
    val open = { metric: String -> context.nav(AppRoute.Chart(page, metric, span)) }
    val title = stringResource(R.string.frame_tab_activity)
    val website = {
        val anchor = period.header.to.takeIf { it != period.header.today }
        context.nav(AppRoute.Web(webPathOf(AppRoute.Day(AppTab.ACTIVITY, span, anchor)), title))
    }
    val steps = period.steps
    val average = steps.value
    if (average != null) {
        val verdict = words.verdict(steps)
        Tile(
            words.periodSteps(period.header, context.isToday(period.header.to)), words.figure(steps.metric, average, steps.unit, steps.precision),
            detail = verdict?.text, judged = verdict?.judged, large = true,
            onOpen = { open(steps.metric) },
            picture = {
                val chart = steps.chart(stringResource(R.string.glance_today_steps), zeroBased = true)
                Bars(chart, selected = null, 150.dp)
                ChartDates(chart.points.map { it.from to it.to })
            },
        )
    }
    val active = period.figure("active_minutes")
    val activeValue = active?.value
    val vo2Max = period.vo2Max
    if (activeValue != null || vo2Max != null) Tiles {
        if (active != null && activeValue != null) {
            Tile(
                stringResource(R.string.glance_week_active), words.figure(active.metric, activeValue, active.unit, active.precision),
                detail = stringResource(R.string.activity_per_week).takeIf { active.metric in period.perWeek },
                onOpen = { open(active.metric) }.takeIf { active.hasPoints() },
            )
        }
        if (vo2Max != null) Tile(stringResource(R.string.activity_vo2max), words.vo2Max(vo2Max), detail = words.trend(vo2Max))
    }
    if (period.alone.isNotEmpty()) Tiles {
        period.alone.forEach { figure ->
            val value = figure.value
            if (value != null) Tile(
                stringResource(if (figure.metric == "distance") R.string.activity_distance else R.string.activity_energy),
                words.figure(figure.metric, value, figure.unit, figure.precision),
                detail = stringResource(if (figure.metric in period.perWeek) R.string.activity_per_week else R.string.activity_per_day),
                onOpen = { open(figure.metric) }.takeIf { figure.hasPoints() },
            )
        }
    }
    val busiest = period.busiest
    val zones = period.zoneMinutes?.takeIf { it > 0 }
    if (period.sports.isNotEmpty() || busiest != null || zones != null) FigureRows {
        period.sports.take(MOST_SPORTS).forEach { FigureRow(words.sportName(it), FigureText(words.sportAmount(it)), onOpen = website) }
        if (busiest != null) FigureRow(stringResource(R.string.activity_busiest_day), FigureText(words.busiest(busiest)), onOpen = { onOpenDay(busiest.localDate) })
        if (zones != null) FigureRow(stringResource(R.string.activity_zones), FigureText(words.zoneMinutes(zones)), onOpen = website)
    }
    AllFigures(website)
}

/** One figure of this page over time, large. */
@Composable
fun ActivityChart(route: AppRoute.Chart, context: PageContext) {
    var span by rememberSaveable { mutableStateOf(route.span) }
    val end = route.source.path.substringAfter("anchor=")
    val page = periodKey(span, end)
    val title = stringResource(
        when (route.metric) {
            "active_minutes" -> R.string.glance_today_active_minutes
            "distance" -> R.string.activity_distance
            "active_energy" -> R.string.activity_energy
            else -> R.string.glance_today_steps
        },
    )
    context.Figures(page, ActivityPeriod::parse) { state ->
        val data = state.value?.let { chartOf(it, route.metric, title) }
        ChartScreen(
            title,
            PageState(data, state.fetchedAtMs, state.reachable, state.loading, state.problem ?: Problem.Nothing.takeIf { state.value != null && data == null }),
            span,
            onSpan = { span = it },
            onRefresh = context.refresh(page),
            onBack = context.back,
            onOpenDay = { context.nav(AppRoute.Day(AppTab.ACTIVITY, Span.DAY, it.takeIf { day -> day != context.today })) },
            zone = context.zone,
            modifier = Modifier.statusBarsPadding(),
        )
    }
}

/** Whether a chart of this figure has anything to draw. Too few days in every week leave a year without a point. */
internal fun PeriodFigure.hasPoints(): Boolean = points().any { it.value != null }

/** [metric] of a period as a chart, or null when the person has none of it. */
internal fun chartOf(period: ActivityPeriod, metric: String, title: String): ChartData? {
    val figure = period.figure(metric)?.takeIf { it.value != null } ?: return null
    val chart = figure.chart(title)
    // The average of a week does not belong over a chart of days.
    val days = chart.points.all { it.from == it.to }
    return if (days && metric in period.perWeek) chart.copy(average = null) else chart
}

/** What only this page says. A map for the reason GLANCE_STRING_IDS is one. */
private val ACTIVITY_STRING_IDS: Map<String, Int> = mapOf(
    "activity_steps_a_day" to R.string.activity_steps_a_day,
    "activity_times" to R.string.activity_times,
    "activity_vo2max_rising" to R.string.activity_vo2max_rising,
    "activity_vo2max_steady" to R.string.activity_vo2max_steady,
    "activity_vo2max_falling" to R.string.activity_vo2max_falling,
) + GLANCE_STRING_IDS + CHART_STRING_IDS

@Composable
private fun rememberActivityWords(): ActivityWords {
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    return remember(resources, LocalConfiguration.current) {
        val strings = object : Strings {
            override fun has(key: String) = key in ACTIVITY_STRING_IDS
            override fun get(key: String, args: Map<String, String>) =
                Strings.fill(resources.getString(checkNotNull(ACTIVITY_STRING_IDS[key]) { "no string resource for $key" }), args)
        }
        ActivityWords(strings, glanceLocale(resources.getString(R.string.glance_locale)))
    }
}
