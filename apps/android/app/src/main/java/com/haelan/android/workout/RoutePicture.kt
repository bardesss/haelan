package com.haelan.android.workout

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import java.util.Locale

/**
 * Where an activity went. Over the streets if the server's admin allows them, which every opening of
 * the page asks again; and as [RouteLine] if not, while they are drawn, and when they do not come.
 */
@Composable
fun RoutePicture(points: List<RoutePoint>, streets: Streets?) {
    val allowed by produceState(false) { value = streets?.allowed() == true }
    if (streets != null && allowed) OverStreets(points, streets) else RouteLine(points, stringResource(R.string.workout_route))
}

/** At large letters the words under the map take more than their part, and it may not become a strip. */
private val LEAST_MAP = 110.dp

/** As tall as the line alone, so the page does not move when the streets come; only at large letters taller. */
@Composable
private fun OverStreets(points: List<RoutePoint>, streets: Streets) {
    val resources = LocalResources.current
    val file = remember(resources) { resources.openRawResource(R.raw.map_style).bufferedReader().use { it.readText() } }
    val colors = MAP_COLORS.mapValues { (_, id) -> colorResource(id).hex() }
    val line = remember(points) { points.inOnePiece() }
    val style = remember(file, colors, line) { mapStyle(file, colors, line) }
    val credit = remember(file) { mapCredit(file).inWords() }
    val small = MaterialTheme.typography.bodySmall.copy(color = colorResource(R.color.text_muted))
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val gap = dimensionResource(R.dimen.space_1)
        val under = gap + with(density) {
            measurer.measure(credit, small, constraints = Constraints(maxWidth = constraints.maxWidth)).size.height.toDp()
        }
        val tall = maxOf(ROUTE_HEIGHT - under, LEAST_MAP)
        val wanted = StreetPicture(style, routeBox(line), maxWidth.value.toInt(), tall.value.toInt().coerceAtLeast(1), density.density)
        val drawn by produceState<ImageBitmap?>(null, wanted) {
            // Of another theme or size, until this one is there.
            value = null
            value = streets.picture(wanted)?.asImageBitmap()
        }
        val picture = drawn
        if (picture == null) {
            RouteLine(points, stringResource(R.string.workout_route), Modifier.height(tall + under))
        } else {
            Column {
                Image(
                    picture, stringResource(R.string.workout_route_streets),
                    Modifier.fillMaxWidth().height(tall).clip(RoundedCornerShape(dimensionResource(R.dimen.radius_md))),
                    contentScale = ContentScale.FillBounds,
                )
                Text(credit, Modifier.padding(top = gap), style = small)
            }
        }
    }
}

/** As the map's style wants a colour. */
private fun Color.hex(): String = String.format(Locale.ROOT, "#%06X", toArgb() and 0xFFFFFF)

private fun List<Credit>.inWords(): AnnotatedString = buildAnnotatedString {
    val links = TextLinkStyles(SpanStyle(textDecoration = TextDecoration.Underline))
    for (part in this@inWords) {
        if (part.link == null) append(part.text) else withLink(LinkAnnotation.Url(part.link, links)) { append(part.text) }
    }
}
