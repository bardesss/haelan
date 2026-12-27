package com.haelan.android.glance.geometry

import com.haelan.android.glance.GlanceNightSegment

// A night's stages, as the web's Hypnogram draws them (apps/web/src/charts/Hypnogram.tsx): stage
// blocks on four rows, x on clock time from bedtime.

/** A drawn stage and its row, counted from the top: awake highest, deep lowest. */
enum class HypnoStage(val row: Int) { AWAKE(0), REM(1), LIGHT(2), DEEP(3) }

/** One stage's block, from [left] to [right] across the width it was laid out in. */
data class HypnoBlock(val stage: HypnoStage, val left: Float, val right: Float)

data class HypnogramLayout(val blocks: List<HypnoBlock>) {
    companion object {
        /** How many rows the blocks sit on. */
        const val ROWS = 4

        /** How much of its row a block fills in the compact form. */
        const val BLOCK_SHARE = 0.75f
    }
}

// The night drawn when it has no staged segment to end on, the web's own 480 minute fallback.
private const val EMPTY_SPAN_MS = 480 * 60_000L

/**
 * The four staged stages by the server's word, or null for anything else. ASLEEP and RESTLESS, the
 * classic unstaged pair, are dropped rather than drawn as light, leaving a gap: a device reporting a
 * value nobody staged is not a stage to guess (apps/web/src/data/nights.ts's stageOf).
 */
fun hypnoStageOf(raw: String): HypnoStage? = when (raw) {
    "DEEP" -> HypnoStage.DEEP
    "LIGHT" -> HypnoStage.LIGHT
    "REM" -> HypnoStage.REM
    "AWAKE" -> HypnoStage.AWAKE
    else -> null
}

/**
 * The night's blocks across [width], x zero at bedtime ([startMs], the night's own start) and the
 * right edge where the last staged segment ends, so a night whose first segment begins after bedtime
 * opens on a gap.
 */
fun hypnogramLayout(segments: List<GlanceNightSegment>, startMs: Long, width: Float): HypnogramLayout {
    val staged = segments.mapNotNull { segment -> hypnoStageOf(segment.stage)?.let { it to segment } }
    val spanMs = (staged.lastOrNull()?.second?.endMs?.minus(startMs) ?: EMPTY_SPAN_MS).toFloat()
    val blocks = staged.map { (stage, segment) ->
        HypnoBlock(stage, (segment.startMs - startMs) / spanMs * width, (segment.endMs - startMs) / spanMs * width)
    }
    return HypnogramLayout(blocks)
}
