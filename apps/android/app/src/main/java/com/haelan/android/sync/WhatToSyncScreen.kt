package com.haelan.android.sync

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.PageContext
import com.haelan.android.more.RowLine
import com.haelan.android.more.stacked
import com.haelan.android.ui.PageFrame

@Composable
fun WhatToSyncPage(page: PageContext) = page.WithSync(syncWhenStale = false) { ui, actions ->
    WhatToSyncScreen(ui, actions, onBack = page.back)
}

/** Every kind of data with its switch, in three groups of which one is open. */
@Composable
internal fun WhatToSyncScreen(ui: SyncPageUi, actions: SyncActions, onBack: () -> Unit) {
    val words = rememberSyncWords()
    val gutter = dimensionResource(R.dimen.space_4)
    // Until somebody opens one, or switches something, the group with a problem is the open one.
    var chosen by rememberSaveable { mutableStateOf<SyncGroupName?>(null) }
    var allClosed by rememberSaveable { mutableStateOf(false) }
    val open = if (allClosed) null else chosen ?: ui.sync.firstGroup()
    PageFrame(stringResource(R.string.phone_sync_what), tab = false, onBack, onLog = null, Modifier.statusBarsPadding()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = gutter).padding(bottom = gutter),
            Arrangement.spacedBy(dimensionResource(R.dimen.space_3)),
        ) {
            for ((group, rows) in ui.sync.rows.groupBy { it.group }) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(dimensionResource(R.dimen.space_6))).background(colorResource(R.color.surface_card))) {
                    GroupHead(group, words.group(group), words.switchedOn(rows), open == group) {
                        allClosed = open == group
                        chosen = group
                    }
                    if (open == group) for (row in rows) {
                        RowLine()
                        KindRow(row, words.kind(row.key), words.why(ui.sync, row, ui.nowMs, ui.zone), failed = ui.sync.run.hasFailed(row.key)) { on ->
                            // What is switched off is no problem any more, and must not close its own group.
                            chosen = group
                            actions.setOn(row.key, on)
                        }
                    }
                }
            }
        }
    }
}

private fun iconOf(group: SyncGroupName): Int = when (group) {
    SyncGroupName.ACTIVITY -> R.drawable.ic_page_activity
    SyncGroupName.BODY -> R.drawable.ic_sync_body
    SyncGroupName.HEART -> R.drawable.ic_page_health
}

@Composable
private fun GroupHead(group: SyncGroupName, name: String, count: String, open: Boolean, onPress: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onPress)
            .semantics {
                if (open) collapse { onPress(); true } else expand { onPress(); true }
            }
            .heightIn(min = 58.dp)
            .padding(horizontal = 18.dp, vertical = 4.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        Icon(painterResource(iconOf(group)), contentDescription = null, Modifier.size(22.dp), tint = colorResource(R.color.accent))
        val under = stacked()
        val counted: @Composable () -> Unit = {
            Text(count, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
        }
        Column(Modifier.weight(1f)) {
            Text(
                name,
                style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (open) FontWeight.Bold else FontWeight.Normal),
                color = colorResource(R.color.text_primary),
            )
            if (under) counted()
        }
        if (!under) counted()
        Icon(
            painterResource(R.drawable.ic_chevron_right),
            contentDescription = null,
            Modifier.rotate(if (open) -90f else 90f),
            tint = colorResource(R.color.text_muted),
        )
    }
}

@Composable
private fun KindRow(row: SyncRow, name: String, why: String?, failed: Boolean, onSwitch: (Boolean) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(row.on, role = Role.Switch, onValueChange = onSwitch)
            .heightIn(min = 56.dp)
            .padding(horizontal = 18.dp, vertical = 4.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        val under = stacked()
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
            if (why != null) {
                Text(why, style = MaterialTheme.typography.bodySmall, color = colorResource(if (failed) R.color.negative else R.color.text_muted))
            }
            // The longest names need the whole line at large letters.
            if (under) Switch(row.on, onCheckedChange = null)
        }
        if (!under) Switch(row.on, onCheckedChange = null)
    }
}
