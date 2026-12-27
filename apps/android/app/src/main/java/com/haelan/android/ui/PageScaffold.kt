package com.haelan.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.ui.rememberCardText
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageState.Problem
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import java.time.ZoneId

/** Whether the page has a +, so a [PageBody] and its [AllFigures] leave room for one. */
internal val LocalHasLog = compositionLocalOf { false }

/**
 * A page of the app: its title, [above] (a [SpanPicker], a strip of days), and [content] in cards
 * that scroll and are pulled down to refresh. [tab] is one of the five tabs, with the mark beside
 * its title; a deeper page has [onBack] instead. With [onLog] it has a +, so somebody who may not log
 * gets none. [actions] stand at the end
 * of the title.
 *
 * It says everything a [state] can mean apart from its value: loading for the first time, not
 * reachable, nothing there. [above] stays whatever the state, so another span can always be chosen.
 *
 * A page that is swiped through time is a [PageFrame] with a [WindowPager] of [PageBody]s in it,
 * since each window has a state of its own.
 */
@Composable
fun PageScaffold(
    title: String,
    tab: Boolean,
    state: PageState<*>,
    onRefresh: () -> Unit,
    onBack: (() -> Unit)?,
    onLog: (() -> Unit)?,
    zone: ZoneId,
    modifier: Modifier = Modifier,
    nothing: String = stringResource(R.string.page_nothing),
    actions: @Composable RowScope.() -> Unit = {},
    above: @Composable ColumnScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    PageFrame(title, tab, onBack, onLog, modifier, actions, above) {
        PageBody(state, onRefresh, zone, nothing = nothing, content = content)
    }
}

/** The part of a [PageScaffold] that stands still: title, [above] and +, around a [body]. */
@Composable
fun PageFrame(
    title: String,
    tab: Boolean,
    onBack: (() -> Unit)?,
    onLog: (() -> Unit)?,
    modifier: Modifier = Modifier,
    actions: @Composable RowScope.() -> Unit = {},
    above: @Composable ColumnScope.() -> Unit = {},
    body: @Composable () -> Unit,
) {
    val gutter = dimensionResource(R.dimen.space_4)
    Box(modifier.fillMaxSize().background(colorResource(R.color.surface_page))) {
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = dimensionResource(R.dimen.space_9)).padding(start = if (onBack == null) gutter else 4.dp, end = gutter),
                Arrangement.spacedBy(dimensionResource(R.dimen.space_2)),
                Alignment.CenterVertically,
            ) {
                if (onBack != null) {
                    IconButton(onBack) {
                        Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.web_page_up), tint = colorResource(R.color.text_primary))
                    }
                }
                if (tab) Icon(painterResource(R.drawable.ic_brand_mark), contentDescription = null, Modifier.size(28.dp), tint = Color.Unspecified)
                Text(
                    title,
                    Modifier.weight(1f).semantics { heading() },
                    style = (if (tab) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.titleLarge).copy(fontWeight = FontWeight.Bold),
                    color = colorResource(R.color.text_primary),
                )
                actions()
            }
            Column(Modifier.padding(horizontal = gutter), content = above)
            Box(Modifier.weight(1f)) { CompositionLocalProvider(LocalHasLog provides (onLog != null), body) }
        }
        if (onLog != null) {
            FloatingActionButton(
                onLog,
                Modifier.align(Alignment.BottomEnd).padding(gutter),
                shape = RoundedCornerShape(dimensionResource(R.dimen.space_5)),
                containerColor = colorResource(R.color.accent),
                contentColor = colorResource(R.color.surface_page),
            ) { Icon(painterResource(R.drawable.ic_add), stringResource(R.string.log_panel_open)) }
        }
    }
}

/** How far a pulled page comes down, and stays while it refreshes. */
private val PULL_ROOM = 56.dp

/** The part of a [PageScaffold] that belongs to one [state]: what scrolls, refreshes and says what is wrong. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PageBody(
    state: PageState<*>,
    onRefresh: () -> Unit,
    zone: ZoneId,
    modifier: Modifier = Modifier,
    nothing: String = stringResource(R.string.page_nothing),
    content: @Composable ColumnScope.() -> Unit,
) {
    val loading by rememberUpdatedState(state.loading)
    // Only a pull shows the heart here: a page also refreshes on its own, and says nothing about it.
    var pulled by remember { mutableStateOf(false) }
    LaunchedEffect(pulled) {
        if (!pulled) return@LaunchedEffect
        // The answer to a pull may start a moment later, or have come already.
        withTimeoutOrNull(1_000) { snapshotFlow { loading }.first { it } }
        snapshotFlow { loading }.first { !it }
        pulled = false
    }
    val pull = rememberPullToRefreshState()
    val gutter = dimensionResource(R.dimen.space_4)
    val shown = state.value != null
    PullToRefreshBox(
        isRefreshing = pulled,
        onRefresh = {
            pulled = true
            onRefresh()
        },
        modifier = modifier.fillMaxSize().clipToBounds(),
        state = pull,
        indicator = {
            Box(
                Modifier.align(Alignment.TopCenter).fillMaxWidth().height(PULL_ROOM).graphicsLayer { alpha = pull.distanceFraction.coerceIn(0f, 1f) },
                Alignment.Center,
            ) {
                // An empty page that is loading has its own heart in the middle.
                val loadingWord = stringResource(R.string.chart_loading)
                when {
                    !shown && pulled -> Unit
                    pulled && !animationsOn(LocalContext.current) -> Sentence(loadingWord)
                    else -> Heartbeat(pulled, HeartbeatStyle.MARK, spoken = loadingWord)
                }
            }
        },
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .graphicsLayer { translationY = pull.distanceFraction.coerceIn(0f, 1f) * PULL_ROOM.toPx() }
                .verticalScroll(rememberScrollState())
                // The line of the heart runs from edge to edge.
                .padding(horizontal = if (shown) gutter else 0.dp)
                .padding(top = dimensionResource(R.dimen.space_3), bottom = if (LocalHasLog.current) LOG_ROOM + gutter else gutter),
            if (shown) Arrangement.spacedBy(dimensionResource(R.dimen.space_3)) else Arrangement.Center,
        ) {
            if (shown) {
                Notice(state, zone)
                content()
            } else {
                Without(state, onRefresh, nothing)
            }
        }
    }
}

/** The line over figures the server could not confirm, or refused to. */
@Composable
private fun Notice(state: PageState<*>, zone: ZoneId) {
    val fetched = state.fetchedAtMs
    val refused = (state.problem as? Problem.Refused)?.message
    val words = rememberCardText(zone).words
    val line = when {
        !state.reachable && fetched != null -> words.offlineLine(fetched, System.currentTimeMillis())
        refused != null -> refused
        state.problem == Problem.ServerTooOld -> stringResource(R.string.page_server_old)
        else -> return
    }
    Row(
        Modifier
            .fillMaxWidth()
            .background(colorResource(R.color.surface_inset), RoundedCornerShape(dimensionResource(R.dimen.space_4)))
            .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_2)),
        Arrangement.spacedBy(dimensionResource(R.dimen.space_2)),
        Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).background(colorResource(R.color.text_faint), CircleShape))
        Text(line, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_primary))
    }
}

/** A page there are no figures of: they are on their way, or one sentence says why not. */
@Composable
private fun ColumnScope.Without(state: PageState<*>, onRetry: () -> Unit, nothing: String) {
    if (state.loading) {
        // Nothing at all at first: most answers are here before anybody could read a word.
        if (lastsAWhile(true)) {
            val loading = stringResource(R.string.chart_loading)
            Heart(true, HeartbeatStyle.LINE, spoken = loading)
            if (!animationsOn(LocalContext.current)) Sentence(loading)
        }
        return
    }
    val retry = when (val problem = state.problem) {
        // Signing in, another day, and the website's page instead are for whoever holds the page.
        Problem.SignedOut, is Problem.Nearest -> return
        Problem.ServerTooOld -> false.also { Sentence(stringResource(R.string.page_server_old)) }
        Problem.Nothing -> false.also { Sentence(nothing) }
        // The refusal is of an earlier time when nobody answered since.
        is Problem.Refused -> true.also { Sentence(if (state.reachable) problem.message else stringResource(R.string.page_needs_connection)) }
        // Not asked yet: whether there is anything is not known.
        null -> if (state.reachable) return else true.also { Sentence(stringResource(R.string.page_needs_connection)) }
    }
    if (retry) {
        WideButton(stringResource(R.string.shell_error_retry), Modifier.padding(horizontal = dimensionResource(R.dimen.space_4)).padding(top = dimensionResource(R.dimen.space_5)), onRetry)
    }
}

/** What a page says where its figures would be. */
@Composable
internal fun Sentence(text: String) {
    Text(
        text,
        Modifier.fillMaxWidth().padding(horizontal = dimensionResource(R.dimen.space_4)),
        style = MaterialTheme.typography.bodyLarge,
        color = colorResource(R.color.text_muted),
        textAlign = TextAlign.Center,
    )
}

/** The one thing to do on a page. */
@Composable
fun WideButton(text: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Button(
        onClick,
        modifier.fillMaxWidth().heightIn(min = 56.dp),
        colors = ButtonDefaults.buttonColors(containerColor = colorResource(R.color.accent), contentColor = colorResource(R.color.surface_page)),
    ) { Text(text, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold), textAlign = TextAlign.Center) }
}
