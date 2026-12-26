package com.haelan.android.dashboard

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.Span
import com.haelan.android.app.routeOf
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceFigure
import com.haelan.android.glance.GlanceSleep
import com.haelan.android.glance.format.WorthNotingLine
import com.haelan.android.glance.geometry.HypnoStage
import com.haelan.android.glance.geometry.HypnogramLayout
import com.haelan.android.glance.geometry.hypnogramLayout
import com.haelan.android.glance.geometry.traceWindow
import com.haelan.android.glance.holdsNoValue
import com.haelan.android.glance.ui.HeartRateTrace
import com.haelan.android.glance.ui.WorthNotingCard
import com.haelan.android.ui.Bars
import com.haelan.android.ui.Figure
import com.haelan.android.ui.Heartbeat
import com.haelan.android.ui.HeartbeatStyle
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.ScoreRing
import com.haelan.android.ui.Tile
import com.haelan.android.ui.Tiles
import com.haelan.android.ui.WideButton
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.judgedColor
import java.time.ZoneId

private val PICTURE = 44.dp
private val RING = 124.dp

/** From this letter size on the ring stands above its words, which would have no room beside it. */
private const val STACK_FROM = 1.6f

/** Everything the dashboard says of one day, each part a way to the page with more of it. */
@Composable
internal fun DayFigures(
    glance: Glance,
    bodyAge: BodyAge?,
    isToday: Boolean,
    current: Boolean,
    words: DashboardWords,
    zone: ZoneId,
    nav: (AppRoute) -> Unit,
) {
    if (holdsNoValue(glance)) return NothingYet(isToday, nav)
    // Today is a tab's own page, a past day that day of it.
    fun open(tab: AppTab, day: String = glance.today) =
        nav(if (isToday) AppRoute.Tab(tab) else AppRoute.Day(tab, Span.DAY, day))

    when (topCard(glance)) {
        TopCard.RECOVERY -> Recovery(glance, words) { open(AppTab.RECOVERY) }
        TopCard.NIGHT -> Night(glance, words, top = true, Modifier) { open(AppTab.SLEEP, it) }
        TopCard.STEPS -> Steps(glance, words, top = true, Modifier) { open(AppTab.ACTIVITY) }
        null -> Unit
    }
    val lines = remember(glance, words) { words.notings(glance) }
    words.noting(lines)?.let { Noting(it, lines, nav) }
    tileRows(glance, bodyAge, isToday).forEach { row ->
        Tiles {
            row.forEach { tile ->
                when (tile) {
                    DashboardTile.SLEEP -> Night(glance, words, top = false, Modifier) { open(AppTab.SLEEP, it) }
                    DashboardTile.STEPS -> Steps(glance, words, top = false, Modifier) { open(AppTab.ACTIVITY) }
                    DashboardTile.HEART_RATE -> HeartRate(glance, current, words, zone) { open(AppTab.ACTIVITY) }
                    DashboardTile.ACTIVE -> words.active(glance, current)?.let {
                        WeekTile(it, glance.day.activeMinutes, active = true) { open(AppTab.ACTIVITY) }
                    }
                    DashboardTile.BODY_AGE -> bodyAge?.let(words::bodyAge)?.let {
                        Tile(it.label, it.figure, detail = it.detail, judged = it.judged, onOpen = { nav(AppRoute.BodyAge) })
                    }
                    DashboardTile.ACTIVITY -> words.activity(glance)?.let { text ->
                        val latest = activities(glance).first()
                        Tile(text.label, text.figure, detail = text.detail, onOpen = { nav(AppRoute.Workout(latest.id)) })
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Recovery(glance: Glance, words: DashboardWords, onOpen: () -> Unit) {
    val recovery = glance.recovery
    val gap = dimensionResource(R.dimen.space_4)
    @Composable
    fun Ring() = ScoreRing(recovery.index.value, recovery.indexJudged, stringResource(R.string.glance_recovery_not_scored), words.ringSpoken(glance), size = RING)

    @Composable
    fun Said(modifier: Modifier) = Column(modifier, Arrangement.spacedBy(dimensionResource(R.dimen.space_2))) {
        Column {
            Text(stringResource(R.string.glance_recovery_title), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            words.recovery(glance)?.let {
                Text(it, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold), color = judgedColor(recovery.indexJudged))
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(gap)) {
            words.recoveryReadings(glance).forEach { (label, figure) -> Figure(label, figure, small = true) }
        }
    }

    PartCard(onOpen = onOpen) {
        if (LocalDensity.current.fontScale >= STACK_FROM) {
            Column(verticalArrangement = Arrangement.spacedBy(gap)) {
                Ring()
                Said(Modifier)
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
                Ring()
                Said(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun Night(glance: Glance, words: DashboardWords, top: Boolean, modifier: Modifier, onOpen: (String) -> Unit) {
    val night = glance.sleep ?: return
    val text = words.sleep(glance, top) ?: return
    val staged = remember(night) { hypnogramLayout(night.segments, night.startMs, 1f).blocks.isNotEmpty() }
    val open = { onOpen(night.localDate) }
    if (!staged) return Tile(text.label, text.figure, modifier, text.detail, text.judged, large = top, onOpen = open)
    Tile(text.label, text.figure, modifier, large = top, onOpen = open) {
        // What the picture shows is on the page behind it, in words too.
        Stages(night)
        Under(text)
    }
}

@Composable
private fun Steps(glance: Glance, words: DashboardWords, top: Boolean, modifier: Modifier, onOpen: () -> Unit) {
    words.steps(glance)?.let { WeekTile(it, glance.day.steps, active = false, modifier, top, onOpen) }
}

/** The figure's last seven days as bars, without the usual range: that is for the page the tile opens. */
fun weekOf(title: String, figure: GlanceFigure) = ChartData(
    title, figure.metric, figure.unit, precision = 0,
    points = figure.strip.map { ChartPoint(it.localDate, it.localDate, it.value, judged = it.judged, standing = it.standing) },
    average = null, zeroBased = true,
)

/** A figure with its last seven days as bars. */
@Composable
private fun WeekTile(
    text: TileText,
    figure: GlanceFigure,
    active: Boolean,
    modifier: Modifier = Modifier,
    large: Boolean = false,
    onOpen: () -> Unit,
) {
    val week = remember(text.label, figure) { weekOf(text.label, figure) }
    Tile(text.label, text.figure, modifier, large = large, onOpen = onOpen) {
        Bars(
            week, week.points.lastIndex, PICTURE,
            color = colorResource(if (active) R.color.positive else R.color.chart_series),
        )
        Under(text)
    }
}

@Composable
private fun HeartRate(glance: Glance, current: Boolean, words: DashboardWords, zone: ZoneId, onOpen: () -> Unit) {
    val text = words.heartRate(glance, current) ?: return
    val heartRate = glance.day.heartRate
    val window = remember(glance, zone) { traceWindow(glance.today, glance.finished, zone, heartRate.offsetMinutes) }
    Tile(text.label, text.figure, onOpen = onOpen) {
        HeartRateTrace(heartRate.points, window.startMs, window.endMs, emptyList(), words.heartRateSpoken(glance, current), Modifier.height(PICTURE))
        Under(text)
    }
}

/** The line under a tile's picture. */
@Composable
private fun Under(text: TileText) {
    val detail = text.detail ?: return
    Text(
        detail,
        Modifier.padding(top = dimensionResource(R.dimen.space_2)),
        style = MaterialTheme.typography.bodyMedium,
        color = judgedColor(text.judged, colorResource(R.color.text_muted)),
    )
}

/** The night's stages as they followed each other, small and without names. */
@Composable
private fun Stages(night: GlanceSleep) {
    val colors = mapOf(
        HypnoStage.AWAKE to colorResource(R.color.stage_awake),
        HypnoStage.REM to colorResource(R.color.stage_rem),
        HypnoStage.LIGHT to colorResource(R.color.stage_light),
        HypnoStage.DEEP to colorResource(R.color.stage_deep),
    )
    Canvas(Modifier.fillMaxWidth().height(PICTURE)) {
        val row = size.height / HypnogramLayout.ROWS
        val block = row * HypnogramLayout.BLOCK_SHARE
        hypnogramLayout(night.segments, night.startMs, size.width).blocks.forEach {
            drawRoundRect(
                colors.getValue(it.stage), Offset(it.left, it.stage.row * row + (row - block) / 2),
                Size(it.right - it.left, block), CornerRadius(2.dp.toPx()),
            )
        }
    }
}

/** What is worth noting about the day in one row, and all of it in a sheet behind that. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Noting(text: NotingText, lines: List<WorthNotingLine>, nav: (AppRoute) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    PartCard(onOpen = { open = true }) {
        Row(Modifier.heightIn(min = 24.dp), Arrangement.spacedBy(dimensionResource(R.dimen.space_2)), Alignment.CenterVertically) {
            Text(
                buildAnnotatedString {
                    append(text.name)
                    append(" ")
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(text.value) }
                },
                Modifier.weight(1f),
                style = MaterialTheme.typography.bodyLarge,
                color = colorResource(R.color.text_primary),
            )
            text.more?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted)) }
            Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, tint = colorResource(R.color.text_muted))
        }
    }
    if (!open) return
    ModalBottomSheet({ open = false }, sheetState = rememberBottomSheetState(SheetValue.Hidden, setOf(SheetValue.Hidden, SheetValue.Expanded))) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = dimensionResource(R.dimen.space_5))) {
            WorthNotingCard(lines) { path, title ->
                open = false
                nav(routeOf(path, title))
            }
        }
    }
}

/** Somebody the app has nothing of yet. The rest comes by itself once the phone has sent something. */
@Composable
private fun NothingYet(isToday: Boolean, nav: (AppRoute) -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(top = dimensionResource(R.dimen.space_8)),
        Arrangement.spacedBy(dimensionResource(R.dimen.space_4)),
        Alignment.CenterHorizontally,
    ) {
        Heartbeat(busy = false, HeartbeatStyle.LINE, spoken = "", color = colorResource(R.color.text_faint))
        Text(
            stringResource(R.string.glance_empty_title),
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleLarge,
            color = colorResource(R.color.text_primary),
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(R.string.glance_empty_detail),
            style = MaterialTheme.typography.bodyLarge,
            color = colorResource(R.color.text_muted),
            textAlign = TextAlign.Center,
        )
        if (isToday) WideButton(stringResource(R.string.sync_action)) { nav(AppRoute.PhoneSync) }
    }
}
