package com.haelan.android.bodyage

import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.ui.format.FigureText
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

/** Every key of [BodyAgeWords] and its resource. The dashboard's tile says how far from the calendar age it is too. */
internal val BODY_AGE_STRING_IDS: Map<String, Int> = mapOf(
    "body_age_line" to R.string.body_age_line,
    "body_age_line_to" to R.string.body_age_line_to,
    "body_age_calendar_age" to R.string.body_age_calendar_age,
    "body_age_factors" to R.string.body_age_factors,
    "body_age_years" to R.string.body_age_years,
    "body_age_name_vo2_max" to R.string.body_age_name_vo2_max,
    "body_age_name_resting_heart_rate" to R.string.body_age_name_resting_heart_rate,
    "body_age_name_activity" to R.string.body_age_name_activity,
    "body_age_name_bedtime" to R.string.body_age_name_bedtime,
    "body_age_name_strength" to R.string.body_age_name_strength,
    "body_age_unit_vo2_max" to R.string.body_age_unit_vo2_max,
    "body_age_unit_resting_heart_rate" to R.string.body_age_unit_resting_heart_rate,
    "body_age_unit_activity" to R.string.body_age_unit_activity,
    "body_age_unit_bedtime" to R.string.body_age_unit_bedtime,
    "body_age_unit_strength" to R.string.body_age_unit_strength,
    "body_age_method" to R.string.body_age_method,
    "body_age_add_profile" to R.string.body_age_add_profile,
    "body_age_no_vo2_max" to R.string.body_age_no_vo2_max,
    "body_age_empty_title" to R.string.body_age_empty_title,
    "body_age_empty_detail" to R.string.body_age_empty_detail,
    "dashboard_younger" to R.string.dashboard_younger,
    "dashboard_older" to R.string.dashboard_older,
    "dashboard_same_age" to R.string.dashboard_same_age,
)

/** A text with the colour of its verdict: green for younger, red for older, neither for the same. */
data class Judged(val text: String, val judged: GlanceJudgement?)

private const val NBSP = "\u00a0"
private const val DAYS_PER_MONTH = 30.0

/** What the Body age page says, in the website's words. The server worked out every age and every year. */
class BodyAgeWords(private val strings: Strings, private val locale: Locale) {

    private fun t(key: String, vararg args: Pair<String, String>) = strings.get(key, args.toMap())

    private fun number(value: Double, decimals: Int) = GlanceFormat.number(value, locale, decimals)

    val calendarAge: String get() = t("body_age_calendar_age")
    val factors: String get() = t("body_age_factors")
    val method: String get() = t("body_age_method")

    /** The days it is over, with the last of them when that is not [today]: a sync that lags leaves today out. */
    fun window(page: BodyAgePage, current: CurrentAge, today: String?): String {
        val days = "days" to page.windowDays.toString()
        return if (today == null || current.endDate == today) t("body_age_line", days)
        else t("body_age_line_to", days, "date" to GlanceFormat.shortDate(current.endDate, locale))
    }

    fun age(years: Double): FigureText = FigureText(number(years, 1))

    fun verdict(current: CurrentAge): Judged {
        val years = "years" to number(abs(current.gap), 1)
        return when (side(current.gap)) {
            GlanceJudgement.BETTER -> Judged(t("dashboard_younger", years), GlanceJudgement.BETTER)
            GlanceJudgement.WORSE -> Judged(t("dashboard_older", years), GlanceJudgement.WORSE)
            null -> Judged(t("dashboard_same_age"), null)
        }
    }

    fun name(factor: Factor): String = t("body_age_name_${key(factor)}")

    /** "44.2 ml/kg/min", "±71 min": at the server's precision, and without a ",0" as on the website. */
    fun value(factor: Factor): String {
        val decimals = if (factor.value == floor(factor.value)) 0 else 1
        val sign = if (factor.key == FactorKey.BEDTIME) "±" else ""
        return "$sign${number(factor.value, decimals)}$NBSP${t("body_age_unit_${key(factor)}")}"
    }

    /** "-2.4" or "+0.5", in the colour of its side. */
    fun years(factor: Factor): Judged = Judged(signed(factor.years), side(factor.years))

    /** The same with its unit, for a screen reader, which hears no column. */
    fun spokenYears(factor: Factor): String = t("body_age_years", "years" to signed(factor.years))

    /** Why there is no body age, a sentence for each reason; empty when the server named none. */
    fun reasons(page: BodyAgePage): List<String> = listOfNotNull(
        t("body_age_add_profile").takeIf { lacksProfile(page) },
        t("body_age_no_vo2_max", "months" to number(page.vo2LookbackDays / DAYS_PER_MONTH, 0)).takeIf { Missing.VO2_MAX in page.missing },
    )

    val emptyTitle: String get() = t("body_age_empty_title")
    val emptyDetail: String get() = t("body_age_empty_detail")

    private fun key(factor: Factor) = factor.key.name.lowercase(Locale.ROOT)

    private fun signed(years: Double): String {
        val sign = when (side(years)) {
            GlanceJudgement.BETTER -> "-"
            GlanceJudgement.WORSE -> "+"
            null -> ""
        }
        return sign + number(abs(years), 1)
    }
}

/** Whether a birth date or a sex is missing, which the person adds in Settings. */
fun lacksProfile(page: BodyAgePage): Boolean = Missing.BIRTH_DATE in page.missing || Missing.SEX in page.missing

/** The website's yearsTone: fewer years are the better side. Going by what is printed, so nothing coloured reads "0.0". */
private fun side(years: Double): GlanceJudgement? {
    val printed = BigDecimal(years).setScale(1, RoundingMode.HALF_UP).signum()
    return if (printed < 0) GlanceJudgement.BETTER else if (printed > 0) GlanceJudgement.WORSE else null
}
