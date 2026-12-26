package com.haelan.android.ui.geometry

/**
 * Where each part of a bar [width] wide starts and ends, with [gap] between two of them; null for a
 * part with nothing in it. No part is narrower than [least], so one minute can still be seen: the
 * others give up what that takes.
 */
fun zoneParts(values: List<Double>, width: Float, gap: Float, least: Float): List<ClosedFloatingPointRange<Float>?> {
    val there = values.count { it > 0 }
    if (there == 0) return values.map { null }
    val room = (width - gap * (there - 1)).coerceAtLeast(0f)
    // Too narrow a bar for that: then every part is equally wide.
    val floor = minOf(least, room / there)
    val sum = values.sumOf { maxOf(it, 0.0) }
    val spare = room - floor * there
    // What a part has over its least width, shared out by how far its own share goes past it.
    val over = values.map { if (it > 0) maxOf((it / sum * room).toFloat() - floor, 0f) else 0f }
    val all = over.sum()
    var start = 0f
    return values.mapIndexed { index, value ->
        if (value <= 0) return@mapIndexed null
        val wide = floor + if (all > 0f) spare * over[index] / all else spare / there
        (start..start + wide).also { start += wide + gap }
    }
}
