package com.haelan.android.dashboard

import org.json.JSONException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** Against what the route answers (apps/server/test/android-dashboard-fixture.test.ts). */
class BodyAgeTest {

    private fun fixture(name: String) =
        checkNotNull(javaClass.getResourceAsStream("/dashboard/$name")) { "$name is not there" }.bufferedReader().readText()

    @Test
    fun `a body age has its years and how far it is from the calendar`() {
        assertEquals(BodyAge(years = 33.0, gap = -9.4), bodyAgeOf(fixture("body-age.json")))
    }

    @Test
    fun `somebody with too little for a body age has none`() {
        assertNull(bodyAgeOf(fixture("two-days-body-age.json")))
        assertNull(bodyAgeOf("""{"current":null}"""))
    }

    @Test
    fun `a field this app does not know changes nothing`() {
        val body = JSONObject(fixture("body-age.json")).put("later", 1)
        body.getJSONObject("current").put("later", "x")
        assertEquals(BodyAge(years = 33.0, gap = -9.4), bodyAgeOf(body.toString()))
    }

    @Test
    fun `another answer is not a body age`() {
        assertThrows(JSONException::class.java) { bodyAgeOf("""{"kg":84}""") }
        assertThrows(JSONException::class.java) { bodyAgeOf("<html>") }
    }
}
