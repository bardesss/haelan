package com.haelan.android.start

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.sync.SyncGroupName
import com.haelan.android.ui.Heartbeat
import com.haelan.android.ui.HeartbeatStyle
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.WideButton

/**
 * What the app reads from the phone, before Android asks about it in its own screen. [answers] counts
 * how often that led to a [problem], which is scrolled to each time.
 */
@Composable
fun ConnectScreen(@StringRes problem: Int?, answers: Int, onAllow: () -> Unit, onLater: () -> Unit) {
    val gutter = Modifier.padding(horizontal = dimensionResource(R.dimen.space_4))
    val scroll = rememberScrollState()
    LaunchedEffect(problem, answers) {
        if (problem == null) return@LaunchedEffect
        // The next frame knows how long the page became.
        withFrameNanos {}
        scroll.animateScrollTo(scroll.maxValue)
    }
    StartPage(
        actions = {
            WideButton(stringResource(R.string.start_connect_allow), onClick = onAllow)
            TextButton(onLater, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text(
                    stringResource(R.string.start_connect_later),
                    style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold),
                    color = colorResource(R.color.accent),
                )
            }
        },
        scroll = scroll,
    ) {
        val title = stringResource(R.string.start_connect_title)
        Heartbeat(false, HeartbeatStyle.LINE, spoken = title, modifier = Modifier.padding(top = 56.dp), size = 60.dp)
        StartTitle(title, gutter.padding(top = dimensionResource(R.dimen.space_6)), align = TextAlign.Start)
        StartText(stringResource(R.string.start_connect_body), gutter.padding(top = dimensionResource(R.dimen.space_1)), align = TextAlign.Start)
        PartCard(gutter.padding(vertical = dimensionResource(R.dimen.space_5))) {
            SyncGroupName.entries.forEachIndexed { index, group ->
                if (index > 0) HorizontalDivider(color = colorResource(R.color.border_subtle))
                Row(
                    Modifier.fillMaxWidth().padding(vertical = dimensionResource(R.dimen.space_3)).semantics(mergeDescendants = true) {},
                    Arrangement.spacedBy(dimensionResource(R.dimen.space_4)),
                    Alignment.CenterVertically,
                ) {
                    Icon(painterResource(iconOf(group)), contentDescription = null, Modifier.size(28.dp), tint = colorResource(R.color.accent))
                    Column {
                        Text(stringResource(nameOf(group)), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
                        Text(stringResource(examplesOf(group)), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
                    }
                }
            }
        }
        // In the part that scrolls: with large letters it would push the buttons off a small phone.
        if (problem != null) StartProblem(stringResource(problem), gutter.padding(bottom = dimensionResource(R.dimen.space_4)))
    }
}
