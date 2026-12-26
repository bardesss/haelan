package com.haelan.android.ui.format

import com.haelan.android.glance.format.Strings
import java.util.Locale
import kotlin.math.abs

/**
 * How far a figure is from its usual, with its sign: "+0.2 °C", "-0.3 °C", and no sign on what reads
 * as nothing, as the website's formatSignedNumber has it. [difference] is the server's, and which
 * side of its usual a figure is on is no verdict: it is never coloured.
 */
fun differenceText(metric: String, difference: Double, unit: String, precision: Int, words: Strings, locale: Locale): FigureText {
    val size = figureText(metric, abs(difference), unit, precision, words, locale)
    if (size.number.none { it in '1'..'9' }) return size
    return size.copy(number = (if (difference > 0) "+" else "-") + size.number)
}
