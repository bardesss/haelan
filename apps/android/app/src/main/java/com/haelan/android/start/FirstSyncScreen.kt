package com.haelan.android.start

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.Heartbeat
import com.haelan.android.ui.HeartbeatStyle
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.WideButton

/** The first sync while it goes, and how it ended. It goes on without this screen. [problem] is why it stopped. */
@Composable
fun FirstSyncScreen(sync: FirstSync, problem: String?, onDashboard: () -> Unit) {
    val gutter = Modifier.padding(horizontal = dimensionResource(R.dimen.space_4))
    val (title, body) = when (sync.state) {
        FirstSync.State.BUSY -> R.string.start_sync_title to R.string.start_sync_body
        FirstSync.State.DONE -> R.string.start_sync_done_title to R.string.start_sync_done_body
        FirstSync.State.NOT_ALL -> R.string.start_sync_not_all_title to R.string.start_sync_not_all_body
    }
    StartPage(actions = { WideButton(stringResource(R.string.start_dashboard), onClick = onDashboard) }) {
        Heartbeat(
            busy = sync.state == FirstSync.State.BUSY,
            style = HeartbeatStyle.RING,
            progress = sync.part,
            spoken = stringResource(R.string.start_sync_title),
            modifier = Modifier.padding(top = 72.dp).align(Alignment.CenterHorizontally),
            size = 148.dp,
        )
        StartTitle(stringResource(title), gutter.padding(top = dimensionResource(R.dimen.space_5)), spoken = sync.state != FirstSync.State.BUSY)
        if (problem != null) StartText(problem, gutter.padding(top = dimensionResource(R.dimen.space_1)))
        StartText(stringResource(body), gutter.padding(top = dimensionResource(R.dimen.space_1)))
        if (sync.groups.isNotEmpty()) {
            PartCard(gutter.padding(vertical = dimensionResource(R.dimen.space_5))) {
                Column(verticalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.space_5))) { sync.groups.forEach { Group(it) } }
            }
        }
    }
}

@Composable
private fun Group(progress: GroupProgress) {
    Column(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        Arrangement.spacedBy(dimensionResource(R.dimen.space_2)),
    ) {
        val done = progress.state == GroupProgress.State.DONE
        // With large letters the state goes under the name, which would otherwise break inside a word.
        FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            Text(stringResource(nameOf(progress.group)), Modifier.padding(end = dimensionResource(R.dimen.space_3)), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
            if (done) {
                Icon(painterResource(R.drawable.ic_check), stringResource(R.string.start_sync_done), Modifier.size(22.dp).align(Alignment.CenterVertically), tint = colorResource(R.color.positive))
            } else {
                Text(
                    when (progress.state) {
                        GroupProgress.State.WAITING -> stringResource(R.string.start_sync_waiting)
                        GroupProgress.State.NOT_ALL -> stringResource(R.string.start_sync_not_all)
                        else -> "${(progress.part * 100).toInt()}\u00A0${stringResource(R.string.charts_units_percent)}"
                    },
                    Modifier.align(Alignment.CenterVertically),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colorResource(R.color.text_muted),
                )
            }
        }
        Box(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(colorResource(R.color.surface_inset))) {
            Box(Modifier.fillMaxWidth(progress.part).fillMaxHeight().clip(CircleShape).background(colorResource(if (done) R.color.positive else R.color.accent)))
        }
    }
}
