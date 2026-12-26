package com.haelan.android.start

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import com.haelan.android.R
import com.haelan.android.sync.SyncGroupName

/** A screen before the dashboard: [content] that scrolls, over what to press, which stays in reach. */
@Composable
internal fun StartPage(
    actions: @Composable ColumnScope.() -> Unit = {},
    scroll: ScrollState = rememberScrollState(),
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize().background(colorResource(R.color.surface_page)).safeDrawingPadding()) {
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(scroll), content = content)
        Column(
            Modifier.fillMaxWidth().padding(horizontal = dimensionResource(R.dimen.space_4)).padding(bottom = dimensionResource(R.dimen.space_4)),
            Arrangement.spacedBy(dimensionResource(R.dimen.space_1)),
            content = actions,
        )
    }
}

/** The name of the screen. [spoken] when it changes while somebody looks at it. */
@Composable
internal fun StartTitle(text: String, modifier: Modifier = Modifier, spoken: Boolean = false, align: TextAlign = TextAlign.Center, style: TextStyle = MaterialTheme.typography.headlineMedium) {
    Text(
        text,
        modifier.fillMaxWidth().semantics {
            heading()
            if (spoken) liveRegion = LiveRegionMode.Polite
        },
        style = style.copy(fontWeight = FontWeight.Bold),
        color = colorResource(R.color.text_primary),
        textAlign = align,
    )
}

@Composable
internal fun StartText(text: String, modifier: Modifier = Modifier, align: TextAlign = TextAlign.Center) {
    Text(text, modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_muted), textAlign = align)
}

/** What went wrong, read out as it appears. */
@Composable
internal fun StartProblem(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
        style = MaterialTheme.typography.bodyLarge,
        color = colorResource(R.color.negative),
    )
}

@StringRes
internal fun nameOf(group: SyncGroupName): Int = when (group) {
    SyncGroupName.ACTIVITY -> R.string.section_activity
    SyncGroupName.BODY -> R.string.section_body
    SyncGroupName.HEART -> R.string.section_heart
}

@StringRes
internal fun examplesOf(group: SyncGroupName): Int = when (group) {
    SyncGroupName.ACTIVITY -> R.string.start_connect_activity
    SyncGroupName.BODY -> R.string.start_connect_body_group
    SyncGroupName.HEART -> R.string.start_connect_heart
}

@DrawableRes
internal fun iconOf(group: SyncGroupName): Int = when (group) {
    SyncGroupName.ACTIVITY -> R.drawable.ic_page_activity
    SyncGroupName.BODY -> R.drawable.ic_group_body
    SyncGroupName.HEART -> R.drawable.ic_group_heart
}
