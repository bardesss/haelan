package com.haelan.android.nutrition

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.pages.PageKey
import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The answers the server really gives (apps/server/test/android-nutrition-fixture.test.ts). */
internal object NutritionAnswers {
    fun json(name: String) = JSONObject(
        checkNotNull(javaClass.getResourceAsStream("/nutrition/$name.json")) { "no fixture $name" }.bufferedReader().use { it.readText() },
    )

    fun period(name: String, edit: JSONObject.() -> Unit = {}) = NutritionPeriod.parse(json(name).apply(edit).toString())
    fun day(name: String, edit: JSONObject.() -> Unit = {}) = NutritionDay.parse(json(name).apply(edit).toString())
}

class NutritionPageTest {

    private val week = NutritionAnswers.period("7days")
    private val year = NutritionAnswers.period("12months")
    private val saturday = NutritionAnswers.day("day-saturday")

    @Test
    fun `a page is asked by its last day`() {
        assertEquals(PageKey("nutrition/period?range=30days&anchor=2026-09-06"), nutritionKey(Span.DAYS_30, "2026-09-06"))
        assertEquals(PageKey("nutrition/day/2026-09-05"), nutritionDayKey("2026-09-05"))
    }

    @Test
    fun `a period has everything the page draws`() {
        assertEquals("2026-08-31" to "2026-09-06", week.header.from to week.header.to)
        assertEquals(2280.0, week.calories!!.figure.value!!, 0.0)
        assertEquals(GlanceStanding.ABOVE, week.calories!!.figure.standing)
        assertEquals(2460.0, week.burned!!, 0.0)
        assertEquals(Macros(96.0, 236.0, 74.0, 19, 47, 34, days = 5), week.macros)
        assertEquals(1400.0, week.drinks!!.figure.value!!, 0.0)
        assertEquals(5, week.drinks!!.days)
        assertEquals(500.0, week.drinksToday!!, 0.0)
        assertEquals(480.0, week.today!!, 0.0)
        assertTrue(week.everLogged)
        assertFalse(week.isNothing)
    }

    @Test
    fun `a partly logged day is not in the average`() {
        val calories = week.calories!!
        // Saturday, Friday, Wednesday, Tuesday and Monday: not the partly logged Thursday, nor today.
        assertEquals(5, calories.days)
        assertEquals(mapOf("2026-09-03" to 480.0), week.partly)
        assertEquals(FoodDay.PARTLY, week.log["2026-09-03"])
        assertNull(calories.points.first { it.from == "2026-09-03" }.value)
        // The server's own number, however many bars there are.
        val fewer = NutritionAnswers.period("7days") { getJSONObject("calories").put("loggedDays", 3) }
        assertEquals(3, fewer.calories!!.days)
    }

    @Test
    fun `every day has a bar of its own kind`() {
        assertEquals(
            listOf(
                2070.0 to BarKind.COUNTED, 2430.0 to BarKind.COUNTED, 2350.0 to BarKind.COUNTED, 480.0 to BarKind.PARTLY,
                2140.0 to BarKind.COUNTED, 2410.0 to BarKind.COUNTED, 480.0 to BarKind.TODAY,
            ),
            week.bars.map { (point, kind) -> point.value to kind },
        )
        assertEquals(1970.0 to 2330.0, week.bars.first().first.let { it.low to it.high })
    }

    @Test
    fun `an excluded today has no bar`() {
        val excluded = NutritionAnswers.period("7days") { getJSONArray("log").getJSONObject(0).put("state", "excluded") }
        assertNull(excluded.bars.last().first.value)
        assertEquals(FoodDay.EXCLUDED, excluded.log["2026-09-06"])
    }

    @Test
    fun `a year is drawn by the page's own weeks, with their usual`() {
        val calories = year.calories!!
        assertEquals(calories.weeks!!.size, year.bars.size)
        assertTrue(year.bars.all { it.second == BarKind.COUNTED })
        val last = calories.points.last()
        assertEquals(2250.0, last.value!!, 0.0)
        assertEquals(2100.0 to 2210.0, last.low to last.high)
        assertEquals(GlanceStanding.ABOVE, last.standing)
        assertEquals(calories.points, calories.chart("Calories")!!.points)
    }

    @Test
    fun `a week too thin to be judged is still a bar`() {
        val thin = NutritionAnswers.period("12months") {
            val weekly = getJSONObject("calories").getJSONObject("figure").getJSONArray("weekly")
            weekly.getJSONObject(weekly.length() - 1).put("value", JSONObject.NULL)
        }
        val last = thin.calories!!.points.last()
        assertEquals(2250.0, last.value!!, 0.0)
        assertNull(last.standing)
        assertNull(last.low)
    }

    @Test
    fun `never green or red`() {
        // Even if a server judged food, nothing drawn from it carries that.
        val judged = NutritionAnswers.period("7days") {
            for (part in listOf("calories", "drinks")) {
                val figure = getJSONObject(part).getJSONObject("figure").put("judged", "worse")
                val daily = figure.getJSONArray("daily")
                for (i in 0 until daily.length()) daily.getJSONObject(i).put("judged", "better")
            }
        }
        assertTrue(judged.calories!!.figure.daily.any { it.judged != null })
        for (intake in listOf(judged.calories!!, judged.drinks!!)) assertTrue(intake.chart("")!!.points.all { it.judged == null })
        assertTrue(judged.bars.all { it.first.judged == null })
    }

    @Test
    fun `two days of data are drawn as days, also over a year`() {
        val first = NutritionAnswers.period("two-days-7days")
        assertEquals(1830.0, first.calories!!.figure.value!!, 0.0)
        assertEquals(1, first.calories!!.days)
        assertNull(first.macros)
        assertNull(first.burned)
        assertEquals(listOf(1830.0, 480.0), first.bars.mapNotNull { it.first.value })
        val twelve = NutritionAnswers.period("two-days-12months")
        assertEquals(listOf("2026-09-05" to 1830.0), twelve.bars.map { it.first.from to it.first.value })
        // The server sends no days of the drinks over a year, so there is no chart of them.
        assertEquals(1200.0, twelve.drinks!!.figure.value!!, 0.0)
        assertNull(twelve.drinks!!.chart("Drinks"))
    }

    @Test
    fun `drinks only - no calories card`() {
        val drinks = NutritionAnswers.period("drinks-7days")
        assertNull(drinks.calories)
        assertTrue(drinks.bars.isEmpty())
        assertEquals(1400.0, drinks.drinks!!.figure.value!!, 0.0)
        assertFalse(drinks.isNothing)
        val day = NutritionAnswers.day("drinks-saturday")
        assertNull(day.kcal)
        assertNull(day.state)
        assertEquals(1200.0, day.drinksMilliliters!!, 0.0)
        assertFalse(day.isNothing)
    }

    @Test
    fun `somebody who never logged has nothing`() {
        val nothing = NutritionAnswers.period("nothing-7days")
        assertTrue(nothing.isNothing)
        assertFalse(nothing.everLogged)
        assertTrue(NutritionAnswers.day("nothing-saturday").isNothing)
    }

    @Test
    fun `excluded drinks are no figure, but somebody did log them`() {
        val excluded = NutritionAnswers.period("drinks-7days") {
            getJSONObject("drinks").getJSONObject("figure").put("value", JSONObject.NULL)
            put("drinksToday", JSONObject.NULL).put("lastLogged", JSONObject.NULL)
        }
        assertTrue(excluded.isNothing)
        assertTrue(excluded.everLogged)
        val today = NutritionAnswers.period("nothing-7days") { put("drinksToday", JSONObject("""{"milliliters":null}""")) }
        assertNull(today.drinksToday)
        assertTrue(today.everLogged)
        assertTrue(today.todayExcluded)
        assertFalse(week.todayExcluded)
    }

    @Test
    fun `a day has everything the page draws`() {
        assertEquals("2026-09-05", saturday.localDate)
        assertEquals(FoodDay.LOGGED, saturday.state)
        assertEquals(2410.0, saturday.kcal!!, 0.0)
        assertEquals(GlanceStanding.ABOVE, saturday.standing)
        assertEquals(Macros(104.0, 251.0, 82.0, 19, 47, 34), saturday.macros)
        assertEquals(1800.0, saturday.drinksMilliliters!!, 0.0)
        assertEquals(6, saturday.drinks)
        assertEquals(listOf("breakfast", "lunch", "dinner", "snacks", null), saturday.meals.map { it.meal })
        assertEquals(Meal("breakfast", 480.0, listOf("Oats", "Banana", "Milk")), saturday.meals.first())
        assertEquals(Meal(null, 80.0, listOf(null)), saturday.meals.last())
    }

    @Test
    fun `what the person excluded is left out`() {
        // The lunch of the fixture also has a soup, excluded by itself.
        assertEquals(Meal("lunch", 540.0, listOf("Bread with cheese")), saturday.meals[1])
        val none = NutritionAnswers.day("day-thursday") {
            getJSONArray("meals").getJSONObject(0).getJSONArray("foods").getJSONObject(0).put("excludedBy", "o1")
            getJSONArray("drinks").getJSONObject(0).put("excludedBy", "o2")
        }
        assertTrue(none.meals.isEmpty())
        assertTrue(none.someExcluded)
        assertFalse(NutritionAnswers.day("day-thursday").someExcluded)
        // All drinks of a day at once: the server still lists them, without a total.
        assertTrue(NutritionAnswers.day("drinks-saturday") { put("drinksMilliliters", JSONObject.NULL) }.someExcluded)
        assertEquals(0, none.drinks)
    }

    @Test
    fun `unknown fields are ignored and unknown words are no word`() {
        val period = NutritionAnswers.period("7days") {
            put("later", 1)
            getJSONArray("log").getJSONObject(1).put("state", "guessed")
        }
        assertNull(period.log["2026-09-05"])
        val day = NutritionAnswers.day("day-saturday") { put("later", 1).put("state", "guessed").put("standing", "beside") }
        assertNull(day.state)
        assertNull(day.standing)
        assertEquals(2410.0, day.kcal!!, 0.0)
    }

    @Test
    fun `another answer is refused`() {
        assertThrows(JSONException::class.java) { NutritionPeriod.parse("""{"period":{}}""") }
        assertThrows(JSONException::class.java) { NutritionDay.parse("{}") }
    }
}
