package com.haelan.android.ui.geometry

/** Where the usual range starts and ends on every range bar, as a share of its width. */
const val BAND_START = 0.25f
const val BAND_END = 0.75f

// The mark stays this far from both ends, so it is whole however far outside the usual a value is.
private const val EDGE = 0.04f

/**
 * Where [value] goes along the bar, 0 to 1, with the usual range from [low] to [high] always drawn
 * at the same place. Null when there is no range to draw it against. A range of one single value has
 * no width to place by: on it is the middle, off it is the end on that side.
 */
fun rangeMark(value: Double, low: Double, high: Double): Float? {
    if (!value.isFinite() || !low.isFinite() || !high.isFinite() || low > high) return null
    val at = when {
        low < high -> BAND_START + (value - low) / (high - low) * (BAND_END - BAND_START)
        value == low -> 0.5
        value < low -> 0.0
        else -> 1.0
    }
    return at.coerceIn(EDGE.toDouble(), 1.0 - EDGE).toFloat()
}
