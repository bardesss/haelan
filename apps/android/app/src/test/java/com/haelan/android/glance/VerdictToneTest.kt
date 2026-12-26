package com.haelan.android.glance

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VerdictToneTest {

    @Test
    fun `a judged value keeps its judgement, on either side of its usual`() {
        assertEquals(VerdictTone.BETTER, verdictTone(GlanceJudgement.BETTER, GlanceStanding.ABOVE))
        // A lower resting heart rate is the better one.
        assertEquals(VerdictTone.BETTER, verdictTone(GlanceJudgement.BETTER, GlanceStanding.BELOW))
        assertEquals(VerdictTone.WORSE, verdictTone(GlanceJudgement.WORSE, GlanceStanding.BELOW))
        assertEquals(VerdictTone.WORSE, verdictTone(GlanceJudgement.WORSE, GlanceStanding.ABOVE))
    }

    @Test
    fun `a value judged neither way is marked only outside its usual`() {
        assertEquals(VerdictTone.OUTSIDE, verdictTone(null, GlanceStanding.ABOVE))
        assertEquals(VerdictTone.OUTSIDE, verdictTone(null, GlanceStanding.BELOW))
        assertNull(verdictTone(null, GlanceStanding.WITHIN))
        assertNull(verdictTone(null, null))
    }
}
