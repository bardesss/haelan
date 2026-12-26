package com.haelan.android.glance.ui

import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.FirstBaseline
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.GlanceDay
import com.haelan.android.glance.PaceStanding
import com.haelan.android.glance.VerdictTone
import com.haelan.android.glance.WorkoutSession
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.StripKind
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.format.TodayLine
import com.haelan.android.glance.geometry.showsStrip
import com.haelan.android.glance.geometry.traceWindow

/**
 * Today, the web's TodayCard: steps and active minutes side by side, the line under them (a
 * finished day's verdict, today's pace, or the so-far line), the seven-day steps strip, the heart
 * rate trace from local midnight with the workouts shaded on it, and the workouts themselves, each
 * row opening its own page. A finished day is the same card for a day already over: "That day"
 * with its date, and the trace across the whole day.
 */
@Composable
internal fun TodayCard(
    day: GlanceDay,
    today: String,
    finished: Boolean,
    text: CardText,
    onOpenDay: (String) -> Unit,
    onOpenPage: (path: String, title: String) -> Unit,
) {
    val words = text.words
    val colors = LocalGlanceColors.current
    val noReading = stringResource(if (finished) R.string.glance_no_reading_finished else R.string.glance_no_reading)
    val title = stringResource(if (finished) R.string.glance_today_that_day else R.string.glance_today_title)
    val line = words.todayLine(day, finished)
    DashCard(
        title = title,
        subtitle = if (finished) GlanceFormat.longDate(today, text.locale) else stringResource(R.string.glance_today_subtitle),
        link = CardLink(stringResource(R.string.glance_today_link), "/activity", title),
        onOpenPage = onOpenPage,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.Bottom) {
                Column {
                    CardLabel(stringResource(R.string.glance_today_steps))
                    Text(words.figure(day.steps) ?: noReading, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                }
                Column {
                    CardLabel(stringResource(R.string.glance_today_active_minutes))
                    Text(
                        buildAnnotatedString {
                            append(words.figure(day.activeMinutes) ?: noReading)
                            append(" ")
                            withStyle(SpanStyle(color = colors.textMuted, fontWeight = FontWeight.Normal)) {
                                append(stringResource(R.string.activity_units_min))
                            }
                        },
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
            line?.let { TodayLineText(it) }
        }
        if (showsStrip(day.steps.strip)) {
            val strip = words.stripText(StripKind.STEPS, day.steps, finished)
            val openNamed = stringResource(R.string.glance_open_day_named)
            Column {
                Strip(
                    days = day.steps.strip,
                    baseline = day.steps.baseline,
                    current = today,
                    formatValue = { words.value(it, day.steps.metric) },
                    label = strip.label,
                    // Printed above already, so a screen reader is not read the same sentence twice.
                    description = if (line is TodayLine.Usual) strip.caption else strip.description,
                    openLabel = { Strings.fill(openNamed, mapOf("date" to GlanceFormat.longDate(it, text.locale))) },
                    onOpenDay = onOpenDay,
                )
                Caption(strip.caption)
            }
        }
        if (day.heartRate.points.isNotEmpty()) {
            val window = traceWindow(today, finished, text.zone, day.heartRate.offsetMinutes)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                CardLabel(stringResource(if (finished) R.string.glance_today_heart_rate_whole_day else R.string.glance_today_heart_rate_since_midnight))
                HeartRateTrace(day.heartRate.points, window.startMs, window.endMs, day.workouts, words.traceDescription(day.heartRate, finished))
            }
        }
        if (day.workouts.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                CardLabel(stringResource(if (finished) R.string.glance_workouts_title_that_day else R.string.glance_workouts_title))
                day.workouts.forEach { WorkoutRow(it, text, onOpenPage) }
            }
        }
    }
}

/** The line under the two figures: the pace's word, green when ahead, then its usual; or the usual line, a verdict in its colour. */
@Composable
private fun TodayLineText(line: TodayLine) {
    val colors = LocalGlanceColors.current
    Text(
        buildAnnotatedString {
            when (line) {
                is TodayLine.Pace -> {
                    val word = if (line.standing == PaceStanding.AHEAD) colors.of(VerdictTone.BETTER) else colors.textPrimary
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = word)) { append(line.word) }
                    append(" · ")
                    withStyle(SpanStyle(color = colors.textMuted)) { append(line.usualBy) }
                }
                is TodayLine.Usual -> withStyle(SpanStyle(color = line.tone?.let(colors::of) ?: colors.textMuted)) { append(line.text) }
            }
        },
        style = MaterialTheme.typography.bodyMedium,
    )
}

/**
 * A workout's type, its duration and, last, its figures at the far end, on one line. A long type or
 * large letters can leave the last ones no room for a whole word: then each takes a line of its own
 * as it no longer fits beside the one before it.
 */
@Composable
private fun WorkoutHead(content: @Composable () -> Unit) {
    Layout(content, Modifier.fillMaxWidth()) { measurables, constraints ->
        val width = constraints.maxWidth
        val gap = 8.dp.roundToPx()
        val wide = measurables.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val figures = measurables.getOrNull(2)
        val room = width - wide[0] - gap - wide[1] - gap
        val oneLine = when {
            figures == null -> room + gap >= 0
            room < figures.minIntrinsicWidth(Constraints.Infinity) -> false
            // Larger letters: nor down the row in a narrow column, when a line of their own is shorter.
            fontScale > 1f -> figures.minIntrinsicHeight(room) <= measurables[0].minIntrinsicHeight(width) + figures.minIntrinsicHeight(width)
            else -> true
        }
        val placed = mutableListOf<Triple<Placeable, Int, Int>>()
        val height: Int
        if (oneLine) {
            val parts = measurables.mapIndexed { i, part -> part.measure(Constraints(maxWidth = if (i < 2) width else room)) }
            height = parts.maxOf { it.height }
            val starts = listOf(0, parts[0].width + gap, width - parts.last().width)
            parts.forEachIndexed { i, part -> placed += Triple(part, starts[i], Alignment.CenterVertically.align(part.height, height)) }
        } else {
            var x = 0
            var top = 0
            var bottom = 0
            var baseline = 0
            measurables.forEachIndexed { i, measurable ->
                val part = measurable.measure(Constraints(maxWidth = width))
                if (x == 0 || x + wide[i] > width) {
                    x = 0
                    top = bottom
                    baseline = top + part[FirstBaseline]
                }
                val y = maxOf(top, baseline - part[FirstBaseline])
                placed += Triple(part, x, y)
                x += part.width + gap
                bottom = maxOf(bottom, y + part.height)
            }
            height = bottom
        }
        layout(width, height) { placed.forEach { (part, x, y) -> part.placeRelative(x, y) } }
    }
}

/**
 * One workout, the Activity list's row: type and duration, calories and heart rate, then distance,
 * pace and climb, each only when recorded. The whole row opens the workout's page; an excluded one
 * stays listed, struck through, with why.
 */
@Composable
private fun WorkoutRow(session: WorkoutSession, text: CardText, onOpenPage: (path: String, title: String) -> Unit) {
    val colors = LocalGlanceColors.current
    val line = text.workouts.line(session)
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button) { onOpenPage("/activity/${Uri.encode(session.id)}", line.type) }
            .padding(vertical = 6.dp),
    ) {
        WorkoutHead {
            Text(
                line.type,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                textDecoration = if (session.excluded) TextDecoration.LineThrough else null,
            )
            Text(line.duration, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
            line.stats?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textMuted,
                    textAlign = TextAlign.End,
                )
            }
        }
        line.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = colors.textMuted) }
        line.excluded?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = colors.textFaint) }
    }
}
