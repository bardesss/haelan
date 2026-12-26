package com.haelan.android.weight

import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.webPathOf
import com.haelan.android.app.webRangeOf
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.ui.ChartScreen
import com.haelan.android.ui.ChoicePicker
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.Sentence
import com.haelan.android.ui.Tile
import com.haelan.android.ui.Tiles
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.rememberPartText
import com.haelan.android.ui.spanName
import kotlinx.coroutines.launch
import org.json.JSONObject

private val SPANS = listOf(Span.DAYS_30, Span.DAYS_90, Span.MONTHS_12)

/** Weight: the smoothed weight and where it is going, its weigh-ins, and what it is made of. */
@Composable
fun WeightScreen(context: PageContext) {
    // A server from before these periods has the website's page, which brings its own title.
    var tooOld by remember { mutableStateOf(false) }
    if (tooOld) return context.website()
    val leave: @Composable () -> Unit = { LaunchedEffect(Unit) { tooOld = true } }

    // Null is All. Held here, so learning which day it is does not undo a choice.
    val chosen = rememberSaveable { mutableStateOf<Span?>(Span.DAYS_30) }
    val today = context.today
    if (today != null) return Weight(context, today, chosen, leave)
    // Opened before the app has learned which day it is, so the page asks.
    context.Figures(PageKey.GLANCE, { JSONObject(it).getString("today") }, leave) { state ->
        val named = state.value
        if (named != null) Weight(context, named, chosen, leave)
        else PageFrame(
            stringResource(R.string.more_weight), tab = false, context.back, onLog = null, Modifier.statusBarsPadding(),
        ) { PageBody(state, refreshOf(context, PageKey.GLANCE), context.zone) {} }
    }
}

@Composable
private fun Weight(context: PageContext, today: String, chosen: MutableState<Span?>, tooOld: @Composable () -> Unit) {
    val words = rememberWeightWords()
    var span by chosen
    // Every answer has the months of all years. All takes them from the longest one, so the figures
    // beside them do not depend on what was looked at before.
    val asked = span ?: Span.MONTHS_12
    val title = stringResource(R.string.more_weight)
    PageFrame(
        title, tab = false, context.back, onLog = null, Modifier.statusBarsPadding(),
        above = {
            ChoicePicker(SPANS + null, { it?.let { spanName(it, first = "") } ?: words.all }, span, { span = it })
        },
    ) {
        val key = weightKey(asked, today)
        context.Figures(key, WeightPage::parse, tooOld) { state ->
            PageBody(state, refreshOf(context, key), context.zone, nothing = words.emptyTitle) {
                val page = state.value ?: return@PageBody
                if (!page.measured) return@PageBody Empty(words)
                val path = webPathOf(AppRoute.Weight)
                WeightFigures(
                    page, span, words,
                    onChart = { context.nav(AppRoute.Chart(key, it, asked)) },
                    onWeighIns = { context.nav(AppRoute.Web(path, title)) },
                    onAll = { context.nav(AppRoute.Web(span?.let { "$path?range=${webRangeOf(it)}" } ?: path, title)) },
                )
            }
        }
    }
}

/** What stands on the page, for [span] or, without one, for all years. */
@Composable
private fun WeightFigures(
    page: WeightPage,
    span: Span?,
    words: WeightWords,
    onChart: (String) -> Unit,
    onWeighIns: () -> Unit,
    onAll: () -> Unit,
) {
    val lead = words.lead(page, span)
    if (lead != null) {
        val title = stringResource(R.string.more_weight)
        val chart = remember(page, span) { weightChart(page, all = span == null) }
        Tile(
            lead.label, lead.figure, detail = lead.detail ?: if (chart?.months == true) words.monthly else null, large = true,
            onOpen = if (page.weight == null) null else ({ onChart(page.weight.metric) }),
            picture = if (chart == null) null else ({
                WeighInChart(chart, title)
                WeighInDates(chart)
            }),
        )
    }
    val parts = words.parts(page, span)
    if (lead == null && parts.isEmpty()) Sentence(span?.let(words::none) ?: words.emptyTitle)
    parts.chunked(2).forEach { pair ->
        Tiles {
            pair.forEach { part -> Tile(part.label, part.figure, detail = part.detail, onOpen = { onChart(part.metric) }) }
        }
    }
    page.last?.let { last -> FigureRows { FigureRow(words.weighIns, words.kilograms(last.value), onOpen = onWeighIns) } }
    FigureRows { FigureRow(stringResource(R.string.page_all_figures), FigureText(""), onOpen = onAll) }
}

/** The page of somebody whose weight never came in: that there is none, and what fills it. */
@Composable
private fun Empty(words: WeightWords) {
    Text(
        words.emptyTitle,
        Modifier.fillMaxWidth(),
        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
        color = colorResource(R.color.text_primary),
        textAlign = TextAlign.Center,
    )
    Sentence(words.emptyDetail)
}

/** The weight or one part of it, large: every weigh-in under a finger. */
@Composable
fun WeightChartScreen(route: AppRoute.Chart, context: PageContext) {
    val title = rememberWeightWords().part(route.metric) ?: stringResource(R.string.more_weight)
    var span by rememberSaveable { mutableStateOf(route.span) }
    val key = weightKey(span, context.today ?: todayOf(route.source))
    context.Figures(key, WeightPage::parse) { state ->
        val chart = remember(state.value, title) { state.value?.figure(route.metric)?.let { chartOf(it, title) } }
        ChartScreen(
            title,
            // An answer without this figure has nothing to draw, which is not a page still to come.
            PageState(chart, state.fetchedAtMs, state.reachable, state.loading, if (state.value != null && chart == null) PageState.Problem.Nothing else state.problem),
            span, { span = it }, refreshOf(context, key), context.back,
            // No page of a day shows its weigh-in.
            onOpenDay = null,
            context.zone, Modifier.statusBarsPadding(), SPANS,
        )
    }
}

@Composable
private fun refreshOf(context: PageContext, key: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { scope.launch { context.loader.refresh(key) } }
}

@Composable
private fun rememberWeightWords(): WeightWords {
    val resources = LocalResources.current
    val text = rememberPartText()
    return remember(resources, text) {
        val strings = object : Strings {
            override fun has(key: String) = key in WEIGHT_STRING_IDS
            override fun get(key: String, args: Map<String, String>) = Strings.fill(resources.getString(WEIGHT_STRING_IDS.getValue(key)), args)
        }
        WeightWords(strings, text.words, text.locale)
    }
}
