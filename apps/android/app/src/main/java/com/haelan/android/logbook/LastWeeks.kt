package com.haelan.android.logbook

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.PartCard

/** From this letter size on a name stands above its dots, not beside them. */
private const val NAME_ABOVE_FROM = 1.15f

private val DOT = 2.75.dp
private val BIG_DOT = 4.25.dp
private val NO_DOT = 1.dp

/** The last four weeks: a column for each day, today last, and a row for the moods and for each kind. */
@Composable
internal fun LastWeeks(overview: LogbookOverview, words: LogbookWords) = PartCard {
    Label(stringResource(R.string.logbook_weeks_title))
    val rows = overview.rows()
    if (rows.isEmpty()) {
        Text(words.nothing(overview), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
        return@PartCard
    }
    val above = LocalDensity.current.fontScale >= NAME_ABOVE_FROM
    Column(Modifier.padding(top = dimensionResource(R.dimen.space_2))) {
        for (row in rows) {
            val spoken = words.spoken(row)
            val said = Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken }
            if (above) Column(said.padding(vertical = 4.dp)) {
                Name(words.name(row))
                Dots(row, overview.days.size, Modifier.fillMaxWidth())
            } else Row(said.heightIn(min = 32.dp), verticalAlignment = Alignment.CenterVertically) {
                Name(words.name(row), Modifier.width(96.dp).padding(end = 4.dp))
                Dots(row, overview.days.size, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun Name(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_primary))

@Composable
private fun Dots(row: LogbookRow, days: Int, modifier: Modifier) {
    val accent = colorResource(R.color.accent)
    val none = colorResource(R.color.text_faint)
    Canvas(modifier.height(24.dp)) {
        fun x(at: Int) = (at + 0.5f) / days * size.width
        val room = size.height - 2 * BIG_DOT.toPx()
        val middle = size.height / 2
        val filled = row.dots.map { it.at }.toSet()
        for (at in 0 until days) {
            if (at !in filled && row.lines.none { at in it.days }) drawCircle(none, NO_DOT.toPx(), Offset(x(at), middle), alpha = 0.5f)
        }
        for (line in row.lines) {
            drawLine(accent, Offset(if (line.earlier) DOT.toPx() else x(line.days.first), middle), Offset(x(line.days.last), middle), 2 * DOT.toPx(), StrokeCap.Round)
        }
        for (dot in row.dots) {
            drawCircle(accent, (if (dot.big) BIG_DOT else DOT).toPx(), Offset(x(dot.at), BIG_DOT.toPx() + dot.depth * room))
        }
    }
}
