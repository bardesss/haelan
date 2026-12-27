package com.haelan.android.more

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.BrandLine
import com.haelan.android.app.PageTop

/** What More shows. A figure or a state nobody has given yet is null, and its place stays empty. */
data class MoreUi(
    val page: MorePage?,
    /** The day [page] is from: without a connection it can be an earlier one than [today]. */
    val pageDay: String?,
    /** The day it is for the person now. */
    val today: String,
    val sources: SourceState?,
    /** The phone's last sync in words. */
    val lastSync: String,
    /** Whether the phone's own sync has a problem. */
    val syncProblem: Boolean,
    val person: String,
    val version: String,
)

/** The website's page with every source on it, and what is wrong with each. */
private const val SOURCES_PATH = "/settings#data"
private const val SETTINGS_PATH = "/settings"

/** From this letter size on, two tiles beside each other would break their words, and so would a row's two texts. */
private const val STACKED_FROM = 1.5f

@Composable
internal fun stacked() = LocalDensity.current.fontScale >= STACKED_FROM

private class Tile(val route: AppRoute, @DrawableRes val icon: Int, @StringRes val name: Int, val value: String?, val day: String? = null)

@Composable
fun MoreScreen(ui: MoreUi, words: MoreWords, onOpen: (AppRoute) -> Unit, onSignOut: () -> Unit) {
    val page = ui.page
    val tiles = listOfNotNull(
        Tile(AppRoute.BodyAge, R.drawable.ic_page_body_age, R.string.more_body_age, page?.let(words::bodyAge)),
        // The figure can be of an earlier day, and then that is the day it opens.
        Tile(page?.healthDay?.takeIf { it != ui.today }?.let(AppRoute::HealthDay) ?: AppRoute.Health, R.drawable.ic_page_health, R.string.more_health, page?.let(words::health), words.day(page?.healthDay, ui.today)),
        Tile(AppRoute.Weight, R.drawable.ic_page_weight, R.string.more_weight, page?.let(words::weight), words.day(page?.weightDay, ui.today)),
        Tile(AppRoute.Nutrition, R.drawable.ic_page_nutrition, R.string.more_nutrition, page?.let(words::nutrition), words.day(page?.kcalDay, ui.today))
            .takeIf { page?.hasNutrition != false },
        Tile(AppRoute.Logbook, R.drawable.ic_page_logbook, R.string.more_logbook, page?.takeIf { ui.pageDay == ui.today }?.let(words::logbook)),
        Tile(AppRoute.Records, R.drawable.ic_page_records, R.string.more_records, page?.let(words::record)),
    )
    val status = stringResource(R.string.more_status)
    val settings = stringResource(R.string.more_settings)
    val problem = MaterialTheme.colorScheme.error

    Column(Modifier.fillMaxSize()) {
        PageTop(stringResource(R.string.frame_tab_more), onUp = null)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val beside = if (stacked()) 1 else 2
                for (row in tiles.chunked(beside)) {
                    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        for (tile in row) TileCard(tile, onOpen, Modifier.weight(1f).fillMaxHeight())
                        if (row.size < beside) Spacer(Modifier.weight(1f))
                    }
                }
                Column(Modifier.fillMaxWidth().clip(CARD).background(MaterialTheme.colorScheme.surface)) {
                    MoreRow(
                        R.drawable.ic_page_sync, stringResource(R.string.more_phone_sync), ui.lastSync,
                        if (ui.syncProblem) problem else null,
                    ) { onOpen(AppRoute.PhoneSync) }
                    RowLine()
                    MoreRow(
                        R.drawable.ic_page_status, status, ui.sources?.let(words::sources).orEmpty(),
                        if (ui.sources is SourceState.Problems) problem else null,
                    ) { onOpen(AppRoute.Web(SOURCES_PATH, status)) }
                    RowLine()
                    MoreRow(R.drawable.ic_page_settings, settings, "", null) { onOpen(AppRoute.Web(SETTINGS_PATH, settings)) }
                    RowLine()
                    PersonRow(ui.person, onSignOut)
                }
            }
            BrandLine(
                32.dp, MaterialTheme.colorScheme.primary, lineAlpha = 0.35f,
                modifier = Modifier.padding(top = 32.dp),
            )
            Text(
                "${stringResource(R.string.app_name)} ${ui.version}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 24.dp),
            )
        }
    }
}

private val CARD = RoundedCornerShape(24.dp)

@Composable
private fun TileCard(tile: Tile, onOpen: (AppRoute) -> Unit, modifier: Modifier) {
    Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = modifier
            .clip(CARD)
            .background(MaterialTheme.colorScheme.surface)
            .clickable(role = Role.Button) { onOpen(tile.route) }
            .padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(painterResource(tile.icon), contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(22.dp))
            // One word in most languages, and a long one in some: smaller rather than broken.
            BasicText(
                stringResource(tile.name),
                style = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                maxLines = 1,
                softWrap = false,
                autoSize = TextAutoSize.StepBased(minFontSize = 8.sp, maxFontSize = 16.sp, stepSize = 0.5.sp),
            )
        }
        // The line is there without a figure too, so a tile does not grow when its figure arrives.
        Text(
            tile.value.orEmpty(),
            style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.onSurface,
        )
        if (tile.day != null) Text(
            tile.day,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** One line of a card that opens something: its name, its [value], and under both a [detail] when there is one. */
@Composable
internal fun MoreRow(@DrawableRes icon: Int, name: String, value: String, valueColor: Color?, detail: String? = null, onClick: () -> Unit) {
    val press = Modifier.clickable(role = Role.Button, onClick = onClick)
    RowFrame(icon, press, texts = {
        val color = valueColor ?: MaterialTheme.colorScheme.onSurfaceVariant
        Column {
            if (stacked()) {
                RowName(name)
                if (value.isNotEmpty()) Text(value, style = MaterialTheme.typography.bodyMedium, color = color)
            } else Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                RowName(name)
                Text(value, Modifier.weight(1f), color, textAlign = TextAlign.End, style = MaterialTheme.typography.bodyMedium)
            }
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }) {
        Icon(painterResource(R.drawable.ic_chevron_right), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun PersonRow(name: String, onSignOut: () -> Unit) {
    RowFrame(R.drawable.ic_account, Modifier, texts = { RowName(name) }) {
        TextButton(onSignOut, Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.more_sign_out)) }
    }
}

@Composable
private fun RowName(name: String) =
    Text(name, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)

@Composable
private fun RowFrame(
    @DrawableRes icon: Int,
    modifier: Modifier,
    texts: @Composable () -> Unit,
    end: @Composable RowScope.() -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        modifier = modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 18.dp, end = 14.dp, top = 4.dp, bottom = 4.dp),
    ) {
        Icon(painterResource(icon), contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(22.dp))
        Box(Modifier.weight(1f)) { texts() }
        end()
    }
}

@Composable
internal fun RowLine() = HorizontalDivider(Modifier.padding(horizontal = 18.dp), color = MaterialTheme.colorScheme.outlineVariant)
