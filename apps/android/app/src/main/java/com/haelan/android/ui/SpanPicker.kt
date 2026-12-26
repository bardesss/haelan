package com.haelan.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import com.haelan.android.R
import com.haelan.android.app.Span

/** What a span is called. A single day has the name the page gives it. */
@Composable
internal fun spanName(span: Span, first: String): String = when (span) {
    Span.DAY -> first
    Span.DAYS_7 -> stringResource(R.string.chart_span_7_days)
    Span.DAYS_30 -> stringResource(R.string.chart_span_30_days)
    Span.DAYS_90 -> stringResource(R.string.chart_span_90_days)
    Span.MONTHS_12 -> stringResource(R.string.chart_span_12_months)
}

/** Which span a page shows. [first] is what the page calls a single day, "Night" on Sleep. */
@Composable
fun SpanPicker(spans: List<Span>, first: String, chosen: Span, onChoose: (Span) -> Unit, modifier: Modifier = Modifier) =
    ChoicePicker(spans, { spanName(it, first) }, chosen, onChoose, modifier)

/**
 * One of a few, each by its [name]. The choices are equally wide; larger letters take their own
 * widths, and two lines when one is too short.
 */
@Composable
fun <T> ChoicePicker(choices: List<T>, name: @Composable (T) -> String, chosen: T, onChoose: (T) -> Unit, modifier: Modifier = Modifier) {
    val round = RoundedCornerShape(dimensionResource(R.dimen.space_6))
    val chip = colorResource(if (isSystemInDarkTheme()) R.color.border_subtle else R.color.surface_card)
    Layout(
        content = {
            choices.forEach { choice ->
                val on = choice == chosen
                Box(
                    Modifier
                        .clip(round)
                        .selectable(on, role = Role.Tab) { if (!on) onChoose(choice) }
                        .heightIn(min = dimensionResource(R.dimen.space_8))
                        .padding(dimensionResource(R.dimen.space_1)),
                    propagateMinConstraints = true,
                ) {
                    Box(
                        Modifier.fillMaxWidth().then(if (on) Modifier.background(chip, round) else Modifier).padding(horizontal = dimensionResource(R.dimen.space_1)),
                        Alignment.Center,
                    ) {
                        Text(
                            name(choice),
                            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (on) FontWeight.Bold else FontWeight.Normal),
                            color = colorResource(if (on) R.color.text_primary else R.color.text_muted),
                            textAlign = TextAlign.Center,
                            maxLines = 1,
                        )
                    }
                }
            }
        },
        modifier = modifier.fillMaxWidth().clip(round).background(colorResource(R.color.surface_inset)).selectableGroup(),
    ) { boxes, constraints ->
        val width = constraints.maxWidth
        val wanted = boxes.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val rows: List<List<Int>> = when {
            wanted.sum() <= width -> listOf(boxes.indices.toList())
            else -> boxes.indices.chunked((boxes.size + 1) / 2)
        }
        val widths = IntArray(boxes.size)
        rows.forEach { row ->
            val share = width / row.size
            val spare = (width - row.sumOf { wanted[it] }).coerceAtLeast(0) / row.size
            val equal = row.all { wanted[it] <= share }
            row.forEach { widths[it] = if (equal) share else wanted[it] + spare }
        }
        val placed = boxes.mapIndexed { index, box -> box.measure(Constraints.fixedWidth(widths[index])) }
        val heights = rows.map { row -> row.maxOf { placed[it].height } }
        layout(width, heights.sum()) {
            var y = 0
            rows.forEachIndexed { line, row ->
                var x = 0
                row.forEach { index ->
                    placed[index].placeRelative(x, y)
                    x += widths[index]
                }
                y += heights[line]
            }
        }
    }
}
