package com.haelan.android.glance.geometry

import com.haelan.android.glance.GlanceNightSegment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HypnogramTest {

    private val minute = 60_000L
    private val bed = 1_787_175_600_000L

    private fun segment(stage: String, from: Long, to: Long) = GlanceNightSegment(stage, bed + from * minute, bed + to * minute)

    @Test
    fun `a night whose first segment starts after bedtime opens on a gap`() {
        // Asleep at bed + 20, the last stage ending at bed + 100: 100 minutes over a 100 wide plot.
        val night = listOf(segment("LIGHT", 20, 50), segment("DEEP", 50, 80), segment("AWAKE", 80, 100))
        val layout = hypnogramLayout(night, bed, width = 100f)
        assertEquals(
            listOf(
                HypnoBlock(HypnoStage.LIGHT, 20f, 50f),
                HypnoBlock(HypnoStage.DEEP, 50f, 80f),
                HypnoBlock(HypnoStage.AWAKE, 80f, 100f),
            ),
            layout.blocks,
        )
    }

    @Test
    fun `deep is the lowest row and awake the highest`() {
        assertEquals(listOf(0, 1, 2, 3), listOf(HypnoStage.AWAKE, HypnoStage.REM, HypnoStage.LIGHT, HypnoStage.DEEP).map { it.row })
        assertEquals(HypnogramLayout.ROWS - 1, HypnoStage.DEEP.row)
    }

    @Test
    fun `an unstaged segment is a gap, not a guessed stage`() {
        val night = listOf(segment("LIGHT", 0, 30), segment("ASLEEP", 30, 60), segment("REM", 60, 90), segment("RESTLESS", 90, 120))
        val layout = hypnogramLayout(night, bed, width = 90f)
        // The width ends where the last staged segment does, 90 minutes in.
        assertEquals(listOf(HypnoBlock(HypnoStage.LIGHT, 0f, 30f), HypnoBlock(HypnoStage.REM, 60f, 90f)), layout.blocks)
    }

    @Test
    fun `a night never staged has no blocks`() {
        val layout = hypnogramLayout(listOf(segment("ASLEEP", 0, 400)), bed, 100f)
        assertTrue(layout.blocks.isEmpty())
    }
}
