package com.haelan.android.glance.geometry

// Angles are in degrees clockwise from three o'clock, the frame Compose's drawArc takes.

/** The ring's fill: from noon, clockwise, the index's share of 100. */
data class RingSweep(val startDegrees: Float, val sweepDegrees: Float)

/** The index ring's fill, or null on an unscored day, which draws the empty track and says why. */
fun ringSweep(index: Double?): RingSweep? = index?.let { RingSweep(-90f, (it / 100 * 360).toFloat()) }
