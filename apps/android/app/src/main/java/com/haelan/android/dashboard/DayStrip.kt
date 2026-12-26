package com.haelan.android.dashboard

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.format.GlanceFormat
import java.time.LocalDate
import java.util.Locale

/** Seven dates side by side have no room to grow in past this, and each is said aloud in full. */
private const val STRIP_LETTERS = 1.4f

/** The week of days [shown] is in, each a button to that day. */
@Composable
internal fun DayStrip(shown: String, today: String, locale: Locale, onDay: (String) -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(STRIP_LETTERS))) {
        Row(Modifier.fillMaxWidth().selectableGroup()) {
            stripOf(shown, today).forEach { day -> StripDay(day, day == shown, locale, Modifier.weight(1f)) { onDay(day) } }
        }
    }
}

@Composable
private fun StripDay(day: String, chosen: Boolean, locale: Locale, modifier: Modifier, onOpen: () -> Unit) {
    val date = LocalDate.parse(day)
    val spoken = GlanceFormat.longDate(day, locale)
    Column(
        modifier.selectable(chosen, role = Role.Tab, onClick = onOpen).heightIn(min = 64.dp).padding(vertical = 4.dp)
            .clearAndSetSemantics { contentDescription = spoken },
        Arrangement.spacedBy(2.dp),
        Alignment.CenterHorizontally,
    ) {
        Text(
            GlanceFormat.weekdays(locale)[date.dayOfWeek.value - 1].first.take(1).uppercase(locale),
            style = MaterialTheme.typography.bodySmall,
            color = colorResource(R.color.text_muted),
        )
        Box(
            Modifier.size(40.dp).then(if (chosen) Modifier.background(colorResource(R.color.accent), CircleShape) else Modifier),
            Alignment.Center,
        ) {
            Text(
                "${date.dayOfMonth}",
                style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (chosen) FontWeight.Bold else FontWeight.Normal),
                color = colorResource(if (chosen) R.color.surface_page else R.color.text_primary),
            )
        }
    }
}
