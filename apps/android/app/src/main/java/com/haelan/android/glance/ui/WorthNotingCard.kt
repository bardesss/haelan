package com.haelan.android.glance.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.format.WorthNotingLine

/**
 * What is worth noting about the day, above the cards: the web's strip as it is on a phone, a small
 * card with a row for each line. Not a [DashCard], which has a title and one link where this has a
 * label and a link per row. No colour says good or bad: the strip does not know which it is.
 *
 * Asked for only with something in [lines]; an ordinary day has no card at all.
 */
@Composable
internal fun WorthNotingCard(lines: List<WorthNotingLine>, onOpenPage: (path: String, title: String) -> Unit) {
    val colors = LocalGlanceColors.current
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = colors.surfaceCard, contentColor = colors.textPrimary),
    ) {
        Column(Modifier.padding(top = 16.dp, bottom = 8.dp)) {
            CardLabel(
                stringResource(R.string.glance_worth_noting_label),
                Modifier.padding(start = 16.dp, end = 16.dp, bottom = 4.dp).semantics { heading() },
            )
            lines.forEachIndexed { i, line ->
                if (i > 0) HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)
                NotingRow(line, onOpenPage)
            }
        }
    }
}

/**
 * One line, the whole row its link: the press runs to the card's edges, and a screen reader hears
 * the name, the value and the note as one button. The chevron says nothing of its own.
 */
@Composable
private fun NotingRow(line: WorthNotingLine, onOpenPage: (path: String, title: String) -> Unit) {
    val colors = LocalGlanceColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { onOpenPage(line.path, line.pageTitle) }
            .heightIn(min = 48.dp)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                buildAnnotatedString {
                    append(line.name)
                    append(" ")
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(line.value) }
                },
                style = MaterialTheme.typography.bodyLarge,
            )
            // A weigh-in can be news without a reason to give: then no empty line under it.
            if (line.note.isNotEmpty()) Text(line.note, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
        }
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, tint = colors.textMuted)
    }
}
