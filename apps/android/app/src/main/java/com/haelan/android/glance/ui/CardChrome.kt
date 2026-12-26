package com.haelan.android.glance.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// The chrome every glance card wears, the web's cardShared.tsx: a card, a head row with its title,
// a muted span beside it and a link to the page that says the rest, then the card's own content.

/**
 * A card's link: its words, the web path it opens, and the title the opened page's top bar shows
 * (the card's own heading, as the card shows it; the web app never titles its pages).
 */
data class CardLink(val text: String, val path: String, val pageTitle: String)

/**
 * A glance card. The card is painted with the token card surface rather than the Material one:
 * the data drawn on it (a strip dot's rim, a gauge marker's ring) is ringed in that colour, and on a
 * wallpaper-tinted card the rings would show.
 */
@Composable
internal fun DashCard(
    title: String,
    subtitle: String?,
    link: CardLink?,
    onOpenPage: (path: String, title: String) -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalGlanceColors.current
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = colors.surfaceCard, contentColor = colors.textPrimary),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            HeadRow {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(title) }
                        if (subtitle != null) {
                            append(" ")
                            withStyle(SpanStyle(color = colors.textMuted, fontWeight = FontWeight.SemiBold)) { append(subtitle) }
                        }
                    },
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.semantics { heading() },
                )
                if (link != null) {
                    TextButton(onClick = { onOpenPage(link.path, link.pageTitle) }) { Text(link.text) }
                }
            }
            content()
        }
    }
}

/** What a text or icon button keeps free beside its words or symbol, Material's own. */
private val BUTTON_INSET = 12.dp

/**
 * [content] is a title and, where there is one, its button or buttons: those at the far end, both
 * centred on one line. Large letters can leave the title so little room that a word would break, or
 * that it runs down the card in a narrow column. The buttons go under the title when a word does not
 * fit beside them, or when the head is shorter that way, starting where the title does. A title that
 * is to stay on [oneLine] has them under it as soon as it does not fit beside them.
 */
@Composable
internal fun HeadRow(modifier: Modifier = Modifier, oneLine: Boolean = false, content: @Composable () -> Unit) {
    Layout(content, modifier.fillMaxWidth()) { measurables, constraints ->
        val width = constraints.maxWidth
        val title = measurables[0]
        val button = measurables.getOrNull(1)?.measure(constraints.copy(minWidth = 0, minHeight = 0))
        val beside = (width - (button?.width ?: 0)).coerceAtLeast(0)
        val under = button != null && (
            (if (oneLine) title.maxIntrinsicWidth(Constraints.Infinity) else title.minIntrinsicWidth(Constraints.Infinity)) > beside ||
                title.minIntrinsicHeight(width) + button.height < title.minIntrinsicHeight(beside)
            )
        val words = title.measure(Constraints.fixedWidth(if (under) width else beside))
        if (under) {
            layout(width, words.height + (button?.height ?: 0)) {
                words.placeRelative(0, 0)
                button?.placeRelative(-BUTTON_INSET.roundToPx(), words.height)
            }
        } else {
            val height = maxOf(words.height, button?.height ?: 0)
            layout(width, height) {
                words.placeRelative(0, Alignment.CenterVertically.align(words.height, height))
                button?.placeRelative(beside, Alignment.CenterVertically.align(button.height, height))
            }
        }
    }
}

/** How [CardLabel] is set, for whoever has to know its size before it is drawn. */
@Composable
internal fun cardLabelStyle(): TextStyle = MaterialTheme.typography.labelSmall.copy(letterSpacing = 1.2.sp)

/** A small upper-case label over a figure or a chart ("STEPS"), as the web's `.label`. */
@Composable
internal fun CardLabel(text: String, modifier: Modifier = Modifier, textAlign: TextAlign? = null, hyphens: Hyphens = Hyphens.Unspecified) {
    Text(
        text.uppercase(),
        style = cardLabelStyle().copy(hyphens = hyphens),
        color = LocalGlanceColors.current.textMuted,
        modifier = modifier,
        textAlign = textAlign,
    )
}

/** The faint line under a strip ("last 7 nights"), as the web's `.dash-caption`. */
@Composable
internal fun Caption(text: String, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.labelSmall, color = LocalGlanceColors.current.textFaint, modifier = modifier)
}
