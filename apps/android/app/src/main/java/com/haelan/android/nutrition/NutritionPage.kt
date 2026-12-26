package com.haelan.android.nutrition

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import com.haelan.android.pages.periodFigure
import com.haelan.android.pages.periodHeader
import com.haelan.android.pages.standing
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.weeksOrDays
import org.json.JSONException
import org.json.JSONObject
import java.time.LocalDate

// What the Nutrition page is drawn from: core's NutritionPeriod and NutritionDay
// (packages/core/src/query/nutritionPeriod.ts and nutritionDay.ts). Which days count, every average
// and every standing are the server's.

/** The route every period of this page comes from. */
const val NUTRITION_PERIOD = "nutrition/period"

fun nutritionKey(span: Span, end: String) = PageKey("$NUTRITION_PERIOD?range=${span.range}&anchor=$end")

fun nutritionDayKey(date: String) = PageKey("nutrition/day/$date")

/** What the server makes of a day's food. */
enum class FoodDay { LOGGED, PARTLY, CONFIRMED, EXCLUDED, TODAY }

/** One bar of the calories. Only a [COUNTED] one is in the average. */
enum class BarKind { COUNTED, PARTLY, TODAY }

/**
 * Calories or drinks over a period. [days] is how many days its average rests on, and [weeks] is
 * there on a period drawn by weeks.
 */
data class Intake(val figure: PeriodFigure, val days: Int, val weeks: List<ChartPoint>?) {

    /**
     * The days or the weeks that count. A week is the page's own, from three logged days on, with the
     * usual of the same week where the figure has one. Without a week that has a value it is the days.
     */
    val points: List<ChartPoint>
        get() {
            val daily = figure.daily.map { ChartPoint(it.from, it.to, it.value, it.usual?.low, it.usual?.high, standing = it.standing) }
            if (weeks == null) return daily
            val judged = figure.weekly.orEmpty().associateBy { it.from }
            return weeksOrDays(
                weeks.map { week ->
                    val own = judged[week.from]?.takeIf { it.value != null && it.value == week.value }
                    week.copy(low = own?.usual?.low, high = own?.usual?.high, standing = own?.standing)
                },
                daily,
            )
        }

    /**
     * The figure over time, or null where there is nothing to draw. [zeroBased] is for bars, which start at nothing.
     * Nothing here is good or bad, so no point is judged.
     */
    fun chart(title: String, zeroBased: Boolean = false): ChartData? = points.takeIf { all -> all.any { it.value != null } }
        ?.let { ChartData(title, figure.metric, figure.unit, figure.precision, it, figure.value, zeroBased) }
}

/** Grams of the three, and their shares of the calories in whole percents. [days] is how many days they rest on, over a period. */
data class Macros(val protein: Double, val carbs: Double, val fat: Double, val proteinShare: Int, val carbsShare: Int, val fatShare: Int, val days: Int? = null)

/** The Nutrition page over more than a day: `nutrition/period`. */
data class NutritionPeriod(
    val header: PeriodHeader,
    val calories: Intake?,
    /** The days left out as partly logged, with what was logged on them. */
    val partly: Map<String, Double>,
    /** Burned a day on the days the calories count. */
    val burned: Double?,
    val macros: Macros?,
    val drinks: Intake?,
    /** Today's drinks so far, which no average has. Null as well when all of them are excluded. */
    val drinksToday: Double?,
    /** Every day with food, today and those left out among them. */
    val log: Map<String, FoodDay?>,
    /** What was logged today so far; null when that is not in this period, is excluded, or has no calories. */
    val today: Double?,
    /** Whether there was ever food or a drink, as far as this answer tells. */
    val everLogged: Boolean,
    /** Whether today has drinks, and every one of them is excluded. */
    val todayExcluded: Boolean,
) {
    /** Whether there is no figure at all. The page may still have a reason to give for that. */
    val isNothing get() = calories == null && macros == null && drinks?.figure?.value == null && drinksToday == null

    /** The bars of the calories, each with what it is. A period of days has one for every day, also for one still to come. */
    val bars: List<Pair<ChartPoint, BarKind>>
        get() {
            val calories = calories ?: return emptyList()
            if (calories.weeks != null) return calories.points.map { it to BarKind.COUNTED }
            val counted = calories.points.associateBy { it.from }
            return datesBetween(header.from, header.to).map { date ->
                val left = partly[date]
                val point = counted[date] ?: ChartPoint(date, date, null)
                when {
                    left != null -> point.copy(value = left) to BarKind.PARTLY
                    date == header.today -> point.copy(value = today) to BarKind.TODAY
                    else -> point to BarKind.COUNTED
                }
            }
        }

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): NutritionPeriod {
            val root = JSONObject(json)
            val header = periodHeader(root.getJSONObject("period"))
            val calories = root.part("calories")
            val log = root.getJSONArray("log").objects()
            return NutritionPeriod(
                header = header,
                calories = calories?.let { Intake(periodFigure(it.getJSONObject("figure")), it.getInt("loggedDays"), weeks(it)) },
                partly = calories?.getJSONArray("partly")?.objects()?.associate { it.getString("localDate") to it.getDouble("value") }.orEmpty(),
                burned = calories?.number("burned"),
                macros = root.part("macros")?.let(::averageMacros),
                drinks = root.part("drinks")?.let { drinks ->
                    val figure = drinks.getJSONObject("figure")
                    Intake(periodFigure(figure), figure.getInt("days"), weeks(drinks))
                },
                drinksToday = root.part("drinksToday")?.number("milliliters"),
                log = log.associate { it.getString("localDate") to foodDay(it) },
                today = log.firstOrNull { it.getString("localDate") == header.today }?.takeIf { foodDay(it) != FoodDay.EXCLUDED }?.number("kcal"),
                // The last date does not count what is excluded. The other parts do, except for a past day of drinks excluded as a whole.
                everLogged = log.isNotEmpty() || listOf("lastLogged", "drinks", "drinksToday").any { !root.isNull(it) },
                todayExcluded = root.part("drinksToday")?.isNull("milliliters") == true,
            )
        }

        private fun weeks(json: JSONObject): List<ChartPoint>? =
            if (json.isNull("weeks")) null
            else json.getJSONArray("weeks").objects().map { ChartPoint(it.getString("from"), it.getString("to"), it.number("value")) }

        /** Null where one of the three has no average. */
        private fun averageMacros(json: JSONObject): Macros? {
            val (protein, carbs, fat) = listOf("protein", "carbs", "fat").map { json.getJSONObject(it).number("value") ?: return null }
            return macros(protein, carbs, fat, json.getJSONObject("shares")).copy(days = json.getJSONObject("protein").getInt("days"))
        }
    }
}

/** What was eaten at one meal. [meal] is null for food that names none, and [names] has a null for food without a name. */
data class Meal(val meal: String?, val kcal: Double?, val names: List<String?>)

/** One day of the Nutrition page: `nutrition/day/:date`. */
data class NutritionDay(
    val localDate: String,
    val state: FoodDay?,
    val kcal: Double?,
    val standing: GlanceStanding?,
    val macros: Macros?,
    /** In the website's order. Food that is excluded by itself is not in here, as it is in no figure either. */
    val meals: List<Meal>,
    val drinksMilliliters: Double?,
    val drinks: Int,
    /** Whether something was logged that is excluded, by itself or with all the drinks of the day. */
    val someExcluded: Boolean,
) {
    val isNothing get() = state == null && kcal == null && macros == null && meals.isEmpty() && drinksMilliliters == null

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): NutritionDay {
            val root = JSONObject(json)
            fun counted(of: JSONObject) = of.isNull("excludedBy")
            val meals = root.getJSONArray("meals").objects()
            val drinks = root.getJSONArray("drinks").objects()
            return NutritionDay(
                localDate = root.getString("localDate"),
                state = foodDay(root),
                kcal = root.number("kcal"),
                standing = standing(root),
                macros = root.part("macros")?.let { macros(it.getDouble("protein"), it.getDouble("carbs"), it.getDouble("fat"), it.getJSONObject("shares")) },
                meals = meals.mapNotNull { meal ->
                    val foods = meal.getJSONArray("foods").objects().filter(::counted)
                    if (foods.isEmpty()) return@mapNotNull null
                    Meal(
                        if (meal.isNull("meal")) null else meal.getString("meal"), meal.number("kcal"),
                        foods.map { if (it.isNull("name")) null else it.getString("name") },
                    )
                },
                drinksMilliliters = root.number("drinksMilliliters"),
                drinks = drinks.count(::counted),
                someExcluded = (drinks + meals.flatMap { it.getJSONArray("foods").objects() }).any { !counted(it) } ||
                    (drinks.isNotEmpty() && root.isNull("drinksMilliliters")),
            )
        }
    }
}

private fun macros(protein: Double, carbs: Double, fat: Double, shares: JSONObject) =
    Macros(protein, carbs, fat, shares.getInt("protein"), shares.getInt("carbs"), shares.getInt("fat"))

private fun foodDay(json: JSONObject): FoodDay? = when (if (json.isNull("state")) null else json.getString("state")) {
    "logged" -> FoodDay.LOGGED
    "partly" -> FoodDay.PARTLY
    "confirmed" -> FoodDay.CONFIRMED
    "excluded" -> FoodDay.EXCLUDED
    "today" -> FoodDay.TODAY
    else -> null
}

private fun datesBetween(from: String, to: String): List<String> {
    val last = LocalDate.parse(to)
    return generateSequence(LocalDate.parse(from)) { it.plusDays(1) }.takeWhile { it <= last }.map { it.toString() }.toList()
}
