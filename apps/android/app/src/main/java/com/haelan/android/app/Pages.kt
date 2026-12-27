package com.haelan.android.app

import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.haelan.android.R
import com.haelan.android.activity.ActivityChart
import com.haelan.android.activity.ActivityScreen
import com.haelan.android.activity.PERIOD
import com.haelan.android.bodyage.BodyAgeScreen
import com.haelan.android.dashboard.DashboardPage
import com.haelan.android.glance.Glance
import com.haelan.android.glance.LogPage
import com.haelan.android.glance.PersonZone
import com.haelan.android.health.HEALTH_PERIOD
import com.haelan.android.health.HealthChart
import com.haelan.android.health.HealthScreen
import com.haelan.android.logbook.LogbookScreen
import com.haelan.android.nutrition.NUTRITION_PERIOD
import com.haelan.android.nutrition.NutritionChart
import com.haelan.android.nutrition.NutritionScreen
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
import com.haelan.android.records.RecordsScreen
import com.haelan.android.recovery.RECOVERY_PERIOD
import com.haelan.android.recovery.RecoveryChart
import com.haelan.android.recovery.RecoveryScreen
import com.haelan.android.sleep.SLEEP_PERIOD
import com.haelan.android.sleep.SleepChart
import com.haelan.android.sleep.SleepScreen
import com.haelan.android.sync.PhoneSyncPage
import com.haelan.android.sync.WhatToSyncPage
import com.haelan.android.weight.WeightChartScreen
import com.haelan.android.weight.WeightScreen
import com.haelan.android.workout.Streets
import com.haelan.android.workout.WorkoutScreen
import kotlinx.coroutines.launch
import java.time.ZoneId
import java.util.Locale
import kotlin.reflect.KClass

/**
 * A native page. The five tabs share their routes, so a page for one of those says which [tab] it
 * is, and every large chart shares [AppRoute.Chart], so a page for that says the [source] its
 * figures come from: the page's path before the `?`. Every other page is its [route] alone.
 */
class Page(
    val route: KClass<out AppRoute>,
    val tab: AppTab? = null,
    val source: String? = null,
    val content: @Composable (AppRoute, PageContext) -> Unit,
)

/** What a page is given besides its route. */
class PageContext(
    /** Where a page gets its figures; [Figures] asks it. */
    val loader: PageLoader,
    /** Opens another page. */
    val nav: (AppRoute) -> Unit,
    /** Back to the page this one was opened from. */
    val back: () -> Unit,
    /** The person's own today, as the server last named it; null until it has. Before a page calls a day today it asks [isToday]. */
    val today: String?,
    /** The person's zone, for a clock time. */
    val zone: ZoneId,
    /** The language the words are in, for a number or a date among them. */
    val locale: Locale,
    /** Whether the person has quick logging on: without it a page has no +. */
    val logAllowed: Boolean,
    /** Opens the log sheet for a day, or for today. */
    val log: (String?) -> Unit,
    /** The website's page for the same route. */
    val website: @Composable () -> Unit,
    /** The server let the session go: the person signs in again. */
    val signedOut: () -> Unit,
    /** Today's dashboard, which the frame keeps open for every page. */
    val glance: PageState<Glance> = WAITING,
    /** The log of one day, for the page that is about it. */
    val logbook: LogPage? = null,
    /** The streets under a route; without them it is a plain line. */
    val streets: Streets? = null,
) {
    /** Whether [today] still is: a stored dashboard may be of a day that is over by now, until the server has answered. */
    val current: Boolean get() = stillToday(glance.fetchedAtMs, System.currentTimeMillis(), zone)

    /** Whether a page may call [day] today. */
    fun isToday(day: String): Boolean = (today == null || day == today) && current
}

/** Whether what the server called today at [fetchedAtMs] is today at [nowMs]; so it is while it has not said. */
internal fun stillToday(fetchedAtMs: Long?, nowMs: Long, zone: ZoneId): Boolean = fetchedAtMs == null || PersonZone.sameDay(fetchedAtMs, nowMs, zone)

/**
 * What a page keeps of [day], picked by its date, or asks the website for: its date, or null for [today] while that is
 * [current], so the page goes along past midnight. A today that is over stays the day that was picked.
 */
internal fun picked(day: String, today: String, current: Boolean): String? = day.takeIf { it < today || !current }

/**
 * The body of a native page: the figures of [page], read by [parse] and drawn by [content], stored
 * ones first and asked for again whenever the app comes back to the front. A server that does not
 * have the page yet gets the website's page instead, which it does have. A page that draws its own
 * title around this gives [tooOld], to make way for that page as a whole.
 *
 * Without a connection a [page] for today that was not opened yet today shows an earlier day's
 * figures. So a page takes the day it names from the answer, and one that puts two answers together
 * passes [older] false for the one that would then be of another day.
 */
@Composable
fun <T> PageContext.Figures(
    page: PageKey,
    parse: (String) -> T,
    tooOld: @Composable () -> Unit = website,
    older: Boolean = true,
    content: @Composable (PageState<T>) -> Unit,
) {
    key(loader, page, older) {
        // Remembered, since the loader itself does not hold on to it.
        val figures = remember { loader.open(page, older, parse) }
        val state by figures.collectAsStateWithLifecycle()
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        LaunchedEffect(Unit) {
            // Opening the page has asked already.
            var asked = true
            lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                if (!asked) loader.refresh(page)
                asked = false
            }
        }
        if (state.problem == PageState.Problem.SignedOut) LaunchedEffect(Unit) { signedOut() }
        if (state.problem == PageState.Problem.ServerTooOld) tooOld() else content(state)
    }
}

/** What a pull on a page does: it asks for [pages] again. */
@Composable
fun PageContext.refresh(vararg pages: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { pages.forEach { scope.launch { loader.refresh(it) } } }
}

/**
 * [page], until it draws its `tooOld`: the server does not have its answer yet. The website's page
 * brings its own title, so it then takes the place of this one as a whole.
 */
@Composable
fun PageContext.OrWebsite(page: @Composable (tooOld: @Composable () -> Unit) -> Unit) {
    var old by remember { mutableStateOf(false) }
    if (old) website() else page { LaunchedEffect(Unit) { old = true } }
}

/**
 * The native pages, one line each: the tabs in their order, then what More leads to in its order.
 * A route not listed opens its website page ([webPathOf]).
 */
val PAGES: List<Page> = listOf(
    Page(AppRoute.Tab::class, AppTab.DASHBOARD) { _, context -> context.DashboardPage() },
    Page(AppRoute.Tab::class, AppTab.SLEEP) { route, context -> SleepScreen(route, context) },
    Page(AppRoute.Day::class, AppTab.SLEEP) { route, context -> SleepScreen(route, context) },
    Page(AppRoute.Chart::class, source = SLEEP_PERIOD) { route, context -> SleepChart(route as AppRoute.Chart, context) },
    Page(AppRoute.Tab::class, AppTab.RECOVERY) { route, context -> RecoveryScreen(route, context) },
    Page(AppRoute.Day::class, AppTab.RECOVERY) { route, context -> RecoveryScreen(route, context) },
    Page(AppRoute.Chart::class, source = RECOVERY_PERIOD) { route, context -> RecoveryChart(route as AppRoute.Chart, context) },
    Page(AppRoute.Tab::class, AppTab.ACTIVITY) { route, context -> ActivityScreen(route, context) },
    Page(AppRoute.Day::class, AppTab.ACTIVITY) { route, context -> ActivityScreen(route, context) },
    Page(AppRoute.Chart::class, source = PERIOD) { route, context -> ActivityChart(route as AppRoute.Chart, context) },
    Page(AppRoute.Workout::class) { route, context -> WorkoutScreen(route as AppRoute.Workout, context) },
    Page(AppRoute.BodyAge::class) { _, context -> BodyAgeScreen(context) },
    Page(AppRoute.Health::class) { route, context -> HealthScreen(route, context) },
    Page(AppRoute.HealthDay::class) { route, context -> HealthScreen(route, context) },
    Page(AppRoute.Chart::class, source = HEALTH_PERIOD) { route, context -> HealthChart(route as AppRoute.Chart, context) },
    Page(AppRoute.Weight::class) { _, context -> WeightScreen(context) },
    Page(AppRoute.Chart::class, source = "weight/period") { route, context -> WeightChartScreen(route as AppRoute.Chart, context) },
    Page(AppRoute.Nutrition::class) { _, context -> NutritionScreen(context) },
    Page(AppRoute.Chart::class, source = NUTRITION_PERIOD) { route, context -> NutritionChart(route as AppRoute.Chart, context) },
    Page(AppRoute.Logbook::class) { _, context -> LogbookScreen(context) },
    Page(AppRoute.Records::class) { _, context -> RecordsScreen(context) },
    Page(AppRoute.PhoneSync::class) { _, context -> PhoneSyncPage(context) },
    Page(AppRoute.WhatToSync::class) { _, context -> WhatToSyncPage(context) },
)

fun pageFor(route: AppRoute, pages: List<Page> = PAGES): Page? =
    pages.firstOrNull {
        it.route.isInstance(route) && (it.tab == null || it.tab == tabOf(route)) && (it.source == null || it.source == sourceOf(route))
    }

private fun sourceOf(route: AppRoute): String? = (route as? AppRoute.Chart)?.source?.path?.substringBefore('?')

private fun tabOf(route: AppRoute): AppTab? = when (route) {
    is AppRoute.Tab -> route.tab
    is AppRoute.Day -> route.tab
    else -> null
}

/** The title above [route]'s page; null for a page that brings its own. */
@StringRes
internal fun titleOf(route: AppRoute): Int? = when (route) {
    is AppRoute.Tab -> tabName(route.tab)
    is AppRoute.Day -> tabName(route.tab)
    is AppRoute.Workout -> R.string.frame_tab_activity
    is AppRoute.Web, is AppRoute.Chart -> null
    AppRoute.Health, is AppRoute.HealthDay -> R.string.more_health
    AppRoute.Weight -> R.string.more_weight
    AppRoute.BodyAge -> R.string.more_body_age
    AppRoute.Nutrition -> R.string.more_nutrition
    AppRoute.Logbook -> R.string.more_logbook
    AppRoute.Records -> R.string.more_records
    AppRoute.PhoneSync, AppRoute.WhatToSync -> R.string.more_phone_sync
}

@StringRes
internal fun tabName(tab: AppTab): Int = when (tab) {
    AppTab.DASHBOARD -> R.string.frame_tab_dashboard
    AppTab.SLEEP -> R.string.frame_tab_sleep
    AppTab.RECOVERY -> R.string.frame_tab_recovery
    AppTab.ACTIVITY -> R.string.frame_tab_activity
    AppTab.MORE -> R.string.frame_tab_more
}
