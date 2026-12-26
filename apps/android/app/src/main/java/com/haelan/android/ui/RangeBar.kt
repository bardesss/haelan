package com.haelan.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.geometry.BAND_END
import com.haelan.android.ui.geometry.BAND_START
import com.haelan.android.ui.geometry.rangeMark

/**
 * A value against its usual range, without words: the range is the band and the value the mark on
 * it, coloured only by the server's [judged]. [spoken] says the same to a screen reader, in the
 * website's sentence. Draws nothing without a value and a range.
 */
@Composable
fun RangeBar(value: Double?, low: Double?, high: Double?, judged: GlanceJudgement?, spoken: String, modifier: Modifier = Modifier) {
    val at = if (value == null || low == null || high == null) null else rangeMark(value, low, high)
    if (at == null) return
    val track = colorResource(R.color.surface_inset)
    val band = colorResource(R.color.border_chosen)
    val mark = judgedColor(judged)
    Canvas(modifier.size(60.dp, 14.dp).clearAndSetSemantics { contentDescription = spoken }) {
        val thick = 6.dp.toPx()
        val round = CornerRadius(thick / 2)
        val top = (size.height - thick) / 2
        drawRoundRect(track, Offset(0f, top), Size(size.width, thick), round)
        drawRoundRect(band, Offset(size.width * BAND_START, top), Size(size.width * (BAND_END - BAND_START), thick), round)
        val wide = 5.dp.toPx()
        drawRoundRect(mark, Offset(size.width * at - wide / 2, 0f), Size(wide, size.height), CornerRadius(wide / 2))
    }
}
