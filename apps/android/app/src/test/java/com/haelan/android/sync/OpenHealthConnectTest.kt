package com.haelan.android.sync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Opening a screen of Health Connect, which can be gone by the time it is asked for. */
class OpenHealthConnectTest {

    private val logged = mutableListOf<String>()
    private val done = mutableListOf<String>()

    @Test
    fun `one that throws leads to the other way`() {
        openHealthConnect(logged::add, otherwise = { done += "otherwise" }) { throw SecurityException("the provider is updating") }
        assertEquals(listOf("otherwise"), done)
        assertTrue(logged.single(), "the provider is updating" in logged.single())
    }

    @Test
    fun `one that opens is all there is to it`() {
        openHealthConnect(logged::add, otherwise = { done += "otherwise" }) { done += "opened" }
        assertEquals(listOf("opened"), done)
        assertTrue(logged.isEmpty())
    }
}
