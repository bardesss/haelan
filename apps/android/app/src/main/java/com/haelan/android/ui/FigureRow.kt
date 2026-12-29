package com.haelan.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.format.FigureText

/** What a [RangeBar] draws and says. */
data class RangeValues(val value: Double?, val low: Double?, val high: Double?, val judged: GlanceJudgement?, val spoken: String)

private enum class RowPart { LABEL, BAR, VALUE, ARROW }

// Values shorter than this keep the bars of the rows under each other in one line.
private val VALUE_WIDTH = 84.dp
private val ROW_HEIGHT = 50.dp

/** What the + of a page takes, with the space beside or under it. */
internal val LOG_ROOM = 72.dp

/**
 * One figure on one line: its name, its usual range, its value and, when there is more behind it, an
 * arrow. When the letters leave no room for that the name has a line of its own above the rest, and
 * the value one of its own below the bar if those two do not fit either.
 * Belongs in [FigureRows].
 */
@Composable
fun FigureRow(label: String, figure: FigureText, range: RangeValues? = null, onOpen: (() -> Unit)? = null) {
    val gap = dimensionResource(R.dimen.space_3)
    val pad = dimensionResource(R.dimen.space_2)
    Layout(
        content = {
            Text(label, Modifier.layoutId(RowPart.LABEL), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
            if (range != null) RangeBar(range.value, range.low, range.high, range.judged, range.spoken, Modifier.layoutId(RowPart.BAR))
            Text(
                figure.toString(), Modifier.layoutId(RowPart.VALUE),
                style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold), color = colorResource(R.color.text_primary),
            )
            if (onOpen != null) Arrow(Modifier.layoutId(RowPart.ARROW))
        },
        modifier = Modifier
            .fillMaxWidth()
            .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier.semantics(mergeDescendants = true) {})
            .padding(horizontal = dimensionResource(R.dimen.space_4)),
    ) { parts, constraints ->
        val space = gap.roundToPx()
        val inset = pad.roundToPx()
        val width = constraints.maxWidth
        val loose = Constraints(maxWidth = width)
        val arrow = parts.firstOrNull { it.layoutId == RowPart.ARROW }?.measure(loose)
        val room = width - (arrow?.let { it.width + inset } ?: 0)
        val bar = parts.firstOrNull { it.layoutId == RowPart.BAR }?.measure(loose)
        val value = parts.first { it.layoutId == RowPart.VALUE }.measure(Constraints(maxWidth = room))
        val name = parts.first { it.layoutId == RowPart.LABEL }
        val barRoom = bar?.let { it.width + space } ?: 0
        val nameRoom = room - space - barRoom - value.width
        fun middle(height: Int, of: Int) = Alignment.CenterVertically.align(height, of)
        if (name.maxIntrinsicWidth(Constraints.Infinity) <= nameRoom) {
            val words = name.measure(Constraints(maxWidth = nameRoom))
            val height = maxOf(ROW_HEIGHT.roundToPx(), words.height + inset * 2, value.height + inset * 2)
            layout(width, height) {
                words.placeRelative(0, middle(words.height, height))
                value.placeRelative(room - value.width, middle(value.height, height))
                // Where the bars of the other rows are, unless this name is too long for that.
                val column = room - maxOf(value.width, VALUE_WIDTH.roundToPx()) - barRoom
                bar?.placeRelative(maxOf(column, words.width + space).coerceAtMost(room - value.width - barRoom), middle(bar.height, height))
                arrow?.placeRelative(width - arrow.width, middle(arrow.height, height))
            }
        } else {
            val words = name.measure(Constraints(maxWidth = room))
            val under = barRoom + value.width > room
            val barLine = if (under) (bar?.height ?: 0) + inset else 0
            val second = when {
                // A row that only opens something has nothing to put under its name.
                bar == null && figure.toString().isEmpty() -> 0
                under -> value.height
                else -> maxOf(value.height, bar?.height ?: 0)
            }
            val height = words.height + barLine + second + inset * 2
            layout(width, height) {
                words.placeRelative(0, inset)
                bar?.placeRelative(0, inset + words.height + if (under) inset / 2 else middle(bar.height, second))
                value.placeRelative(if (under) 0 else room - value.width, inset + words.height + barLine + middle(value.height, second))
                arrow?.placeRelative(width - arrow.width, middle(arrow.height, height))
            }
        }
    }
}

/** From this letter size on, a [ValueRow] has its value under its words. */
private const val VALUE_UNDER_FROM = 1.3f

/**
 * A row of more than one line of [words], with its [value] at the end, or under the words at large
 * letters, which leave no room for both beside each other. [modifier] has its height, its room and
 * what a press does. Belongs in [FigureRows], or in a [PartCard] with a heading.
 */
@Composable
fun ValueRow(
    value: String?,
    modifier: Modifier = Modifier,
    leading: @Composable () -> Unit = {},
    trailing: @Composable () -> Unit = {},
    words: @Composable ColumnScope.() -> Unit,
) {
    val under = LocalDensity.current.fontScale >= VALUE_UNDER_FROM
    val figure = @Composable {
        if (value != null) Text(value, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold), color = colorResource(R.color.text_primary))
    }
    Row(modifier.fillMaxWidth(), Arrangement.spacedBy(dimensionResource(R.dimen.space_3)), Alignment.CenterVertically) {
        leading()
        Column(Modifier.weight(1f)) {
            words()
            if (under) figure()
        }
        if (!under) figure()
        trailing()
    }
}

/** A card of [FigureRow]s with a thin line between each two. */
@Composable
fun FigureRows(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val line = colorResource(R.color.border_subtle)
    val inset = dimensionResource(R.dimen.space_4)
    var tops by remember { mutableStateOf(emptyList<Int>()) }
    Layout(
        content,
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(dimensionResource(R.dimen.space_6)))
            .background(colorResource(R.color.surface_card))
            .drawWithContent {
                drawContent()
                tops.drop(1).forEach { drawLine(line, Offset(inset.toPx(), it.toFloat()), Offset(size.width - inset.toPx(), it.toFloat()), 1.dp.toPx()) }
            },
    ) { rows, constraints ->
        val placed = rows.map { it.measure(Constraints.fixedWidth(constraints.maxWidth)) }
        val starts = placed.runningFold(0) { y, row -> y + row.height }
        layout(constraints.maxWidth, starts.last()) {
            tops = starts.dropLast(1)
            placed.forEachIndexed { index, row -> row.placeRelative(0, starts[index]) }
        }
    }
}

/**
 * The last row of a page, to the website's page with all its figures. On a page with a + it stops
 * short of the end, so that stands beside it.
 */
@Composable
fun AllFigures(onOpen: () -> Unit, text: String = stringResource(R.string.page_all_figures)) {
    FigureRows(Modifier.padding(end = if (LocalHasLog.current) LOG_ROOM else 0.dp)) {
        FigureRow(text, FigureText(""), onOpen = onOpen)
    }
}

/** At the end of a row that opens something. */
@Composable
internal fun Arrow(modifier: Modifier = Modifier) {
    Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, modifier.size(18.dp), tint = colorResource(R.color.text_faint))
}
