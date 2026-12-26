package com.haelan.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.geometry.zoneParts

/** One part of a [ZoneBar], a heart rate zone or a macro: how much of the bar is its, what it is called, and its amount in words. */
data class ZonePart(val name: String, val amount: Double, val text: String, val color: Color)

/**
 * The time in each heart rate zone, or each macro, as one bar, and what each part is under it. A part without an amount
 * is named and has no part. The names go on to a next line when the letters leave no room.
 */
@Composable
fun ZoneBar(parts: List<ZonePart>, modifier: Modifier = Modifier) {
    val gap = dimensionResource(R.dimen.space_1)
    Column(modifier, Arrangement.spacedBy(dimensionResource(R.dimen.space_3))) {
        // The words under it say the same, so a screen reader passes over it.
        Canvas(Modifier.fillMaxWidth().height(dimensionResource(R.dimen.space_5))) {
            val round = CornerRadius(gap.toPx())
            zoneParts(parts.map { it.amount }, size.width, gap.toPx(), least = 6.dp.toPx()).forEachIndexed { index, at ->
                if (at != null) drawRoundRect(parts[index].color, Offset(at.start, 0f), Size(at.endInclusive - at.start, size.height), round)
            }
        }
        FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.spacedBy(dimensionResource(R.dimen.space_2))) {
            parts.forEach { part ->
                Column(Modifier.padding(end = dimensionResource(R.dimen.space_3)).semantics(mergeDescendants = true) {}) {
                    Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(10.dp).background(part.color, CircleShape))
                        Text(part.name, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
                    }
                    Text(
                        part.text,
                        style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold),
                        color = colorResource(R.color.text_primary),
                    )
                }
            }
        }
    }
}
