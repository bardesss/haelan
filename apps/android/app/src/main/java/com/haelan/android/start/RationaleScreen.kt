package com.haelan.android.start

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.Heartbeat
import com.haelan.android.ui.HeartbeatStyle
import com.haelan.android.ui.WideButton

/** Why the app reads what it reads, which Android shows from its own permission screens. */
@Composable
fun RationaleScreen(onContinue: () -> Unit) {
    val gutter = Modifier.padding(horizontal = dimensionResource(R.dimen.space_4))
    StartPage(actions = { WideButton(stringResource(R.string.rationale_continue), onClick = onContinue) }) {
        Heartbeat(false, HeartbeatStyle.LINE, spoken = "", modifier = Modifier.padding(top = 56.dp), size = 60.dp)
        StartTitle(stringResource(R.string.app_name), gutter.padding(top = dimensionResource(R.dimen.space_6)), align = TextAlign.Start)
        StartText(stringResource(R.string.rationale_text), gutter.padding(top = dimensionResource(R.dimen.space_2)), align = TextAlign.Start)
    }
}
