package com.haelan.android.nutrition

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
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
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalConfiguration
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
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.webPathOf
import com.haelan.android.app.webRangeOf
import com.haelan.android.glance.GlanceParser
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.GLANCE_STRING_IDS
import com.haelan.android.glance.ui.glanceLocale
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageState.Problem
import com.haelan.android.ui.AllFigures
import com.haelan.android.ui.Bars
import com.haelan.android.ui.CHART_STRING_IDS
import com.haelan.android.ui.ChartDates
import com.haelan.android.ui.ChartScreen
import com.haelan.android.ui.DayPicker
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
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.rememberPartText
import kotlinx.coroutines.launch

private val SPANS = listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/** How much of the series colour is in the website's tints of the carbs and the fat; the rest is the card. */
private const val CARBS_TINT = 0.58f
private const val FAT_TINT = 0.30f

/** From this letter size on, a meal's calories stand under its foods. */
private const val VALUE_UNDER_FROM = 1.3f

/** The Nutrition page: what was eaten and drunk on a day, or a day over 7 days, 30 days or 12 months. */
@Composable
fun NutritionScreen(context: PageContext) {
    // A week and not today, of which little is logged for most of the day.
    var span by rememberSaveable { mutableStateOf(Span.DAYS_7) }
    // The last day of what is on screen; null while that is today, so the page goes along past midnight.
    var anchor by rememberSaveable { mutableStateOf<String?>(null) }
    var old by remember { mutableStateOf(false) }
    // The website's page brings its own title, so it takes the place of this page as a whole.
    if (old) return context.website()
    val tooOld = @Composable { LaunchedEffect(Unit) { old = true } }

    // The dashboard names today. Until it has, this page asks for the same answer itself.
    var named by remember { mutableStateOf<String?>(null) }
    val today = context.today ?: named
    // What the words may call today: nothing while the app's own today is of a stored copy that is over by now.
    val current = today.takeIf { context.current }
    fun show(day: String) {
        anchor = day.takeIf { it != today }
    }
    PageFrame(
        title = stringResource(R.string.more_nutrition),
        tab = false,
        onBack = context.back,
        onLog = null,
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
                if (span == Span.DAY) context.Day(end, current, tooOld) else context.Period(span, end, current, tooOld)
            }
        }
    }
}

@Composable
private fun PageContext.refresh(page: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { scope.launch { loader.refresh(page) } }
}

/** The website's page about the [span] that ends on [end], or on today when null. */
private fun websiteOf(span: Span, end: String?) = webPathOf(AppRoute.Nutrition) + "?range=${webRangeOf(span)}" + if (end == null) "" else "&on=$end"

@Composable
private fun PageContext.Day(date: String, today: String?, tooOld: @Composable () -> Unit) {
    val page = nutritionDayKey(date)
    val words = rememberNutritionWords()
    Figures(page, NutritionDay::parse, tooOld) { state ->
        PageBody(state.orNothing({ it.localDate == date }) { it.isNothing }, refresh(page), zone, nothing = words.nothing(everLogged = true, excluded = state.value?.someExcluded == true)) {
            state.value?.takeUnless { it.isNothing }?.let { DayFigures(it, today, words, this@Day) }
        }
    }
}

/**
 * A page that was read and has nothing on it says so in one sentence. An empty copy of an earlier
 * day, shown without a connection, says nothing about the day that was [asked] for.
 */
private fun <T> PageState<T>.orNothing(asked: (T) -> Boolean, isNothing: (T) -> Boolean): PageState<T> {
    val read = value?.takeIf(isNothing) ?: return this
    return copy(value = null, problem = problem ?: Problem.Nothing.takeIf { reachable || asked(read) })
}

@Composable
private fun DayFigures(day: NutritionDay, today: String?, words: NutritionWords, context: PageContext) {
    val total = day.kcal
    when {
        // Asked first: the total can still be there for a moment after the food is excluded.
        day.state == FoodDay.EXCLUDED -> PartCard { Said(words.dayLabel(day.localDate, today), words.dayExcluded) }
        total != null -> Tile(words.dayLabel(day.localDate, today), words.kcal(total), detail = words.dayDetail(day, today), large = true)
        // The calories carry the date; without them it stands alone.
        else -> Dated(words.dayAlone(day, today))
    }
    day.macros?.let { MacroCard(it, words, logged = null) }
    if (day.meals.isNotEmpty()) FigureRows {
        day.meals.forEach { meal -> LoggedRow(words.meal(meal), words.foods(meal), meal.kcal?.let(words::kcal)) }
    }
    day.drinksMilliliters?.let { drunk ->
        FigureRows { LoggedRow(stringResource(R.string.nutrition_drinks), words.entries(day.drinks), words.drunk(drunk)) }
    }
    val title = stringResource(R.string.more_nutrition)
    // The website has no page for one day: the week that holds it is the nearest.
    AllFigures({ context.nav(AppRoute.Web(websiteOf(Span.DAYS_7, day.localDate.takeIf { it != today }), title)) })
}

/** The date of a page whose first figure does not have it. */
@Composable
private fun Dated(dates: String) = Text(dates, style = MaterialTheme.typography.titleMedium, color = colorResource(R.color.text_primary))

/** A name with a sentence under it, where a figure would have been. */
@Composable
private fun Said(label: String, sentence: String) {
    Text(label, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
    Text(sentence, Modifier.padding(top = dimensionResource(R.dimen.space_1)), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
}

/** The three as one bar in the website's tints, and what each is under it. */
@Composable
private fun MacroCard(macros: Macros, words: NutritionWords, logged: Int?) {
    val series = colorResource(R.color.chart_series)
    val card = colorResource(R.color.surface_card)
    if (macros.proteinShare + macros.carbsShare + macros.fatShare == 0) return PartCard {
        Text(words.withoutShares(macros), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
    }
    PartCard {
        ZoneBar(
            listOf(
                ZonePart(stringResource(R.string.nutrition_protein), macros.proteinShare.toDouble(), words.macro(macros.protein, macros.proteinShare), series),
                ZonePart(
                    stringResource(R.string.nutrition_carbs), macros.carbsShare.toDouble(), words.macro(macros.carbs, macros.carbsShare),
                    series.copy(alpha = CARBS_TINT).compositeOver(card),
                ),
                ZonePart(
                    stringResource(R.string.nutrition_fat), macros.fatShare.toDouble(), words.macro(macros.fat, macros.fatShare),
                    series.copy(alpha = FAT_TINT).compositeOver(card),
                ),
            ),
        )
        Caption(words.macros(macros, logged))
    }
}

@Composable
private fun Caption(text: String) {
    Text(
        text, Modifier.padding(top = dimensionResource(R.dimen.space_2)),
        style = MaterialTheme.typography.bodySmall, color = colorResource(R.color.text_muted),
    )
}

/** A meal with its foods, or the drinks with how many: what it is, what was in it, and how much. */
@Composable
private fun LoggedRow(name: String, detail: String, figure: FigureText?) {
    val bold = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold, color = colorResource(R.color.text_primary))
    // Large letters leave no room for a name and a value on one line.
    val under = LocalDensity.current.fontScale >= VALUE_UNDER_FROM
    Row(
        Modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) {}
            .heightIn(min = 56.dp)
            .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_2)),
        Arrangement.spacedBy(dimensionResource(R.dimen.space_3)),
        Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
            Text(detail, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            if (under && figure != null) Text(figure.toString(), style = bold)
        }
        if (!under && figure != null) Text(figure.toString(), style = bold)
    }
}

/** The [span] that ends on [end]. */
@Composable
private fun PageContext.Period(span: Span, end: String, today: String?, tooOld: @Composable () -> Unit) {
    val page = nutritionKey(span, end)
    val words = rememberNutritionWords()
    Figures(page, NutritionPeriod::parse, tooOld) { state ->
        fun nothing(period: NutritionPeriod) = period.isNothing && words.instead(period) == null && words.drinksInstead(period) == null
        val everLogged = state.value?.everLogged ?: true
        PageBody(state.orNothing({ it.header.to == end }, ::nothing), refresh(page), zone, nothing = words.nothing(everLogged, excluded = state.value?.todayExcluded == true)) {
            state.value?.takeUnless(::nothing)?.let { PeriodFigures(it, today, page, span, words, this@Period) }
        }
    }
}

@Composable
private fun PeriodFigures(period: NutritionPeriod, today: String?, page: PageKey, span: Span, words: NutritionWords, context: PageContext) {
    val open = { metric: String -> context.nav(AppRoute.Chart(page, metric, span)) }
    val title = stringResource(R.string.more_nutrition)
    Calories(period, today, words) { open("nutrition") }
    period.macros?.let { MacroCard(it, words, period.calories?.days) }
    words.drinksInstead(period)?.let { PartCard { Said(stringResource(R.string.nutrition_drinks_a_day), it) } }
    val drinks = period.drinks
    val drunk = drinks?.figure?.value
    val drunkToday = period.drinksToday
    val burned = period.burned
    if (drunk != null || drunkToday != null || burned != null) Tiles {
        if (drinks != null && drunk != null) {
            val chart = drinks.chart(stringResource(R.string.nutrition_drinks), zeroBased = true)
            // For somebody who logs drinks alone they are what the page is about.
            val alone = period.calories == null
            Tile(
                stringResource(R.string.nutrition_drinks_a_day), words.drunk(drunk), detail = words.onDays(drinks.days, period.header.daysSoFar),
                large = alone,
                onOpen = if (chart != null) ({ open("hydration") }) else null,
                picture = if (alone && chart != null) ({ DrinkBars(chart) }) else null,
            )
        // Next to an average today's drinks are left to the day itself, to keep the page short.
        } else if (drunkToday != null) Tile(stringResource(R.string.nutrition_drinks), words.drunk(drunkToday), detail = words.drunkSoFar(period.header.today, today))
        if (burned != null) Tile(stringResource(R.string.nutrition_burned), words.kcal(burned), detail = period.calories?.let { words.burned(it.days) })
    }
    AllFigures({ context.nav(AppRoute.Web(websiteOf(span, period.header.to.takeIf { words.dates(period.header, today) != null }), title)) })
}

@Composable
private fun DrinkBars(chart: ChartData) {
    Bars(chart, selected = null, 150.dp)
    ChartDates(chart.points.map { it.from to it.to })
}

/** The average with its days, or why there is none over the days there are. For somebody who only logs drinks it is the dates of a past period and no card. */
@Composable
private fun Calories(period: NutritionPeriod, today: String?, words: NutritionWords, onOpen: () -> Unit) {
    val label = words.periodLabel(period.header, today)
    val dates = words.dates(period.header, today)
    val instead = words.instead(period)
    val calories = period.calories
    val average = calories?.figure?.value
    val bars = period.bars
    val chart = calories?.chart(stringResource(R.string.nutrition_calories))
    val picture: (@Composable () -> Unit)? = if (bars.none { it.first.value != null }) null else ({
        val counted = bars.filter { it.second == BarKind.COUNTED }.map { it.first }
        val spoken = chart?.let { rememberPartText().chart.spoken(it.copy(points = counted)) } ?: words.spoken(period.header)
        CalorieBars(bars, spoken, 150.dp)
        ChartDates(bars.map { (point, _) -> point.from to point.to })
        words.caption(bars, today)?.let { Caption(it) }
    })
    if (calories != null && average != null) {
        Tile(label, words.kcal(average), detail = words.average(calories), large = true, onOpen = onOpen.takeIf { chart != null }, picture = picture)
    } else if (instead != null || picture != null) PartCard {
        Said(label, instead.orEmpty())
        picture?.let {
            Column(Modifier.padding(top = dimensionResource(R.dimen.space_4))) { it() }
        }
    } else if (dates != null) Dated(dates)
}

/** The calories or the drinks over time, large. */
@Composable
fun NutritionChart(route: AppRoute.Chart, context: PageContext) {
    var span by rememberSaveable { mutableStateOf(route.span) }
    val page = nutritionKey(span, route.source.path.substringAfter("anchor="))
    val drinks = route.metric == "hydration"
    val title = stringResource(if (drinks) R.string.nutrition_drinks else R.string.nutrition_calories)
    context.Figures(page, NutritionPeriod::parse) { state ->
        val data = state.value?.let { if (drinks) it.drinks else it.calories }?.chart(title)
        ChartScreen(
            title,
            PageState(data, state.fetchedAtMs, state.reachable, state.loading, state.problem ?: Problem.Nothing.takeIf { state.value != null && data == null }),
            span,
            onSpan = { span = it },
            onRefresh = context.refresh(page),
            onBack = context.back,
            // No route says a day of this page.
            onOpenDay = null,
            zone = context.zone,
            modifier = Modifier.statusBarsPadding(),
        )
    }
}

@Composable
private fun rememberNutritionWords(): NutritionWords {
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    return remember(resources, LocalConfiguration.current) {
        val ids = NUTRITION_STRING_IDS + GLANCE_STRING_IDS + CHART_STRING_IDS
        val strings = object : Strings {
            override fun has(key: String) = key in ids
            override fun get(key: String, args: Map<String, String>) =
                Strings.fill(resources.getString(checkNotNull(ids[key]) { "no string resource for $key" }), args)
        }
        NutritionWords(strings, glanceLocale(resources.getString(R.string.glance_locale)))
    }
}
