package com.haelan.android.glance.ui

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import com.haelan.android.R
import com.haelan.android.ui.HaelanTheme

/**
 * The colours the calendar, the heart rate trace and what is worth noting are drawn in. They come from
 * the token build, apart from the Material scheme, which has no role for most of them.
 */
@Immutable
data class GlanceColors(
    val series: Color,
    val seriesAlt: Color,
    val scale4: Color,
    val negative: Color,
    val accent: Color,
    val textMuted: Color,
    val textFaint: Color,
    val borderChosen: Color,
    val surfaceCard: Color,
    val textPrimary: Color,
)

/**
 * Which token each data role reads. Pure, so a JVM test can hand it a lookup and read back which
 * resource every role was built from; [HaelanTheme] hands it `colorResource`, which also picks the
 * night palette on its own when the phone is dark. Inline because that lookup is composable, and
 * only an inlined lambda may call one from a function that is not.
 */
inline fun glanceColorsFrom(color: (Int) -> Color): GlanceColors = GlanceColors(
    series = color(R.color.chart_series),
    seriesAlt = color(R.color.chart_series_alt),
    scale4 = color(R.color.chart_scale_4),
    negative = color(R.color.negative),
    accent = color(R.color.accent),
    textMuted = color(R.color.text_muted),
    textFaint = color(R.color.text_faint),
    borderChosen = color(R.color.border_chosen),
    surfaceCard = color(R.color.surface_card),
    textPrimary = color(R.color.text_primary),
)

/** Outside [HaelanTheme] there is no palette to read, and a silent default would be a guess. */
val LocalGlanceColors = staticCompositionLocalOf<GlanceColors> {
    error("GlanceColors read outside HaelanTheme")
}
