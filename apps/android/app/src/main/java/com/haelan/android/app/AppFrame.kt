package com.haelan.android.app

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.haelan.android.R
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.LocalGlanceColors

/**
 * The frame around every page: the page on screen, and the bar with the five tabs under it.
 *
 * What a page remembers of itself (how far it was scrolled, where its website page was) is kept for
 * as long as the page is somewhere in [nav], so a tab comes back as it was left. [visits] counts per
 * tab how often it was started afresh, which is what makes the same page a new one.
 *
 * [moreState] is what is wrong, in words, or null: More then has a dot, and TalkBack says the words.
 */
@Composable
fun AppFrame(
    nav: AppNav,
    visits: Map<AppTab, Int>,
    moreState: String?,
    onPress: (AppTab) -> Unit,
    page: @Composable (AppRoute) -> Unit,
) {
    fun key(tab: AppTab, depth: Int, route: AppRoute) = "$tab/${visits[tab] ?: 0}/$depth/$route"

    val places = rememberSaveableStateHolder()
    var known by remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(nav, visits) {
        val open = AppTab.entries.flatMap { tab -> nav.stackOf(tab).mapIndexed { depth, route -> key(tab, depth, route) } }.toSet()
        (known - open).forEach(places::removeState)
        known = open
    }

    var barHeight by remember { mutableIntStateOf(0) }
    // The sides are kept clear here for every page: on its side, a phone has a camera or the system's
    // bar there.
    val sides = WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).windowInsetsPadding(sides)) {
        // The bar stands between the page and the bottom of the window, so what a page keeps clear of
        // there (the system's bar, the keyboard) starts from the bar's own top.
        Box(Modifier.fillMaxWidth().weight(1f).consumeWindowInsets(WindowInsets(bottom = barHeight))) {
            val key = key(nav.tab, nav.stack.lastIndex, nav.current)
            places.SaveableStateProvider(key) { page(nav.current) }
        }
        AppBar(nav.tab, moreState, onPress, Modifier.onSizeChanged { barHeight = it.height })
    }
}

/**
 * The five tabs. The letters follow the phone's size up to [BAR_LETTERS] and no further, as
 * Android's own bars do: five words side by side have no room to grow in, and each is said aloud and
 * drawn as an icon as well.
 */
@Composable
internal fun AppBar(open: AppTab, moreState: String?, onPress: (AppTab) -> Unit, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(BAR_LETTERS))) {
        Row(
            modifier
                .fillMaxWidth()
                .background(colorResource(R.color.surface_rail))
                .navigationBarsPadding()
                .selectableGroup()
                .padding(horizontal = 4.dp),
        ) {
            for (tab in AppTab.entries) BarTab(
                tab = tab,
                open = tab == open,
                state = moreState.takeIf { tab == AppTab.MORE },
                onPress = { onPress(tab) },
                modifier = Modifier.weight(1f),
            )
        }
    }
}

private const val BAR_LETTERS = 1.2f

@Composable
private fun BarTab(tab: AppTab, open: Boolean, state: String?, onPress: () -> Unit, modifier: Modifier) {
    val scheme = MaterialTheme.colorScheme
    val name = stringResource(tabName(tab))
    val said = if (state == null) name else Strings.fill(stringResource(R.string.frame_more_with_state), mapOf("state" to state))
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
            .selectable(selected = open, role = Role.Tab, onClick = onPress)
            .heightIn(min = 56.dp)
            .padding(top = 8.dp, bottom = 8.dp),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(width = 60.dp, height = 32.dp)
                .background(if (open) scheme.secondaryContainer else colorResource(R.color.surface_rail), RoundedCornerShape(16.dp)),
        ) {
            Icon(
                painterResource(iconOf(tab)),
                contentDescription = null,
                tint = if (open) scheme.primary else scheme.onSurfaceVariant,
                modifier = Modifier.size(24.dp),
            )
            if (state != null) Box(Modifier.align(Alignment.TopEnd).offset(x = (-12).dp, y = 5.dp).size(8.dp).background(scheme.error, CircleShape))
        }
        BasicText(
            name,
            style = MaterialTheme.typography.labelMedium.copy(
                color = if (open) scheme.onSurface else scheme.onSurfaceVariant,
                fontWeight = if (open) FontWeight.Bold else FontWeight.Normal,
                textAlign = TextAlign.Center,
            ),
            maxLines = 1,
            softWrap = false,
            autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 12.sp, stepSize = 0.5.sp),
            modifier = Modifier.fillMaxWidth().padding(top = 3.dp).semantics { contentDescription = said },
        )
    }
}

@DrawableRes
private fun iconOf(tab: AppTab): Int = when (tab) {
    AppTab.DASHBOARD -> R.drawable.ic_page_dashboard
    AppTab.SLEEP -> R.drawable.ic_page_sleep
    AppTab.RECOVERY -> R.drawable.ic_page_recovery
    AppTab.ACTIVITY -> R.drawable.ic_page_activity
    AppTab.MORE -> R.drawable.ic_page_more
}

/**
 * The top of a page: its title, beside the mark on a tab's own page and beside the way back on a
 * page opened from one ([onUp]).
 */
@Composable
fun PageTop(title: String, onUp: (() -> Unit)?, modifier: Modifier = Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier.fillMaxWidth().statusBarsPadding().heightIn(min = 64.dp).padding(start = 4.dp, end = 16.dp),
    ) {
        if (onUp != null) {
            IconButton(onUp) { Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.web_page_up)) }
        } else {
            Icon(
                painterResource(R.drawable.ic_brand_mark),
                contentDescription = null,
                tint = LocalGlanceColors.current.accent,
                modifier = Modifier.padding(start = 16.dp, end = 10.dp).size(28.dp),
            )
        }
        BasicText(
            title,
            style = MaterialTheme.typography.headlineMedium.copy(
                color = MaterialTheme.colorScheme.onBackground,
                fontWeight = FontWeight.Bold,
            ),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = if (onUp == null) 28.sp else 24.sp, stepSize = 1.sp),
            modifier = Modifier.weight(1f).semantics { heading() },
        )
    }
}
