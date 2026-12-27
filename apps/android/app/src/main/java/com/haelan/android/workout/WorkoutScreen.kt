package com.haelan.android.workout

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.webPathOf
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.GLANCE_STRING_IDS
import com.haelan.android.glance.ui.glanceLocale
import com.haelan.android.pages.PageKey
import com.haelan.android.ui.CHART_STRING_IDS
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.RangeBar
import com.haelan.android.ui.RangeValues
import com.haelan.android.ui.Tile
import com.haelan.android.ui.ZoneBar
import com.haelan.android.ui.ZonePart
import com.haelan.android.ui.format.FigureText
import kotlinx.coroutines.launch
import java.net.URLEncoder

/** Where the title starts beside the arrow back: under it stands when the activity was. */
private val UNDER_TITLE = 44.dp

/** The arrow is taller than the title, which leaves this much too much room between the title and that line. */
private val CLOSER = 8.dp

private fun workoutKey(sessionId: String) = PageKey("workout/" + URLEncoder.encode(sessionId, "UTF-8").replace("+", "%20"))

/** One activity: where it went, how it compares with the ones before it, and its heart rate. */
@Composable
fun WorkoutScreen(route: AppRoute.Workout, context: PageContext) {
    val words = rememberWorkoutPageWords()
    val scope = rememberCoroutineScope()
    val key = workoutKey(route.sessionId)
    // The website's page brings its own title, so it takes the place of this page as a whole.
    context.Figures(key, WorkoutPage::parse) { state ->
        val page = state.value
        val title = page?.let(words::title) ?: stringResource(R.string.frame_tab_activity)
        PageFrame(
            title, tab = false, context.back, onLog = null, Modifier.statusBarsPadding(),
            above = {
                if (page != null) {
                    Text(
                        words.moment(page), Modifier.padding(start = UNDER_TITLE).offset(y = -CLOSER),
                        style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted),
                    )
                }
            },
        ) {
            PageBody(state, { scope.launch { context.loader.refresh(key) } }, context.zone, nothing = stringResource(R.string.workout_nothing)) {
                if (page != null) WorkoutFigures(page, words) { context.nav(AppRoute.Web(webPathOf(route), title)) }
            }
        }
    }
}

@Composable
private fun WorkoutFigures(page: WorkoutPage, words: WorkoutPageWords, onAll: () -> Unit) {
    if (page.route.size > 1) PartCard { RouteLine(page.route, stringResource(R.string.workout_route)) }
    val hero = words.hero(page)
    if (hero != null && page.hero != null) {
        val earlier = page.hero.figure.strip.count { it.value != null } > 1
        Tile(
            hero.label, hero.figure, detail = hero.verdict, judged = hero.judged, large = true,
            aside = if (earlier) ({ Earlier(page.hero, hero.label) }) else null,
        )
    }
    words.note(page)?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted)) }
    val lead = words.lead(page)
    if (lead.isNotEmpty()) LeadFigures(lead)
    if (page.heartRate != null || page.zones.isNotEmpty()) HeartRateCard(page, words)
    FigureRows { FigureRow(stringResource(R.string.page_all_figures), FigureText(""), onOpen = onAll) }
}

/** Up to four figures beside each other on one card, or on a row each when a name or a value does not fit its share. */
@Composable
private fun LeadFigures(lead: List<Lead>) {
    val type = MaterialTheme.typography
    val small = type.bodyMedium.copy(color = colorResource(R.color.text_muted))
    val bold = type.bodyLarge.copy(fontWeight = FontWeight.Bold, color = colorResource(R.color.text_primary))
    val gap = dimensionResource(R.dimen.space_3)
    val inset = dimensionResource(R.dimen.space_4)
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val share = with(LocalDensity.current) { ((maxWidth - inset * 2 - gap * (lead.size - 1)) / lead.size).toPx() }
        fun fits(text: String, style: TextStyle) = measurer.measure(text, style, maxLines = 1, softWrap = false).size.width <= share
        if (lead.all { fits(it.label, small) && fits(it.text, bold) }) {
            PartCard {
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    lead.forEach { one ->
                        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
                            Text(one.label, style = small, maxLines = 1)
                            Text(one.text, style = bold, maxLines = 1)
                            one.range()?.let {
                                RangeBar(it.value, it.low, it.high, it.judged, it.spoken, Modifier.padding(top = dimensionResource(R.dimen.space_2)).fillMaxWidth())
                            }
                        }
                    }
                }
            }
        } else {
            FigureRows { lead.forEach { FigureRow(it.label, FigureText(it.text), it.range()) } }
        }
    }
}

private fun Lead.range(): RangeValues? = figure.usual?.let { RangeValues(figure.value, it.low, it.high, figure.judged, verdict.orEmpty()) }

@Composable
private fun HeartRateCard(page: WorkoutPage, words: WorkoutPageWords) {
    val gap = dimensionResource(R.dimen.space_3)
    PartCard {
        FlowRow(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.SpaceBetween) {
            Text(stringResource(R.string.workout_heart_rate), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            words.highest(page)?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_primary)) }
        }
        if (page.heartRate != null && page.times != null) {
            HeartRateLine(page.heartRate, page.zoneBounds, maxOf(page.times.endMs - page.times.startMs, 1L) / 1000.0, Modifier.padding(top = gap))
            LineEnds(words.ends(page.times))
        }
        if (page.zones.isNotEmpty()) {
            ZoneBar(page.zones.map { (zone, minutes) -> ZonePart(words.zoneName(zone), minutes, words.minutes(minutes), zoneColor(zone)) }, Modifier.padding(top = gap))
            words.zonesNote(page)?.let {
                Text(it, Modifier.padding(top = gap), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            }
        }
    }
}

/** What only this page says. A map for the reason GLANCE_STRING_IDS is one. */
private val WORKOUT_STRING_IDS: Map<String, Int> = mapOf(
    "workout_pace" to R.string.workout_pace,
    "workout_speed" to R.string.workout_speed,
    "workout_swim_pace" to R.string.workout_swim_pace,
    "workout_moving_time" to R.string.workout_moving_time,
    "workout_elapsed" to R.string.workout_elapsed,
    "workout_duration" to R.string.workout_duration,
    "workout_zones_estimated" to R.string.workout_zones_estimated,
    "workout_distance" to R.string.workout_distance,
    "workout_calories" to R.string.workout_calories,
    "workout_steps" to R.string.workout_steps,
    "workout_heart_rate" to R.string.workout_heart_rate,
    "workout_highest" to R.string.workout_highest,
    "workout_highest_short" to R.string.workout_highest_short,
    "workout_time" to R.string.workout_time,
    "workout_load" to R.string.workout_load,
    "workout_zone_light" to R.string.workout_zone_light,
    "workout_zone_moderate" to R.string.workout_zone_moderate,
    "workout_zone_vigorous" to R.string.workout_zone_vigorous,
    "workout_zone_peak" to R.string.workout_zone_peak,
    "workout_pending" to R.string.workout_pending,
    "workout_filled" to R.string.workout_filled,
    "workout_filled_rate" to R.string.workout_filled_rate,
) + GLANCE_STRING_IDS + CHART_STRING_IDS

@Composable
private fun rememberWorkoutPageWords(): WorkoutPageWords {
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    return remember(resources, LocalConfiguration.current) {
        val strings = object : Strings {
            override fun has(key: String) = key in WORKOUT_STRING_IDS
            override fun get(key: String, args: Map<String, String>) =
                Strings.fill(resources.getString(checkNotNull(WORKOUT_STRING_IDS[key]) { "no string resource for $key" }), args)
        }
        WorkoutPageWords(strings, glanceLocale(resources.getString(R.string.glance_locale)))
    }
}
