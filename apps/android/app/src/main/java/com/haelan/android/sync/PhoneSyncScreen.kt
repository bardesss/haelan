package com.haelan.android.sync

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.PageContext
import com.haelan.android.more.MoreRow
import com.haelan.android.more.RowLine
import com.haelan.android.more.stacked
import com.haelan.android.ui.Heartbeat
import com.haelan.android.ui.HeartbeatStyle
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.WideButton

@Composable
fun PhoneSyncPage(page: PageContext) = page.WithSync(syncWhenStale = true) { ui, actions ->
    PhoneSyncScreen(ui, actions, onWhatToSync = { page.nav(AppRoute.WhatToSync) }, onBack = page.back)
}

/** The phone's sync at a glance: how it stands, the one thing to do about it, and what there is to set. */
@Composable
internal fun PhoneSyncScreen(ui: SyncPageUi, actions: SyncActions, onWhatToSync: () -> Unit, onBack: () -> Unit) {
    val words = rememberSyncWords()
    val sync = ui.sync
    val gutter = dimensionResource(R.dimen.space_4)
    PageFrame(stringResource(R.string.more_phone_sync), tab = false, onBack, onLog = null, Modifier.statusBarsPadding()) {
        Column(Modifier.fillMaxSize()) {
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = gutter).padding(bottom = gutter),
                Arrangement.spacedBy(dimensionResource(R.dimen.space_3)),
            ) {
                Standing(ui, words)
                sync.problem()?.let { ProblemCard(words.problem(it), words.solution(it, ui.askedInVain), it.isUrgent) { actions.solve(it) } }
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(dimensionResource(R.dimen.space_6))).background(colorResource(R.color.surface_card))) {
                    MoreRow(R.drawable.ic_page_sync, stringResource(R.string.phone_sync_what), words.switchedOn(sync.rows), null, onClick = onWhatToSync)
                    if (sync.routesWaiting > 0) {
                        RowLine()
                        MoreRow(
                            R.drawable.ic_sync_route, stringResource(R.string.phone_sync_routes), words.routes(sync.routesWaiting), null,
                            detail = stringResource(R.string.phone_sync_routes_how), onClick = actions.releaseRoutes,
                        )
                    }
                    RowLine()
                    MoreRow(R.drawable.ic_page_sleep, stringResource(R.string.phone_sync_background), words.background(sync), null, onClick = actions.openBattery)
                    RowLine()
                    MoreRow(R.drawable.ic_page_status, stringResource(R.string.api_sync_action), "", null, detail = ui.healthApi, onClick = actions.syncHealthApi)
                }
            }
            if (!sync.run.running) {
                WideButton(stringResource(R.string.sync_action), Modifier.padding(horizontal = gutter).padding(bottom = gutter), actions.syncNow)
            }
        }
    }
}

/** The ring, and under it what it means and since when. */
@Composable
private fun Standing(ui: SyncPageUi, words: SyncWords) {
    val standing = ui.sync.standing(ui.nowMs)
    val title = words.standing(standing)
    val progress = when (standing) {
        SyncStanding.SENDING -> ui.sync.run.progress()
        SyncStanding.UP_TO_DATE -> 1f
        else -> null
    }
    Column(
        Modifier.fillMaxWidth().padding(vertical = dimensionResource(R.dimen.space_3)),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box {
            Heartbeat(busy = standing == SyncStanding.SENDING, HeartbeatStyle.RING, progress, spoken = title)
            if (standing == SyncStanding.UP_TO_DATE) {
                val page = colorResource(R.color.surface_page)
                Box(
                    Modifier.align(Alignment.BottomEnd).size(38.dp).background(page, CircleShape).padding(4.dp)
                        .background(colorResource(R.color.positive), CircleShape),
                    Alignment.Center,
                ) { Icon(painterResource(R.drawable.ic_check), contentDescription = null, Modifier.size(20.dp), tint = page) }
            }
        }
        Text(
            title,
            Modifier.padding(top = dimensionResource(R.dimen.space_3)),
            style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold),
            color = colorResource(R.color.text_primary),
            textAlign = TextAlign.Center,
        )
        // The line is there without words too, so nothing under it moves when the first run starts.
        Text(
            words.detail(ui.sync, ui.nowMs, ui.zone).orEmpty(),
            style = MaterialTheme.typography.bodyLarge,
            color = colorResource(R.color.text_muted),
            textAlign = TextAlign.Center,
        )
    }
}

/** Whether data is missing because of it now, and not only perhaps later. */
private val SyncProblem.isUrgent: Boolean get() = this != SyncProblem.Paused

@Composable
private fun ProblemCard(text: String, button: String?, urgent: Boolean, onSolve: () -> Unit) {
    val what: @Composable (Modifier) -> Unit = { modifier ->
        Row(modifier, Arrangement.spacedBy(dimensionResource(R.dimen.space_2)), Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).background(colorResource(if (urgent) R.color.negative else R.color.warning), CircleShape))
            Text(text, style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
        }
    }
    val solve: @Composable () -> Unit = {
        if (button != null) Button(
            onSolve,
            Modifier.heightIn(min = 48.dp),
            colors = ButtonDefaults.buttonColors(containerColor = colorResource(R.color.accent), contentColor = colorResource(R.color.surface_page)),
        ) { Text(button, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold), textAlign = TextAlign.Center) }
    }
    PartCard {
        if (stacked()) Column(verticalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.space_3))) {
            what(Modifier)
            solve()
        } else Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(dimensionResource(R.dimen.space_3)), Alignment.CenterVertically) {
            what(Modifier.weight(1f))
            solve()
        }
    }
}
