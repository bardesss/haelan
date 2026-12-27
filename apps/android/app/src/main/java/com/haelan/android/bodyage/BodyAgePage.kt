package com.haelan.android.bodyage

import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import org.json.JSONException
import org.json.JSONObject

/** What moves the body age, by the server's name for it. */
enum class FactorKey(internal val wire: String) {
    VO2_MAX("vo2Max"),
    RESTING_HEART_RATE("restingHeartRate"),
    ACTIVITY("activity"),
    BEDTIME("sleepRegularity"),
    STRENGTH("strength"),
}

/** One factor with a value: how many [years] it adds, or takes away below zero. */
data class Factor(val key: FactorKey, val value: Double, val years: Double)

/** The body age over the days up to [endDate]; [gap] is how far it is from the calendar age, below zero for younger. */
data class CurrentAge(val endDate: String, val bodyAge: Double, val gap: Double, val factors: List<Factor>)

/** A calendar month, "2026-08", as the days up to its [endDate] made it. */
data class MonthAge(val month: String, val endDate: String, val bodyAge: Double, val calendarAge: Double)

/** What somebody can lack for a body age. */
enum class Missing(internal val wire: String) { BIRTH_DATE("birthDate"), SEX("sex"), VO2_MAX("vo2Max") }

/**
 * What `body-age` answers, core's BodyAgeRead (packages/core/src/query/bodyAgeRead.ts), as far as the
 * app draws it. Without a [current] there is no body age: [missing] says what it lacks, and is empty
 * for somebody who was never measured. [factors][CurrentAge.factors] keep the server's order; one
 * without a value does not count and is left out.
 */
data class BodyAgePage(
    val current: CurrentAge?,
    val missing: Set<Missing>,
    val months: List<MonthAge>,
    val windowDays: Int,
    val vo2LookbackDays: Int,
) {
    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): BodyAgePage {
            val body = JSONObject(json)
            if (!body.has("current")) throw JSONException("not a body age")
            val current = body.part("current")
            val enough = current?.getBoolean("enough") == true
            val method = body.getJSONObject("method")
            return BodyAgePage(
                current = if (current != null && enough) currentAge(current) else null,
                missing = if (current != null && !enough) missing(current) else emptySet(),
                months = body.getJSONArray("months").objects().map {
                    MonthAge(it.getString("month"), it.getString("endDate"), it.getDouble("bodyAge"), it.getDouble("calendarAge"))
                },
                windowDays = method.getInt("windowDays"),
                vo2LookbackDays = method.getInt("vo2LookbackDays"),
            )
        }
    }
}

private fun currentAge(json: JSONObject) = CurrentAge(
    endDate = json.getString("endDate"),
    bodyAge = json.getDouble("bodyAge"),
    gap = json.getDouble("gap"),
    factors = json.getJSONArray("factors").objects().mapNotNull { factor ->
        // A factor this app has no name for cannot be shown.
        val key = FactorKey.entries.firstOrNull { it.wire == factor.getString("key") } ?: return@mapNotNull null
        Factor(key, factor.number("value") ?: return@mapNotNull null, factor.getDouble("years"))
    },
)

private fun missing(json: JSONObject): Set<Missing> {
    val names = json.getJSONArray("missing")
    val given = (0 until names.length()).map(names::getString)
    return Missing.entries.filter { it.wire in given }.toSet()
}
