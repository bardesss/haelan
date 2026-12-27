package com.haelan.android.nutrition

import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class NutritionWordsTest {

    private val english = NutritionWords(ENGLISH, Locale.ENGLISH)
    private val dutch = NutritionWords(DUTCH, DUTCH_LOCALE)

    private val week = NutritionAnswers.period("7days")
    private val saturday = NutritionAnswers.day("day-saturday")
    private val today = "2026-09-06"

    /** A space that never breaks a line reads as any other here. */
    private fun String.plain() = replace('\u00a0', ' ')

    private fun log(vararg states: Pair<String, String>): JSONObject.() -> Unit = {
        getJSONObject("calories").getJSONObject("figure").put("value", JSONObject.NULL)
        put("log", JSONArray(states.map { (date, state) -> JSONObject(mapOf("localDate" to date, "state" to state, "kcal" to 480)) }))
    }

    @Test
    fun `an average says where it stands and how many days it rests on`() {
        assertEquals("Above your usual · 5 logged days", english.average(week.calories!!))
        assertEquals("Boven je gebruikelijke bereik · 5 gelogde dagen", dutch.average(week.calories!!))
        val first = NutritionAnswers.period("two-days-7days").calories!!
        assertEquals("1 logged day", english.average(first))
        assertEquals("1 gelogde dag", dutch.average(first))
    }

    @Test
    fun `amounts are worded as the website words them`() {
        assertEquals("2,280 kcal", english.kcal(2280.0).toString().plain())
        assertEquals("2.280 kcal", dutch.kcal(2280.0).toString().plain())
        assertEquals("1.4 L", english.drunk(1400.0).toString().plain())
        assertEquals("1,4 L", dutch.drunk(1400.0).toString().plain())
        assertEquals("96 g · 19 %", english.macro(96.0, 19).plain())
        assertEquals("on 5 of 6 days", english.onDays(5, 6))
        assertEquals("op 5 van 6 dagen", dutch.onDays(5, 6))
        assertNull(english.onDays(6, 6))
    }

    @Test
    fun `a period names its dates unless it ends today`() {
        assertEquals("Calories a day", english.periodLabel(week.header, today))
        val before = week.header.copy(from = "2026-08-24", to = "2026-08-30")
        assertEquals("Aug 24 – Aug 30 · Calories a day", english.periodLabel(before, today))
        assertEquals("24 aug – 30 aug · Calorieën per dag", dutch.periodLabel(before, today))
        assertEquals("Aug 24 – Aug 30", english.dates(before, today))
        assertNull(english.dates(week.header, today))
        assertEquals("Calories, Aug 24 to Aug 30", english.spoken(before))
    }

    @Test
    fun `the caption names only the bars there are`() {
        assertEquals("Striped: partly logged, not counted\nOutlined: today so far, 480 kcal", english.caption(week.bars, today)!!.plain())
        assertEquals("Gestreept: deels gelogd, telt niet mee\nOmlijnd: vandaag tot nu toe, 480 kcal", dutch.caption(week.bars, today)!!.plain())
        assertEquals("Outlined: today so far, 480 kcal", english.caption(NutritionAnswers.period("two-days-7days").bars, today)!!.plain())
        assertNull(english.caption(NutritionAnswers.period("12months").bars, today))
    }

    @Test
    fun `without an average the page says why`() {
        fun of(vararg states: Pair<String, String>) = NutritionAnswers.period("7days", log(*states))
        assertNull(english.instead(week))
        assertNull(english.instead(NutritionAnswers.period("drinks-7days")))
        assertNull(english.instead(NutritionAnswers.period("nothing-7days")))
        assertEquals("The only finished day with food looks partly logged", english.instead(of(today to "today", "2026-09-05" to "partly")))
        assertEquals("Every finished day with food looks partly logged", english.instead(of("2026-09-04" to "partly", "2026-09-05" to "partly")))
        assertEquals("Elke afgeronde dag met eten is uitgesloten, dus er is geen gemiddelde", dutch.instead(of("2026-09-04" to "excluded", "2026-09-05" to "excluded")))
        assertEquals("No finished day has calories that count", english.instead(of("2026-09-04" to "excluded", "2026-09-05" to "partly")))
        // Drinks of a finished day are something finished too.
        assertEquals("No finished day has calories that count", english.instead(of(today to "today")))
        val fresh = NutritionAnswers.period("7days") { log(today to "today").invoke(this); put("drinks", JSONObject.NULL) }
        assertEquals("No finished day yet", english.instead(fresh))
    }

    @Test
    fun `food without calories next to drinks has no sentence, and alone it has`() {
        val with = NutritionAnswers.period("drinks-7days") { put("log", JSONArray("""[{"localDate":"2026-09-05","kcal":null,"state":"logged"}]""")) }
        assertNull(english.instead(with))
        val alone = NutritionAnswers.period("nothing-7days") { put("log", JSONArray("""[{"localDate":"2026-09-05","kcal":null,"state":"logged"}]""")) }
        assertEquals("No finished day has calories that count", english.instead(alone))
    }

    @Test
    fun `drinks that are all excluded say so`() {
        val excluded = NutritionAnswers.period("drinks-7days") { getJSONObject("drinks").getJSONObject("figure").put("value", JSONObject.NULL) }
        assertEquals("Every drink you logged is excluded, so there is no average", english.drinksInstead(excluded))
        assertEquals("Al het drinken dat je logde is uitgesloten, dus er is geen gemiddelde", dutch.drinksInstead(excluded))
        assertNull("it is no reason about the calories", english.instead(excluded))
        assertNull(english.drinksInstead(week))
    }

    @Test
    fun `the macros say what their numbers are, and on how many days they rest`() {
        val macros = week.macros!!
        assertEquals("Grams a day, and share of the calories", english.macros(macros, 5))
        assertEquals("Grams a day, and share of the calories · on 5 of 6 days", english.macros(macros, 6))
        assertEquals("Gram, en aandeel in de calorieën", dutch.macros(saturday.macros!!, null))
        assertEquals("Protein 0 g · Carbs 0 g · Fat 0 g", english.withoutShares(Macros(0.0, 0.0, 0.0, 0, 0, 0)).plain())
    }

    @Test
    fun `what was burned is of the same day or days`() {
        assertEquals("on that same day", english.burned(1))
        assertEquals("per dag, op dezelfde dagen", dutch.burned(5))
    }

    @Test
    fun `today says so far`() {
        assertEquals("Today · so far", english.dayAlone(NutritionAnswers.day("day-today"), today))
        assertEquals("za 5 sep", dutch.dayAlone(saturday, today))
        val running = NutritionAnswers.day("day-today")
        assertEquals("Today · Calories", english.dayLabel(running.localDate, today))
        assertEquals("So far", english.dayDetail(running, today))
        assertEquals("Vandaag · Calorieën", dutch.dayLabel(running.localDate, today))
        assertEquals("Tot nu toe", dutch.dayDetail(running, today))
    }

    @Test
    fun `a stored page of a day that is over does not call it today`() {
        // Not known, or already the day after.
        for (now in listOf(null, "2026-09-07")) {
            assertEquals("Aug 31 – Sep 6 · Calories a day", english.periodLabel(week.header, now))
            assertEquals("Striped: partly logged, not counted\nOutlined: Sun, Sep 6 so far, 480 kcal", english.caption(week.bars, now)!!.plain())
            assertEquals("Gestreept: deels gelogd, telt niet mee\nOmlijnd: zo 6 sep, tot dan toe 480 kcal", dutch.caption(week.bars, now)!!.plain())
            assertEquals("Sun, Sep 6 · Calories", english.dayLabel(today, now))
            val running = NutritionAnswers.day("day-today")
            assertEquals("Sun, Sep 6 · so far", english.dayAlone(running, now))
            assertEquals("zo 6 sep · tot dan toe", dutch.dayAlone(running, now))
            assertEquals("Tot dan toe", dutch.dayDetail(running, now))
            assertEquals("zo 6 sep · tot dan toe", dutch.drunkSoFar(today, now))
            assertEquals("Sun, Sep 6 · so far", english.drunkSoFar(today, now))
        }
        assertEquals("So far", english.drunkSoFar(today, today))
    }

    @Test
    fun `a day says where it stands, or that it is partly logged`() {
        assertEquals("Sat, Sep 5 · Calories", english.dayLabel(saturday.localDate, today))
        assertEquals("za 5 sep · Calorieën", dutch.dayLabel(saturday.localDate, today))
        assertEquals("Above your usual", english.dayDetail(saturday, today))
        assertEquals("Partly logged", english.dayDetail(NutritionAnswers.day("day-thursday"), today))
        assertEquals("Deels gelogd", dutch.dayDetail(NutritionAnswers.day("day-thursday"), today))
        assertNull(english.dayDetail(NutritionAnswers.day("two-days-saturday"), today))
    }

    @Test
    fun `a food without a meal goes under the website's heading for it`() {
        assertEquals(listOf("Breakfast", "Lunch", "Dinner", "Snacks", "No meal given"), saturday.meals.map(english::meal))
        assertEquals(listOf("Ontbijt", "Lunch", "Avondeten", "Tussendoortjes", "Zonder maaltijd"), saturday.meals.map(dutch::meal))
        assertEquals("Food without a name", english.foods(saturday.meals.last()))
        assertEquals("Eten zonder naam", dutch.foods(saturday.meals.last()))
    }

    @Test
    fun `a meal names three foods and counts the rest`() {
        assertEquals("Oats, Banana, Milk", english.foods(saturday.meals[0]))
        assertEquals("Pasta, Salad, Meatballs +2", english.foods(saturday.meals[2]))
        assertEquals("6 entries", english.entries(6))
        assertEquals("1 item", dutch.entries(1))
    }

    @Test
    fun `an empty page tells somebody new from an empty period`() {
        assertEquals("Nothing was logged.", english.nothing(everLogged = true, excluded = false))
        assertEquals("No food or drinks yet", english.nothing(everLogged = false, excluded = false))
        assertEquals("Nothing logged that counts.", english.nothing(everLogged = true, excluded = true))
    }
}
