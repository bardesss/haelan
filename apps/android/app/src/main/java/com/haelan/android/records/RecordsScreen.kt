package com.haelan.android.records

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.webPathOf
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageState
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.PageBody
import com.haelan.android.ui.PageFrame
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.Tile
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.rememberPartText
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** Records: the newest and how it was built up, then the best days or one sport's records. */
@Composable
fun RecordsScreen(context: PageContext) {
    // A server from before this answer has the website's page, which brings its own title.
    var tooOld by remember { mutableStateOf(false) }
    if (tooOld) return context.website()
    val leave: @Composable () -> Unit = { LaunchedEffect(Unit) { tooOld = true } }

    val words = rememberRecordsWords()
    // The group somebody chose, by its key. Until then it is the newest record's own.
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val today = context.today
    PageFrame(stringResource(R.string.more_records), tab = false, context.back, onLog = null, Modifier.statusBarsPadding()) {
        if (today == null) {
            // Without a day there is no saying how long ago a record is.
            if (context.glance.problem == PageState.Problem.ServerTooOld) leave()
            else PageBody(context.glance, refreshOf(context, PageKey.GLANCE), context.zone) {}
            return@PageFrame
        }
        // A record stops being new with the day, so a new day asks again. Opening the page has asked for this one.
        var askedOn by remember { mutableStateOf(today) }
        LaunchedEffect(today) {
            if (askedOn != today) {
                askedOn = today
                context.loader.refresh(RECORDS)
            }
        }
        context.Figures(RECORDS, RecordsPage::parse, leave) { state ->
            val groups = remember(state.value, words) { state.value?.let(words::groups).orEmpty() }
            val shown = if (state.value == null || groups.isNotEmpty()) state else state.copy(value = null, problem = state.problem ?: PageState.Problem.Nothing)
            PageBody(shown, refreshOf(context, RECORDS), context.zone, nothing = words.none) {
                val page = shown.value ?: return@PageBody
                Records(words.newest(page), groups, chosen, { chosen = it }, words, today, context)
            }
        }
    }
}

@Composable
private fun Records(
    newest: PersonalRecord?,
    groups: List<RecordGroup>,
    chosen: String?,
    onChoose: (String) -> Unit,
    words: RecordsWords,
    today: String,
    context: PageContext,
) {
    fun open(record: PersonalRecord) = context.nav(
        if (record.sessionId != null) AppRoute.Workout(record.sessionId)
        // The app's page of a day's activity. It has no floors or total calories, and no other page of a day has.
        else AppRoute.Day(AppTab.ACTIVITY, Span.DAY, record.date.takeUnless(context::isToday)),
    )
    if (newest != null) {
        Tile(
            words.newestLabel(newest, today.takeIf { context.current }), words.value(newest), detail = words.title(newest), large = true,
            onOpen = { open(newest) },
            picture = { RecordSteps(newest, today, words.history(newest)) },
        )
    }
    val group = groups.firstOrNull { it.key == chosen } ?: groups.firstOrNull { newest != null && it.sport == newest.sport } ?: groups.first()
    // Days alone need no name; a sport alone does.
    if (groups.size > 1 || group.sport != null) GroupChips(groups, group, onChoose)
    if (group.rows.isNotEmpty()) FigureRows {
        group.rows.forEach { record -> RecordRow(record, words) { open(record) } }
    }
    if (group.fastest.isNotEmpty()) Fastest(group.fastest, words, ::open)
    val title = stringResource(R.string.more_records)
    // The website has a card for each sport, and its best days at the top.
    val path = webPathOf(AppRoute.Records) + group.sport?.let { "#$it" }.orEmpty()
    FigureRows { FigureRow(words.all, FigureText(""), onOpen = { context.nav(AppRoute.Web(path, title)) }) }
}

/** The days and the sports, on one line that scrolls from edge to edge, as far at first as the [chosen] one needs. */
@Composable
private fun GroupChips(groups: List<RecordGroup>, chosen: RecordGroup, onChoose: (String) -> Unit) {
    val gutter = dimensionResource(R.dimen.space_4)
    val gutterPx = with(LocalDensity.current) { gutter.roundToPx() }
    val scroll: ScrollState = rememberScrollState()
    // Where the chosen one ends, within the row's margins.
    var end by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(Unit) {
        val needed = snapshotFlow { end }.filterNotNull().first() + gutterPx * 2 - scroll.viewportSize
        if (needed > 0) scroll.scrollTo(needed)
    }
    Row(
        Modifier
            // Over the page's own margins.
            .layout { row, constraints ->
                val width = constraints.maxWidth + gutterPx * 2
                val placed = row.measure(constraints.copy(minWidth = width, maxWidth = width))
                layout(constraints.maxWidth, placed.height) { placed.place(-gutterPx, 0) }
            }
            .selectableGroup()
            .horizontalScroll(scroll)
            .padding(horizontal = gutter),
        Arrangement.spacedBy(dimensionResource(R.dimen.space_2)),
    ) {
        groups.forEach { group ->
            val on = group.key == chosen.key
            val round = RoundedCornerShape(dimensionResource(R.dimen.space_6))
            Box(
                Modifier
                    .onPlaced { if (on && end == null) end = it.positionInParent().x.toInt() + it.size.width }
                    .clip(round)
                    .selectable(on, role = Role.Tab) { onChoose(group.key) }
                    .heightIn(min = dimensionResource(R.dimen.space_8))
                    .background(colorResource(if (on) R.color.accent else R.color.surface_card), round)
                    .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_2)),
                Alignment.Center,
            ) {
                Text(
                    group.name,
                    style = MaterialTheme.typography.bodyLarge.copy(fontWeight = if (on) FontWeight.Bold else FontWeight.Normal),
                    color = colorResource(if (on) R.color.surface_page else R.color.text_primary),
                    maxLines = 1,
                )
            }
        }
    }
}

/** From this letter size on a name and a value have no room on one line. */
private const val VALUE_UNDER_FROM = 1.5f

@Composable
private fun RecordRow(record: PersonalRecord, words: RecordsWords, onOpen: () -> Unit) {
    val type = MaterialTheme.typography
    val primary = colorResource(R.color.text_primary)
    val under = LocalDensity.current.fontScale >= VALUE_UNDER_FROM
    val value = @Composable { Text(words.value(record).toString(), style = type.bodyLarge.copy(fontWeight = FontWeight.Bold), color = primary) }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .heightIn(min = 64.dp)
            .padding(horizontal = dimensionResource(R.dimen.space_4), vertical = dimensionResource(R.dimen.space_2)),
        Arrangement.spacedBy(dimensionResource(R.dimen.space_3)),
        Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.space_2))) {
                Text(words.name(record), Modifier.align(Alignment.CenterVertically), style = type.bodyLarge, color = primary)
                if (record.isNew) New(words, Modifier.align(Alignment.CenterVertically))
            }
            Text(words.date(record.date), style = type.bodyMedium, color = colorResource(R.color.text_muted))
            if (under) value()
        }
        if (!under) value()
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, Modifier.size(18.dp), tint = colorResource(R.color.text_faint))
    }
}

@Composable
private fun New(words: RecordsWords, modifier: Modifier = Modifier) {
    Text(
        words.new,
        modifier
            .background(colorResource(R.color.accent_soft), RoundedCornerShape(dimensionResource(R.dimen.space_3)))
            .padding(horizontal = dimensionResource(R.dimen.space_2)),
        style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold),
        color = colorResource(R.color.surface_card),
    )
}

/** A sport's fastest times, each under its distance and each opening the workout it was in. */
@Composable
private fun Fastest(records: List<PersonalRecord>, words: RecordsWords, onOpen: (PersonalRecord) -> Unit) {
    val type = MaterialTheme.typography
    PartCard {
        Text(words.fastest, style = type.bodyMedium, color = colorResource(R.color.text_muted))
        EvenColumns(if (records.size <= ONE_ROW) records.size else TWO_ROWS) {
            records.forEach { record ->
                val spoken = words.spoken(record)
                Column(
                    Modifier
                        .clickable(role = Role.Button) { onOpen(record) }
                        .semantics { contentDescription = spoken }
                        .heightIn(min = dimensionResource(R.dimen.space_8))
                        .padding(vertical = dimensionResource(R.dimen.space_1)),
                    Arrangement.Center,
                ) {
                    Text(words.distance(record), style = type.bodyMedium, color = colorResource(R.color.text_muted))
                    Text(words.value(record).toString(), style = type.titleMedium.copy(fontWeight = FontWeight.Bold), color = colorResource(R.color.text_primary))
                    if (record.isNew) New(words)
                }
            }
        }
    }
}

/** Up to this many fastest times stand on one line; more stand on two, three on each. */
private const val ONE_ROW = 4
private const val TWO_ROWS = 3

/** Equally wide columns, [most] on a line, or fewer when a word of one would not fit. */
@Composable
private fun EvenColumns(most: Int, content: @Composable () -> Unit) {
    val gap = dimensionResource(R.dimen.space_2)
    Layout(content, Modifier.fillMaxWidth()) { cells, constraints ->
        val space = gap.roundToPx()
        fun wide(columns: Int) = (constraints.maxWidth - space * (columns - 1)) / columns
        val needed = cells.maxOf { it.minIntrinsicWidth(Constraints.Infinity) }
        val columns = (most downTo 1).firstOrNull { wide(it) >= needed } ?: 1
        val rows = cells.map { it.measure(Constraints.fixedWidth(wide(columns))) }.chunked(columns)
        layout(constraints.maxWidth, rows.sumOf { row -> row.maxOf { it.height } }) {
            var y = 0
            rows.forEach { row ->
                row.forEachIndexed { column, cell -> cell.placeRelative(column * (wide(columns) + space), y) }
                y += row.maxOf { it.height }
            }
        }
    }
}

@Composable
private fun refreshOf(context: PageContext, key: PageKey): () -> Unit {
    val scope = rememberCoroutineScope()
    return { scope.launch { context.loader.refresh(key) } }
}

@Composable
private fun rememberRecordsWords(): RecordsWords {
    val resources = LocalResources.current
    val text = rememberPartText()
    return remember(resources, text) {
        val strings = object : Strings {
            override fun has(key: String) = key in RECORDS_STRING_IDS
            override fun get(key: String, args: Map<String, String>) = Strings.fill(resources.getString(RECORDS_STRING_IDS.getValue(key)), args)
        }
        RecordsWords(strings, text.words, text.locale)
    }
}
