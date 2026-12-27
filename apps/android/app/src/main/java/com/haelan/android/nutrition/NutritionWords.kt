package com.haelan.android.nutrition

import com.haelan.android.R
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import com.haelan.android.ui.geometry.ChartPoint
import java.util.Locale

/** Every key of [NutritionWords] that is the page's own, and its resource. */
internal val NUTRITION_STRING_IDS: Map<String, Int> = mapOf(
    "nutrition_calories" to R.string.nutrition_calories,
    "nutrition_calories_a_day" to R.string.nutrition_calories_a_day,
    "nutrition_logged_days_one" to R.string.nutrition_logged_days_one,
    "nutrition_logged_days_other" to R.string.nutrition_logged_days_other,
    "nutrition_on_days" to R.string.nutrition_on_days,
    "nutrition_striped" to R.string.nutrition_striped,
    "nutrition_outlined" to R.string.nutrition_outlined,
    "nutrition_outlined_day" to R.string.nutrition_outlined_day,
    "nutrition_unfinished" to R.string.nutrition_unfinished,
    "nutrition_all_partly_one" to R.string.nutrition_all_partly_one,
    "nutrition_all_partly_other" to R.string.nutrition_all_partly_other,
    "nutrition_none_counted" to R.string.nutrition_none_counted,
    "nutrition_all_excluded_one" to R.string.nutrition_all_excluded_one,
    "nutrition_all_excluded_other" to R.string.nutrition_all_excluded_other,
    "nutrition_nothing_counts" to R.string.nutrition_nothing_counts,
    "nutrition_nothing" to R.string.nutrition_nothing,
    "nutrition_empty" to R.string.nutrition_empty,
    "nutrition_all_drinks_excluded" to R.string.nutrition_all_drinks_excluded,
    "nutrition_protein" to R.string.nutrition_protein,
    "nutrition_carbs" to R.string.nutrition_carbs,
    "nutrition_fat" to R.string.nutrition_fat,
    "nutrition_macros" to R.string.nutrition_macros,
    "nutrition_macros_a_day" to R.string.nutrition_macros_a_day,
    "nutrition_burned_one" to R.string.nutrition_burned_one,
    "nutrition_burned_other" to R.string.nutrition_burned_other,
    "nutrition_so_far" to R.string.nutrition_so_far,
    "nutrition_so_far_then" to R.string.nutrition_so_far_then,
    "nutrition_partly" to R.string.nutrition_partly,
    "nutrition_day_excluded" to R.string.nutrition_day_excluded,
    "nutrition_breakfast" to R.string.nutrition_breakfast,
    "nutrition_lunch" to R.string.nutrition_lunch,
    "nutrition_dinner" to R.string.nutrition_dinner,
    "nutrition_snacks" to R.string.nutrition_snacks,
    "nutrition_no_meal" to R.string.nutrition_no_meal,
    "nutrition_unnamed" to R.string.nutrition_unnamed,
    "nutrition_entries_one" to R.string.nutrition_entries_one,
    "nutrition_entries_other" to R.string.nutrition_entries_other,
)

/** The foods a meal names; the website has the rest. */
private const val MOST_NAMES = 3

/**
 * The words of the Nutrition page: the website's nutritionText.ts, shorter. The server says which
 * days count and where a figure stands; nothing here is good or bad. Where a function takes `today`
 * it is the date that may be called so, or null while that is not known: a stored page may be of a
 * day that is over by now.
 */
class NutritionWords(private val words: Strings, private val locale: Locale) {

    private val chart = ChartWords(words, locale)

    private fun t(key: String, vararg args: Pair<String, String>) = words.get(key, args.toMap())

    private fun counted(key: String, count: Int) = t("${key}_${if (count == 1) "one" else "other"}", "count" to "$count")

    fun kcal(value: Double): FigureText = figureText("nutrition", value, "kcal", 0, words, locale)

    fun drunk(milliliters: Double): FigureText = figureText("hydration", milliliters, "milliliters", 0, words, locale)

    /** "96 g · 20 %" */
    fun macro(grams: Double, share: Int): String =
        figureText("protein", grams, "grams", 0, words, locale).toString() + SEPARATOR + figureText("share", share.toDouble(), "percent", 0, words, locale)

    /** The name over a period's calories, with its own dates unless it ends [today]. */
    fun periodLabel(header: PeriodHeader, today: String?): String {
        val calories = t("nutrition_calories_a_day")
        return listOfNotNull(dates(header, today), calories).joinToString(SEPARATOR)
    }

    /** "Aug 24 – Aug 30", or null for the period that ends [today]. */
    fun dates(header: PeriodHeader, today: String?): String? =
        if (today != null && header.to >= maxOf(header.today, today)) null else chart.axis(listOf(header.from to header.to)).joinToString(" – ")

    /** A chart without one day that counts, for a screen reader: its name and its dates. */
    fun spoken(header: PeriodHeader): String = chart.spokenDates(t("nutrition_calories"), listOf(header.from to header.to))

    /** Three measured zeros have no shares, only their grams: "Protein 0 g · Carbs 0 g · Fat 0 g". */
    fun withoutShares(macros: Macros): String =
        listOf("nutrition_protein" to macros.protein, "nutrition_carbs" to macros.carbs, "nutrition_fat" to macros.fat)
            .joinToString(SEPARATOR) { (name, grams) -> t(name) + "\u00a0" + figureText("protein", grams, "grams", 0, words, locale) }

    /** What the grams and the percents of the macros are. [logged] is how many days the calories rest on. */
    fun macros(macros: Macros, logged: Int?): String {
        if (macros.days == null) return t("nutrition_macros")
        return listOfNotNull(t("nutrition_macros_a_day"), logged?.let { onDays(macros.days, it) }).joinToString(SEPARATOR)
    }

    /** Under what was burned: a day, on the days the calories count. */
    fun burned(days: Int): String = t(if (days == 1) "nutrition_burned_one" else "nutrition_burned_other")

    /** Where the average stands and the days it rests on: "Within your usual · 5 logged days". */
    fun average(calories: Intake): String =
        listOfNotNull(verdict(calories.figure.standing), counted("nutrition_logged_days", calories.days)).joinToString(SEPARATOR)

    private fun verdict(standing: GlanceStanding?): String? = chart.verdict(ChartPoint("", "", null, standing = standing), "kcal")

    /** "on 5 of 6 days", or null when it was on every day. */
    fun onDays(days: Int, of: Int): String? = if (days < of) t("nutrition_on_days", "days" to "$days", "count" to "$of") else null

    /** What the bars that count in no average are; null when every bar does. */
    fun caption(bars: List<Pair<ChartPoint, BarKind>>, today: String?): String? {
        val drawn = bars.filter { it.first.value != null }.map { it.second }
        val running = bars.firstOrNull { it.second == BarKind.TODAY && it.first.value != null }?.first
        return listOfNotNull(
            t("nutrition_striped").takeIf { BarKind.PARTLY in drawn },
            running?.let {
                val value = "value" to kcal(checkNotNull(it.value)).toString()
                if (it.from == today) t("nutrition_outlined", value) else t("nutrition_outlined_day", "date" to day(it.from, today), value)
            },
        ).joinToString("\n").ifEmpty { null }
    }

    /** Why there is no average, in its place. Null when there is one, and when there is nothing to say one about. */
    fun instead(period: NutritionPeriod): String? {
        if (period.calories?.figure?.value != null) return null
        val drinks = period.drinks
        if (period.log.isEmpty()) return null
        val finished = period.log.filterKeys { it != period.header.today }.values
        return when {
            finished.isEmpty() && drinks == null -> t("nutrition_unfinished")
            finished.isNotEmpty() && finished.all { it == FoodDay.PARTLY } -> counted("nutrition_all_partly", finished.size)
            finished.isNotEmpty() && finished.all { it == FoodDay.EXCLUDED } -> counted("nutrition_all_excluded", finished.size)
            period.calories == null && drinks?.figure?.value != null -> null
            else -> t("nutrition_none_counted")
        }
    }

    /** Why there is no average of the drinks, when every one of them is excluded. */
    fun drinksInstead(period: NutritionPeriod): String? =
        if (period.drinks != null && period.drinks.figure.value == null) t("nutrition_all_drinks_excluded") else null

    /** The one sentence of a page without anything on it. [excluded] is for what was logged and does not count. */
    fun nothing(everLogged: Boolean, excluded: Boolean): String =
        t(if (excluded) "nutrition_nothing_counts" else if (everLogged) "nutrition_nothing" else "nutrition_empty")

    /** "Today", or the day's date: "Sat, Sep 5". */
    fun day(date: String, today: String?): String =
        if (date == today) t("glance_today_title") else GlanceFormat.headerDate(date, locale, short = true)

    /** The date over a day without calories. A day that was not over says so here when no total does. */
    fun dayAlone(day: NutritionDay, today: String?): String =
        day(day.localDate, today) + if (day.localDate == today || day.state == FoodDay.TODAY) SEPARATOR + soFar(day.localDate, today) else ""

    /** The name over a day's calories: "Sat, Sep 5 · Calories". */
    fun dayLabel(date: String, today: String?): String = day(date, today) + SEPARATOR + t("nutrition_calories")

    /** What is under a day's calories: where they stand, or why they stand nowhere. */
    fun dayDetail(day: NutritionDay, today: String?): String? = when (day.state) {
        FoodDay.TODAY -> soFar(day.localDate, today).capital()
        FoodDay.PARTLY -> t("nutrition_partly").capital()
        else -> verdict(day.standing)
    }

    /** Under the drinks of a day that was not over: "So far", with the date once it is no longer today. */
    fun drunkSoFar(date: String, today: String?): String =
        if (date == today) soFar(date, today).capital() else day(date, today) + SEPARATOR + soFar(date, today)

    /** Up to now, or up to when the page of a day that is over by now was read. */
    private fun soFar(date: String, today: String?) = t(if (date == today) "nutrition_so_far" else "nutrition_so_far_then")

    val dayExcluded: String get() = t("nutrition_day_excluded")

    /** The website's heading for a meal; a meal the app does not know goes with the food that names none. */
    fun meal(meal: Meal): String = when (meal.meal) {
        "breakfast" -> t("nutrition_breakfast")
        "lunch" -> t("nutrition_lunch")
        "dinner" -> t("nutrition_dinner")
        "snacks" -> t("nutrition_snacks")
        else -> t("nutrition_no_meal")
    }

    /** "Pasta, Salad, Meatballs +2" */
    fun foods(meal: Meal): String {
        val more = meal.names.size - MOST_NAMES
        return meal.names.take(MOST_NAMES).joinToString(", ") { it ?: t("nutrition_unnamed") } + if (more > 0) " +$more" else ""
    }

    fun entries(count: Int): String = counted("nutrition_entries", count)

    private fun String.capital() = replaceFirstChar { it.titlecase(locale) }

    private companion object {
        const val SEPARATOR = " · "
    }
}
