package com.haelan.android.ui.format

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class DifferenceTextTest {

    private fun en(difference: Double) = differenceText("sleep_temperature", difference, "celsius", 1, ENGLISH, Locale.ENGLISH).toString()

    @Test
    fun `a difference has its sign, and none when it reads as nothing`() {
        assertEquals("+0.2\u00A0°C", en(0.2))
        assertEquals("-1.3\u00A0°C", en(-1.3))
        assertEquals("0.0\u00A0°C", en(0.0))
        assertEquals("0.0\u00A0°C", en(-0.04))
        assertEquals("+0,2\u00A0°C", differenceText("sleep_temperature", 0.2, "celsius", 1, DUTCH, DUTCH_LOCALE).toString())
    }
}
