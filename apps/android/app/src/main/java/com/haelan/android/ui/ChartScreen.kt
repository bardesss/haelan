package com.haelan.android.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.pages.PageState
import com.haelan.android.ui.geometry.ChartData
import java.time.ZoneId

/** The spans the large chart offers. */
val CHART_SPANS: List<Span> = listOf(Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/** The span the large chart opens on from a page that shows [span]: the 7 days up to it from a day. */
fun chartSpan(span: Span): Span = if (span == Span.DAY) Span.DAYS_7 else span

/**
 * One chart, large. A finger on it reads each day; under it the average and the highest and lowest
 * reading, and a button to the day that is read. [state] is the page's own `period` answer over
 * [span]; [onSpan] asks for another. [onOpenDay] gets the date of a reading of one day: a week has
 * no page to open. The button says "night" for a figure of sleep, unless the page it opens calls it
 * otherwise: [open]. A page with other spans than [CHART_SPANS] gives its own [spans].
 */
@Composable
fun ChartScreen(
    title: String,
    state: PageState<ChartData>,
    span: Span,
    onSpan: (Span) -> Unit,
    onRefresh: () -> Unit,
    onBack: () -> Unit,
    onOpenDay: ((String) -> Unit)?,
    zone: ZoneId,
    modifier: Modifier = Modifier,
    spans: List<Span> = CHART_SPANS,
    open: String? = null,
) {
    PageScaffold(
        title, tab = false, state, onRefresh, onBack, onLog = null, zone, modifier,
        above = { SpanPicker(spans, first = "", span, onSpan) },
    ) {
        state.value?.let { ChartReading(it, onOpenDay, open) }
    }
}

/** What stands under the title of a [ChartScreen]. */
@Composable
fun ChartReading(data: ChartData, onOpenDay: ((String) -> Unit)?, open: String? = null) {
    val words = rememberPartText().chart
    val last = data.points.indexOfLast { it.value != null }
    // Another period, or another figure, starts on its own last reading. It is the date that is kept:
    // the app may come back a day later, when every reading has moved one place.
    var chosen by rememberSaveable(data.metric, data.points.firstOrNull()?.from, data.points.size) { mutableStateOf<String?>(null) }
    val selected = data.points.indexOfFirst { it.from == chosen && it.value != null }.takeIf { it >= 0 } ?: last
    val point = data.points.getOrNull(selected)
    val figure = if (point == null) null else words.figure(data, point)
    if (point == null || figure == null) return Sentence(stringResource(R.string.page_nothing))
    PartCard {
        Figure(words.date(point), figure, detail = words.verdict(point, data.unit), judged = point.judged, large = true)
        Column(Modifier.padding(top = dimensionResource(R.dimen.space_5))) {
            LineChart(data, selected, 230.dp) { chosen = data.points[it].from }
            ChartDates(data.points.map { it.from to it.to })
        }
    }
    val (highest, lowest) = words.extremes(data)
    Tiles {
        data.average?.let { Tile(words.average, words.figure(data, it), small = true) }
        words.highest(data)?.let { Tile(highest, it, small = true) }
        words.lowest(data)?.let { Tile(lowest, it, small = true) }
    }
    if (onOpenDay != null && point.from == point.to) WideButton(open ?: words.open(data)) { onOpenDay(point.from) }
}
