package com.haelan.android.glance.geometry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DialsTest {

    @Test
    fun `the ring fills its share of 100 from noon`() {
        assertEquals(RingSweep(-90f, 223.2f), ringSweep(62.0))
        assertEquals(RingSweep(-90f, 360f), ringSweep(100.0))
        assertNull(ringSweep(null))
    }
}
