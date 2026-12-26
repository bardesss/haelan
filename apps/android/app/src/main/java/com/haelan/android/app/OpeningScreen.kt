package com.haelan.android.app

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.haelan.android.R

/**
 * The app's first frame while there is no dashboard to show yet. It goes on from the screen Android
 * draws itself, with the mark in the same place and size, and adds what that one cannot hold: the
 * line to both edges and the name.
 */
@Composable
fun OpeningScreen() {
    LightStatusBarIcons()
    val ink = colorResource(R.color.on_opening)
    Box(Modifier.fillMaxSize().background(colorResource(R.color.opening)), contentAlignment = Alignment.Center) {
        BrandLine(112.dp, ink, lineAlpha = 0.55f)
        Text(
            stringResource(R.string.app_name),
            color = ink,
            style = MaterialTheme.typography.displaySmall.copy(fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
            modifier = Modifier.offset(y = 102.dp),
        )
    }
}

/** The mark with its heartbeat running on to both edges of whatever it is given. */
@Composable
fun BrandLine(size: Dp, color: Color, lineAlpha: Float, modifier: Modifier = Modifier) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier.fillMaxWidth().height(size).drawBehind {
            val step = size.toPx() / 24
            val middle = this.size.height / 2
            // To the mark's own uprights, which stand 7 of its 24 steps from the middle.
            val gap = 7 * step
            val line = color.copy(alpha = lineAlpha)
            drawLine(line, Offset(0f, middle), Offset(center.x - gap, middle), strokeWidth = step * 1.3f)
            drawLine(line, Offset(center.x + gap, middle), Offset(this.size.width, middle), strokeWidth = step * 1.3f)
        },
    ) {
        Icon(painterResource(R.drawable.ic_brand_mark), contentDescription = null, tint = color, modifier = Modifier.size(size))
    }
}

/** On the accent the clock has to be light in both themes; the rest of the app follows the theme. */
@Composable
private fun LightStatusBarIcons() {
    val window = (LocalView.current.context as? Activity)?.window ?: return
    val dark = isSystemInDarkTheme()
    DisposableEffect(window, dark) {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        bars.isAppearanceLightStatusBars = false
        onDispose { bars.isAppearanceLightStatusBars = !dark }
    }
}
