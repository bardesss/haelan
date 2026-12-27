package com.haelan.android.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.colorResource
import com.haelan.android.R
import com.haelan.android.glance.ui.LocalGlanceColors
import com.haelan.android.glance.ui.glanceColorsFrom

/**
 * The app's colours, the same on every phone: the tokens, which switch with the phone's dark theme
 * on their own. The wallpaper colours the launcher icon and nothing in here.
 */
@Composable
fun HaelanTheme(content: @Composable () -> Unit) {
    val base = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
    val scheme = haelanScheme(base) { colorResource(it) }
    val colors = glanceColorsFrom { colorResource(it) }
    CompositionLocalProvider(LocalGlanceColors provides colors) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}

/**
 * [base] with every role Material draws with taken from a token, as `values/themes.xml` does for what
 * Android draws itself. A role left out would show Material's own purple somewhere nobody looked. Inline so
 * the lookup may be composable; a JVM test hands it one of its own.
 */
inline fun haelanScheme(base: ColorScheme, color: (Int) -> Color): ColorScheme {
    val page = color(R.color.surface_page)
    val card = color(R.color.surface_card)
    val inset = color(R.color.surface_inset)
    val selected = color(R.color.surface_selected)
    val primaryText = color(R.color.text_primary)
    val secondaryText = color(R.color.text_secondary)
    val accent = color(R.color.accent)
    val accentSoft = color(R.color.accent_soft)
    val negative = color(R.color.negative)
    return base.copy(
        primary = accent,
        onPrimary = page,
        primaryContainer = selected,
        onPrimaryContainer = accentSoft,
        inversePrimary = color(R.color.border_chosen),
        secondary = accentSoft,
        onSecondary = page,
        secondaryContainer = selected,
        onSecondaryContainer = accentSoft,
        tertiary = accentSoft,
        onTertiary = page,
        tertiaryContainer = selected,
        onTertiaryContainer = accentSoft,
        background = page,
        onBackground = primaryText,
        surface = card,
        onSurface = primaryText,
        surfaceVariant = inset,
        onSurfaceVariant = secondaryText,
        surfaceTint = accent,
        inverseSurface = primaryText,
        inverseOnSurface = page,
        error = negative,
        onError = page,
        errorContainer = inset,
        onErrorContainer = negative,
        outline = color(R.color.text_faint),
        outlineVariant = color(R.color.border_subtle),
        surfaceBright = card,
        surfaceDim = page,
        surfaceContainerLowest = page,
        surfaceContainerLow = page,
        surfaceContainer = card,
        surfaceContainerHigh = card,
        surfaceContainerHighest = inset,
    )
}
