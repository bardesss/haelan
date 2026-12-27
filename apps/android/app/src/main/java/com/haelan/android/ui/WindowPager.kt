package com.haelan.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.dimensionResource
import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.ui.geometry.windowAt
import com.haelan.android.ui.geometry.windowsAhead

/** How many windows back a page can be swiped: more days than anybody has. */
private const val WINDOWS_BACK = 20_000

/** Where the pager was laid out from, for the how-manieth time, and the anchor it last showed or was given. */
private class Windows(var span: Span, var base: String, var shown: String, var laidOut: Int = 0)

/**
 * A page that is swiped through time, one [span] at a time and never past [today]. [content] draws
 * the window that ends on the date it is given. A swipe that has come to rest says so through
 * [onAnchor]; another [anchor] from outside, picked in a calendar, opens at once. A new [today]
 * alone only adds windows after the one on screen, which keeps its place and its scroll.
 */
@Composable
fun WindowPager(anchor: String, today: String, span: Span, onAnchor: (String) -> Unit, modifier: Modifier = Modifier, content: @Composable (String) -> Unit) {
    val windows = remember { Windows(span, anchor, anchor) }
    if (windows.shown != anchor || windows.span != span) {
        windows.span = span
        windows.base = anchor
        windows.shown = anchor
        windows.laidOut++
    }
    val base = windows.base
    val report by rememberUpdatedState(onAnchor)
    val last by rememberUpdatedState(today)
    // By count and not by date: back to the anchor it started from is a new start too.
    key(windows.laidOut) {
        val pager = remember { PagerState(WINDOWS_BACK) { WINDOWS_BACK + 1 + windowsAhead(base, last, span) } }
        LaunchedEffect(pager) {
            snapshotFlow { windowAt(base, last, span, pager.settledPage - WINDOWS_BACK) }.collect { at ->
                if (at != windows.shown) {
                    windows.shown = at
                    report(at)
                }
            }
        }
        HorizontalPager(pager, modifier.fillMaxWidth(), pageSpacing = dimensionResource(R.dimen.space_4), verticalAlignment = Alignment.Top) { page ->
            Column(verticalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.space_3))) {
                content(windowAt(base, last, span, page - WINDOWS_BACK))
            }
        }
    }
}
