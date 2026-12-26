package com.haelan.android.glance.ui

import android.annotation.SuppressLint
import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.colorResource
import com.google.android.material.color.DynamicColors
import com.haelan.android.R
import com.haelan.android.glance.VerdictTone

/**
 * The colours the glance draws data with: sleep stages, the band behind a chart, the series on it,
 * a verdict's sign. They come from the token build and never from the Material scheme, because on
 * a phone with Material You the scheme follows the wallpaper, and a deep-sleep bar that changes
 * colour with the wallpaper no longer matches the web dashboard it copies.
 */
@Immutable
data class GlanceColors(
    val stageDeep: Color,
    val stageLight: Color,
    val stageRem: Color,
    val stageAwake: Color,
    val band: Color,
    val series: Color,
    val seriesAlt: Color,
    val scale4: Color,
    val negative: Color,
    val positive: Color,
    val accent: Color,
    val textMuted: Color,
    val textFaint: Color,
    val borderChosen: Color,
    val surfaceCard: Color,
    /** The latest strip dot and a gauge's marker, which the web paints in the primary text colour. */
    val textPrimary: Color,
    /** The empty track under a gauge's arc and the score ring. */
    val surfaceInset: Color,
) {
    fun of(tone: VerdictTone): Color = when (tone) {
        VerdictTone.BETTER -> positive
        VerdictTone.WORSE, VerdictTone.OUTSIDE -> negative
    }
}

/**
 * Which token each data role reads. Pure, so a JVM test can hand it a lookup and read back which
 * resource every role was built from; [GlanceTheme] hands it `colorResource`, which also picks the
 * night palette on its own when the phone is dark. Inline because that lookup is composable, and
 * only an inlined lambda may call one from a function that is not.
 */
inline fun glanceColorsFrom(color: (Int) -> Color): GlanceColors = GlanceColors(
    stageDeep = color(R.color.stage_deep),
    stageLight = color(R.color.stage_light),
    stageRem = color(R.color.stage_rem),
    stageAwake = color(R.color.stage_awake),
    band = color(R.color.chart_band),
    series = color(R.color.chart_series),
    seriesAlt = color(R.color.chart_series_alt),
    scale4 = color(R.color.chart_scale_4),
    negative = color(R.color.negative),
    positive = color(R.color.positive),
    accent = color(R.color.accent),
    textMuted = color(R.color.text_muted),
    textFaint = color(R.color.text_faint),
    borderChosen = color(R.color.border_chosen),
    surfaceCard = color(R.color.surface_card),
    textPrimary = color(R.color.text_primary),
    surfaceInset = color(R.color.surface_inset),
)

/** Outside a [GlanceTheme] there is no palette to read, and a silent default would be a guess. */
val LocalGlanceColors = staticCompositionLocalOf<GlanceColors> {
    error("GlanceColors read outside GlanceTheme")
}

/**
 * Whether the chrome wears the wallpaper's colours, asked in one place for every screen. The sync
 * screen is Views and themes itself through Material's `DynamicColors`, which says no on some
 * Android 12 phones (a manufacturer allowlist) as well as below 12. The glance once asked only for
 * Android 12, so on a phone left off that list its bar would be tinted and the sync screen's not.
 * Both now take Material's answer: [GlanceTheme] through [available], the Views through [applyTo].
 */
object DynamicChrome {
    fun available(): Boolean = DynamicColors.isDynamicColorAvailable()

    /** Before the views are inflated, which is when a theme overlay is read. */
    fun applyTo(activity: Activity) {
        DynamicColors.applyToActivityIfAvailable(activity)
    }
}

/**
 * The glance's chrome for a given answer from [DynamicChrome.available]. Pure, so a JVM test can
 * see the decision; the builders are lambdas so only the chosen one runs, because the dynamic
 * builders exist only from Android 12 and must not be called on a phone that said no. Inline so
 * the lambdas may be composable in [GlanceTheme].
 */
inline fun chromeScheme(
    dynamicAvailable: Boolean,
    dynamic: () -> ColorScheme,
    tokens: () -> ColorScheme,
): ColorScheme = if (dynamicAvailable) dynamic() else tokens()

/**
 * The chrome follows the phone: Material You's wallpaper colours where the phone has them, by the
 * same rule as the sync screen ([DynamicChrome]). Otherwise the same token mapping
 * `values/themes.xml` gives the view screens, so the glance and the sync screen one tap away look
 * like one app. The page itself and the data colours are the tokens either way, through
 * [withTokenPage] and [LocalGlanceColors].
 *
 * NewApi is suppressed because lint cannot follow the answer into the lambda: Material's
 * `isDynamicColorAvailable` says no below Android 12 before anything else, so the dynamic builders
 * only ever run where they exist.
 */
@SuppressLint("NewApi")
@Composable
fun GlanceTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val context = LocalContext.current
    val base = chromeScheme(
        dynamicAvailable = DynamicChrome.available(),
        dynamic = { if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context) },
        tokens = { tokenColorScheme(dark) },
    )
    val scheme = withTokenPage(base) { colorResource(it) }
    val colors = glanceColorsFrom { colorResource(it) }
    CompositionLocalProvider(LocalGlanceColors provides colors) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}

/**
 * The page under the cards is not chrome: a dynamic scheme replaces `background` with a wallpaper
 * tint, the Scaffold paints its whole container with it, and the glance would then sit on a
 * different page from the sync screen next door, which stays on `surface_page`. Everything else in
 * [base] is kept, the top bar and the buttons included. Inline for the same reason as
 * [glanceColorsFrom]: the lookup in the app is `colorResource`.
 */
inline fun withTokenPage(base: ColorScheme, color: (Int) -> Color): ColorScheme = base.copy(
    background = color(R.color.surface_page),
    onBackground = color(R.color.text_primary),
)

/**
 * `values/themes.xml` role for role, less the page, which [withTokenPage] sets on every branch
 * (the XML's `windowBackground`). The light and dark builders differ only in the defaults for
 * the roles the XML theme leaves alone; the token colours themselves already switch with the night
 * qualifier.
 */
@Composable
private fun tokenColorScheme(dark: Boolean): ColorScheme {
    val primary = colorResource(R.color.accent)
    val onPrimary = colorResource(R.color.surface_page)
    val primaryContainer = colorResource(R.color.surface_selected)
    val onPrimaryContainer = colorResource(R.color.accent_soft)
    val secondary = colorResource(R.color.accent_soft)
    val surface = colorResource(R.color.surface_card)
    val onSurface = colorResource(R.color.text_primary)
    val surfaceVariant = colorResource(R.color.surface_inset)
    val onSurfaceVariant = colorResource(R.color.text_secondary)
    val error = colorResource(R.color.negative)
    return if (dark) {
        darkColorScheme(
            primary = primary,
            onPrimary = onPrimary,
            primaryContainer = primaryContainer,
            onPrimaryContainer = onPrimaryContainer,
            secondary = secondary,
            surface = surface,
            onSurface = onSurface,
            surfaceVariant = surfaceVariant,
            onSurfaceVariant = onSurfaceVariant,
            error = error,
        )
    } else {
        lightColorScheme(
            primary = primary,
            onPrimary = onPrimary,
            primaryContainer = primaryContainer,
            onPrimaryContainer = onPrimaryContainer,
            secondary = secondary,
            surface = surface,
            onSurface = onSurface,
            surfaceVariant = surfaceVariant,
            onSurfaceVariant = onSurfaceVariant,
            error = error,
        )
    }
}
