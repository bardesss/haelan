package com.haelan.android.ui.geometry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ZoneBarGeometryTest {

    private fun widths(parts: List<ClosedFloatingPointRange<Float>?>) = parts.map { part -> part?.let { it.endInclusive - it.start } }

    @Test
    fun `parts are as wide as their share of what the gaps leave`() {
        val parts = zoneParts(listOf(50.0, 30.0, 20.0), 104f, gap = 2f, least = 4f)
        assertEquals(listOf(50f, 30f, 20f), widths(parts).map { Math.round(it!!).toFloat() })
        assertEquals(0f, parts.first()!!.start, 0f)
        assertEquals(parts[0]!!.endInclusive + 2f, parts[1]!!.start, 0.01f)
        assertEquals(104f, parts.last()!!.endInclusive, 0.01f)
    }

    @Test
    fun `one minute among many can still be seen, and the bar stays as wide`() {
        val parts = zoneParts(listOf(500.0, 400.0, 1.0), 204f, gap = 2f, least = 6f)
        assertEquals(6f, widths(parts)[2]!!, 0.01f)
        assertTrue(widths(parts)[0]!! > widths(parts)[1]!!)
        assertEquals(204f, parts.last()!!.endInclusive, 0.01f)
    }

    @Test
    fun `a zone without minutes has no part and no gap`() {
        val parts = zoneParts(listOf(10.0, 0.0, 10.0), 102f, gap = 2f, least = 4f)
        assertNull(parts[1])
        assertEquals(listOf(50f, null, 50f), widths(parts))
        assertEquals(52f, parts[2]!!.start, 0.01f)
    }

    @Test
    fun `nothing in any zone is no bar, and a bar too narrow stays inside itself`() {
        assertEquals(listOf(null, null), zoneParts(listOf(0.0, 0.0), 100f, 2f, 4f))
        assertEquals(6f, zoneParts(listOf(9.0, 1.0), 6f, gap = 2f, least = 4f).last()!!.endInclusive, 0.01f)
    }
}
