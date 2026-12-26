package com.haelan.android.dashboard

import com.haelan.android.pages.PageKey
import org.json.JSONException
import org.json.JSONObject

internal val BODY_AGE = PageKey("body-age")

/** The body age of today, in years; [gap] is how far it is from the calendar age, below zero for younger. */
data class BodyAge(val years: Double, val gap: Double)

/** From a `body-age` answer. Null while there is too little to work one out from. Throws [JSONException] on another answer. */
fun bodyAgeOf(json: String): BodyAge? {
    val body = JSONObject(json)
    if (!body.has("current")) throw JSONException("not a body age")
    if (body.isNull("current")) return null
    val current = body.getJSONObject("current")
    return if (current.getBoolean("enough")) BodyAge(current.getDouble("bodyAge"), current.getDouble("gap")) else null
}
