package com.haelan.android.glance

/** The colour a verdict takes: [BETTER] in `positive`, [WORSE] and [OUTSIDE] in `negative`. */
enum class VerdictTone { BETTER, WORSE, OUTSIDE }

/**
 * The web's verdictTone (apps/web/src/charts/base.ts): a judged value keeps its judgement, and one
 * judged neither way, such as a bedtime, is marked when it sits outside its usual. Null inside the
 * usual, or with nothing to stand against. Colour only: the words or the strip's shaded usual beside
 * it say which side.
 */
fun verdictTone(judged: GlanceJudgement?, standing: GlanceStanding?): VerdictTone? = when (judged) {
    GlanceJudgement.BETTER -> VerdictTone.BETTER
    GlanceJudgement.WORSE -> VerdictTone.WORSE
    null -> when (standing) {
        GlanceStanding.ABOVE, GlanceStanding.BELOW -> VerdictTone.OUTSIDE
        GlanceStanding.WITHIN, null -> null
    }
}
