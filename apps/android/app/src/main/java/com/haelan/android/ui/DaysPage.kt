package com.haelan.android.ui

import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.haelan.android.R
import com.haelan.android.app.Figures
import com.haelan.android.app.OrWebsite
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.picked
import com.haelan.android.app.refresh
import com.haelan.android.pages.PageKey
import org.json.JSONObject

private val SPANS = listOf(Span.DAY, Span.DAYS_7, Span.DAYS_30, Span.MONTHS_12)

/** What a [DaysPage] shows: the [span] that ends on [end]. */
class DaysShown(
    val span: Span,
    val end: String,
    /** The person's today as the app knows it, which can be a stored one: [PageContext.current] says whether it still is. */
    val today: String,
    /** Whether [end] was today when the app last heard, and is not any more. */
    val over: Boolean,
    /** Shows one day instead. */
    val openDay: (String) -> Unit,
    /** Makes way for the website's page. */
    val tooOld: @Composable () -> Unit,
)

/**
 * A page about a day, 7 days, 30 days or 12 months, swiped through time or opened on a day of the
 * calendar. It opens on the [first] span that ends on [date], or on today. A tab has no
 * [onBack], and has the + for whoever may log. [body] draws each window with a [PageBody].
 */
@Composable
fun PageContext.DaysPage(
    title: String,
    first: Span,
    onBack: (() -> Unit)?,
    date: String? = null,
    body: @Composable (DaysShown) -> Unit,
) = OrWebsite { tooOld ->
    val tab = onBack == null
    var span by rememberSaveable { mutableStateOf(first.takeIf { it in SPANS } ?: Span.DAY) }
    // The last day of what is on screen; null while that is today, so the page goes along past midnight.
    var anchor by rememberSaveable { mutableStateOf(date) }

    // The dashboard names today. Until it has, this page asks for the same answer itself.
    var named by remember { mutableStateOf<String?>(null) }
    val today = this.today ?: named
    // A value and not a function: Compose takes two references to a function for the same one, whatever day they know.
    val show: (String) -> Unit = { day -> anchor = day.takeIf { it != today } }
    PageFrame(
        title = title,
        tab = tab,
        onBack = onBack,
        onLog = if (tab && logAllowed) ({ log((anchor ?: today.takeUnless { current }).takeIf { span == Span.DAY }) }) else null,
        modifier = Modifier.statusBarsPadding(),
        actions = {
            if (today != null) DayPicker(anchor ?: today, today, onPick = { anchor = picked(it, today, isToday(today)) })
        },
        above = { SpanPicker(SPANS, stringResource(R.string.glance_day_nav_label), span, { span = it }) },
    ) {
        if (today == null) {
            Figures(PageKey.GLANCE, { JSONObject(it).getString("today") }, tooOld) { state ->
                LaunchedEffect(state.value) { named = state.value }
                PageBody(state, refresh(PageKey.GLANCE), zone) {}
            }
        } else {
            WindowPager(anchor ?: today, today, span, show) { end ->
                body(
                    DaysShown(
                        span, end, today,
                        over = end == today && !isToday(today),
                        openDay = { day ->
                            span = Span.DAY
                            anchor = picked(day, today, isToday(today))
                        },
                        tooOld,
                    ),
                )
            }
        }
    }
}
