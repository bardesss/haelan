package com.haelan.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.IntrinsicMeasurable
import androidx.compose.ui.layout.IntrinsicMeasureScope
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.layout.MeasureResult
import androidx.compose.ui.layout.MeasureScope
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.format.FigureText

// Everything here takes its colours from the tokens and never from the Material scheme, which can
// follow the wallpaper.

/** The colour of a verdict: green or red only where the server judged, the text's own colour otherwise. */
@Composable
internal fun judgedColor(judged: GlanceJudgement?, otherwise: Color = colorResource(R.color.text_primary)): Color = when (judged) {
    GlanceJudgement.BETTER -> colorResource(R.color.positive)
    GlanceJudgement.WORSE -> colorResource(R.color.negative)
    null -> otherwise
}

/** The card every part of a page stands on. With [onOpen] the whole card is one button. */
@Composable
fun PartCard(modifier: Modifier = Modifier, onOpen: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(dimensionResource(R.dimen.space_6)))
            .background(colorResource(R.color.surface_card))
            .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
            .padding(dimensionResource(R.dimen.space_4)),
        content = content,
    )
}

/**
 * A figure with its name above it and, below it, one short line: a verdict in the colour of
 * [judged], or anything else worth a few words. [large] is for the one figure a page is about, [small]
 * for three beside each other.
 */
@Composable
fun Figure(
    label: String,
    figure: FigureText,
    modifier: Modifier = Modifier,
    detail: String? = null,
    judged: GlanceJudgement? = null,
    large: Boolean = false,
    small: Boolean = false,
) {
    val type = MaterialTheme.typography
    Column(modifier) {
        Text(label, style = type.bodyMedium, color = colorResource(R.color.text_muted))
        val unit = SpanStyle(
            color = colorResource(R.color.text_faint),
            fontWeight = FontWeight.Normal,
            fontSize = (if (large) type.titleMedium else type.bodyMedium).fontSize,
            letterSpacing = type.bodyMedium.letterSpacing,
        )
        Text(
            buildAnnotatedString {
                append(figure.number)
                if (figure.unit.isNotEmpty()) withStyle(unit) { append("\u00a0${figure.unit}") }
            },
            style = (if (large) type.displayMedium else if (small) type.titleLarge else type.headlineMedium).copy(fontWeight = FontWeight.Bold),
            color = colorResource(R.color.text_primary),
        )
        if (detail != null) {
            Text(
                detail,
                style = if (large) type.bodyLarge else type.bodyMedium,
                color = judgedColor(judged, colorResource(if (large) R.color.text_primary else R.color.text_muted)),
            )
        }
    }
}

/**
 * A card about one figure. [picture] stands under it, [aside] beside it, or under it when the
 * letters leave no room; an [aside] that draws nothing takes no room. Neither may be built on BoxWithConstraints or a lazy list: [Tiles] asks a
 * tile how tall it wants to be, and those cannot answer.
 */
@Composable
fun Tile(
    label: String,
    figure: FigureText,
    modifier: Modifier = Modifier,
    detail: String? = null,
    judged: GlanceJudgement? = null,
    large: Boolean = false,
    small: Boolean = false,
    onOpen: (() -> Unit)? = null,
    aside: (@Composable () -> Unit)? = null,
    picture: (@Composable () -> Unit)? = null,
) {
    PartCard(modifier.semantics(mergeDescendants = true) {}, onOpen) {
        if (aside == null) {
            Figure(label, figure, Modifier, detail, judged, large, small)
        } else {
            BesideOrUnder {
                Figure(label, figure, Modifier, detail, judged, large, small)
                aside()
            }
        }
        if (picture != null) {
            Column(Modifier.padding(top = dimensionResource(R.dimen.space_3))) { picture() }
        }
    }
}

/** Two things at the two ends of one line, or the second under the first when they do not fit. */
@Composable
private fun BesideOrUnder(content: @Composable () -> Unit) {
    val gap = dimensionResource(R.dimen.space_3)
    Layout(content, Modifier.fillMaxWidth(), remember(gap) { BesideOrUnderPolicy(gap) })
}

/** Says itself how wide and how tall it can be: [Tiles] asks that for endless room, which [measure] cannot work with. */
private class BesideOrUnderPolicy(private val gap: Dp) : MeasurePolicy {

    override fun IntrinsicMeasureScope.minIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int): Int =
        measurables.maxOf { it.minIntrinsicWidth(height) }

    override fun IntrinsicMeasureScope.maxIntrinsicWidth(measurables: List<IntrinsicMeasurable>, height: Int): Int =
        measurables.sumOf { it.maxIntrinsicWidth(height) } + gap.roundToPx() * (measurables.size - 1)

    override fun IntrinsicMeasureScope.minIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int =
        tall(measurables, width) { minIntrinsicHeight(it) }

    override fun IntrinsicMeasureScope.maxIntrinsicHeight(measurables: List<IntrinsicMeasurable>, width: Int): Int =
        tall(measurables, width) { maxIntrinsicHeight(it) }

    private fun IntrinsicMeasureScope.tall(measurables: List<IntrinsicMeasurable>, width: Int, height: IntrinsicMeasurable.(Int) -> Int): Int {
        val first = measurables.first()
        val second = measurables.getOrNull(1) ?: return first.height(width)
        val space = gap.roundToPx()
        val asideWidth = second.maxIntrinsicWidth(Constraints.Infinity).coerceAtMost(width)
        val endless = width == Constraints.Infinity
        val beside = endless || first.maxIntrinsicWidth(Constraints.Infinity) + space + asideWidth <= width
        val end = second.height(asideWidth)
        return if (beside) maxOf(first.height(if (endless) width else width - space - asideWidth), end) else first.height(width) + space + end
    }

    override fun MeasureScope.measure(measurables: List<Measurable>, constraints: Constraints): MeasureResult {
        val first = measurables.first()
        val width = constraints.maxWidth
        val second = measurables.getOrNull(1)
            ?: return first.measure(Constraints(maxWidth = width)).let { layout(width, it.height) { it.placeRelative(0, 0) } }
        val space = gap.roundToPx()
        val asideWidth = second.maxIntrinsicWidth(Constraints.Infinity).coerceAtMost(width)
        val beside = first.maxIntrinsicWidth(Constraints.Infinity) + space + asideWidth <= width
        val end = second.measure(Constraints(maxWidth = asideWidth))
        val start = first.measure(Constraints(maxWidth = if (beside) width - space - asideWidth else width))
        if (!beside) {
            return layout(width, start.height + space + end.height) {
                start.placeRelative(0, 0)
                end.placeRelative(0, start.height + space)
            }
        }
        val height = maxOf(start.height, end.height)
        return layout(width, height) {
            start.placeRelative(0, Alignment.CenterVertically.align(start.height, height))
            end.placeRelative(width - end.width, Alignment.CenterVertically.align(end.height, height))
        }
    }
}

/** From this letter size on, tiles always stand under each other. */
private const val STACK_FROM = 1.6f

/**
 * Tiles beside each other, equally wide and equally tall. They stand under each other at the largest
 * letter sizes, and at any size when a word or a figure does not fit in its share.
 */
@Composable
fun Tiles(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val gap = dimensionResource(R.dimen.space_3)
    val largeLetters = LocalDensity.current.fontScale >= STACK_FROM
    Layout(content, modifier.fillMaxWidth()) { tiles, constraints ->
        val space = gap.roundToPx()
        val width = constraints.maxWidth
        val share = if (tiles.isEmpty()) width else (width - space * (tiles.size - 1)) / tiles.size
        val under = largeLetters || tiles.any { it.minIntrinsicWidth(Constraints.Infinity) > share }
        if (under) {
            val placed = tiles.map { it.measure(Constraints.fixedWidth(width)) }
            layout(width, placed.sumOf { it.height } + space * (placed.size - 1).coerceAtLeast(0)) {
                var y = 0
                placed.forEach {
                    it.placeRelative(0, y)
                    y += it.height + space
                }
            }
        } else {
            val height = tiles.maxOfOrNull { it.maxIntrinsicHeight(share) } ?: 0
            val placed = tiles.map { it.measure(Constraints.fixed(share, height)) }
            layout(width, height) { placed.forEachIndexed { index, tile -> tile.placeRelative(index * (share + space), 0) } }
        }
    }
}
