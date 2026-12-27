package com.haelan.android.weight

import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import java.util.Locale
import kotlin.math.abs

/** Every key of [WeightWords] and its resource. */
internal val WEIGHT_STRING_IDS: Map<String, Int> = mapOf(
    "weight_smoothed" to R.string.weight_smoothed,
    "weight_none" to R.string.weight_none,
    "weight_as_of" to R.string.weight_as_of,
    "weight_since" to R.string.weight_since,
    "weight_moved_up" to R.string.weight_moved_up,
    "weight_moved_down" to R.string.weight_moved_down,
    "weight_change_up" to R.string.weight_change_up,
    "weight_change_down" to R.string.weight_change_down,
    "weight_change_steady" to R.string.weight_change_steady,
    "weight_change_steady_by" to R.string.weight_change_steady_by,
    "weight_change_few_readings" to R.string.weight_change_few_readings,
    "weight_change_few_surprises" to R.string.weight_change_few_surprises,
    "weight_change_few_surprises_since" to R.string.weight_change_few_surprises_since,
    "weight_change_few_surprises_flat" to R.string.weight_change_few_surprises_flat,
    "weight_body_fat" to R.string.weight_body_fat,
    "weight_rest" to R.string.weight_rest,
    "weight_lean" to R.string.weight_lean,
    "weight_water" to R.string.weight_water,
    "weight_bone" to R.string.weight_bone,
    "weight_weigh_ins" to R.string.weight_weigh_ins,
    "weight_all_years" to R.string.weight_all_years,
    "weight_empty_title" to R.string.weight_empty_title,
    "weight_empty_detail" to R.string.weight_empty_detail,
    "weight_span_all" to R.string.weight_span_all,
    "weight_in_30_days" to R.string.weight_in_30_days,
    "weight_in_90_days" to R.string.weight_in_90_days,
    "weight_in_12_months" to R.string.weight_in_12_months,
    "weight_going_up" to R.string.weight_going_up,
    "weight_going_down" to R.string.weight_going_down,
    "weight_steady" to R.string.weight_steady,
    "weight_last" to R.string.weight_last,
)

private val PART_NAMES = mapOf(
    "body_fat" to "weight_body_fat",
    "rest_mass" to "weight_rest",
    "lean_mass" to "weight_lean",
    "body_water" to "weight_water",
    "bone_mass" to "weight_bone",
)

/** The figure a page is about, with the line above it and the one below. */
data class Lead(val label: String, val figure: FigureText, val detail: String?)

/** One part of the weight on its tile. */
data class PartTile(val metric: String, val label: String, val figure: FigureText, val detail: String?)

/**
 * What the Weight page says: the website's weightText.ts, for periods that count back from today.
 * The server picked every direction and measured every change; nothing here is good or bad.
 * [strings] has the page's own words, [units] those of the shared parts.
 */
class WeightWords(private val strings: Strings, private val units: Strings, private val locale: Locale) {

    private fun t(key: String, vararg args: Pair<String, String>) = strings.get(key, args.toMap())

    val all: String get() = t("weight_span_all")
    /** What the chart of all years draws. */
    val monthly: String get() = t("weight_all_years").replaceFirstChar { it.titlecase(locale) }
    val weighIns: String get() = t("weight_weigh_ins")
    val emptyTitle: String get() = t("weight_empty_title")
    val emptyDetail: String get() = t("weight_empty_detail")

    fun kilograms(grams: Double): FigureText = figureText("weight", grams, "grams", 1, units, locale)

    private fun value(figure: BodyFigure) = figureText(figure.wordedAs, figure.value, figure.unit, 1, units, locale)

    /** What the part the server calls [metric] is called here; null for one the page does not show. */
    fun part(metric: String): String? = PART_NAMES[metric]?.let { t(it) }

    /** What the page opens with. [span] is null for all years, which have no direction. Null for somebody never weighed. */
    fun lead(page: WeightPage, span: Span?): Lead? {
        val today = page.header.today
        page.weight?.let { weight ->
            val label = t("weight_smoothed") + if (weight.stale) " · ${asOf(weight, today)}" else ""
            return Lead(label, value(weight), span?.let { change(weight, it, today) })
        }
        val last = page.last ?: return null
        return Lead("${t("weight_last")} · ${date(last.date, today)}", kilograms(last.value), span?.let { none(it) })
    }

    /** "No weigh-ins in 30 days". */
    fun none(span: Span): String = t("weight_none", "period" to within(span))

    /** The parts of the weight. The fat has one tile, in percent, and not a second one in kilograms. */
    fun parts(page: WeightPage, span: Span?): List<PartTile> = page.parts.mapNotNull { figure ->
        val name = part(figure.metric) ?: return@mapNotNull null
        val detail = if (figure.stale) asOf(figure, page.header.today) else if (span == null) null else going(figure.direction)
        PartTile(figure.metric, name, value(figure), detail)
    }

    /** Whether the page has no figure to show for [span], or for all years without one. */
    fun isNothing(page: WeightPage, span: Span?): Boolean = lead(page, span) == null && parts(page, span).isEmpty()

    private fun going(direction: Direction?): String? = when (direction) {
        Direction.UP -> t("weight_going_up")
        Direction.DOWN -> t("weight_going_down")
        Direction.STEADY -> t("weight_steady")
        null -> null
    }

    /** Whether the weight is changing: "Going down: 0.3 kg in 30 days". */
    private fun change(weight: BodyFigure, span: Span, today: String): String {
        val change = weight.change
        val since = weight.since
        val time = "when" to if (since == null) within(span) else t("weight_since", "date" to date(since, today))
        if (weight.fewReadings || change == null) return t("weight_change_few_readings", time)
        val size = kilograms(abs(change)).toString()
        val moved = "change" to t(if (change < 0) "weight_moved_down" else "weight_moved_up", "amount" to size)
        return when (weight.direction) {
            Direction.UP -> t("weight_change_up", "change" to size, time)
            Direction.DOWN -> t("weight_change_down", "change" to size, time)
            Direction.STEADY -> if (change == 0.0) t("weight_change_steady", time) else t("weight_change_steady_by", moved, time)
            null -> when {
                change == 0.0 -> t("weight_change_few_surprises_flat")
                since != null -> t("weight_change_few_surprises_since", moved, time)
                else -> t("weight_change_few_surprises", moved)
            }
        }
    }

    private fun within(span: Span): String = t(
        when (span) {
            Span.DAYS_90 -> "weight_in_90_days"
            Span.MONTHS_12 -> "weight_in_12_months"
            else -> "weight_in_30_days"
        },
    )

    private fun asOf(figure: BodyFigure, today: String) = t("weight_as_of", "date" to date(figure.lastDate, today))

    /** "Feb 3", with its year when that is not this one. */
    private fun date(date: String, today: String): String {
        val short = GlanceFormat.shortDate(date, locale)
        val year = date.take(4)
        return if (year == today.take(4)) short else if (locale.language == "nl") "$short $year" else "$short, $year"
    }
}
