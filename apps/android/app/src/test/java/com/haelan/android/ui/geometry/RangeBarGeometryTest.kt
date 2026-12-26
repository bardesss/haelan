package com.haelan.android.ui.geometry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RangeBarGeometryTest {

    @Test
    fun `the usual range is always the middle half`() {
        assertEquals(0.25f, rangeMark(0.0, 0.0, 10.0)!!, 0.001f)
        assertEquals(0.5f, rangeMark(5.0, 0.0, 10.0)!!, 0.001f)
        assertEquals(0.75f, rangeMark(-20.0, -40.0, -20.0)!!, 0.001f)
    }

    @Test
    fun `a value far outside stays whole at its own end`() {
        assertEquals(0.96f, rangeMark(99.0, 0.0, 10.0)!!, 0.001f)
        assertEquals(0.04f, rangeMark(-99.0, 0.0, 10.0)!!, 0.001f)
    }

    @Test
    fun `a range of one value has a middle and two ends`() {
        assertEquals(0.5f, rangeMark(7.0, 7.0, 7.0)!!, 0.001f)
        assertEquals(0.04f, rangeMark(6.0, 7.0, 7.0)!!, 0.001f)
        assertEquals(0.96f, rangeMark(8.0, 7.0, 7.0)!!, 0.001f)
    }

    @Test
    fun `no real range has no mark`() {
        assertNull(rangeMark(5.0, 10.0, 0.0))
        assertNull(rangeMark(5.0, Double.NaN, 10.0))
    }
}
