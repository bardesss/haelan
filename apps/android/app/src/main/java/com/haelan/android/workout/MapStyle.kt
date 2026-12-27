package com.haelan.android.workout

import com.haelan.android.R
import org.json.JSONArray
import org.json.JSONObject

/**
 * The colours `res/raw/map_style.json` names. That file is the website's own map style with a name
 * in the place of each colour, and `scripts/test/android-map-style-parity.test.ts` holds it to that.
 */
internal val MAP_COLORS: Map<String, Int> = mapOf(
    "map_land" to R.color.map_land,
    "map_water" to R.color.map_water,
    "map_park" to R.color.map_park,
    "map_building" to R.color.map_building,
    "map_road" to R.color.map_road,
    "map_road_major" to R.color.map_road_major,
    "map_label" to R.color.map_label,
    "map_label_halo" to R.color.map_label_halo,
    "accent" to R.color.accent,
)

/** [style] in [colors], each under its name in [MAP_COLORS], with [line] as its route and a dot where that starts. */
internal fun mapStyle(style: String, colors: Map<String, String>, line: List<RoutePoint>): String {
    val painted = JSONObject(colors.entries.fold(style) { text, (name, value) -> text.replace("\"$name\"", "\"$value\"") })
    fun RoutePoint.spot() = JSONArray(listOf(longitude, latitude))
    fun data(source: String) = painted.getJSONObject("sources").getJSONObject(source).getJSONObject("data")
    data("workout-route").getJSONObject("geometry").put("coordinates", JSONArray(line.map { it.spot() }))
    data("workout-route-markers").getJSONArray("features").getJSONObject(0).getJSONObject("geometry").put("coordinates", line.first().spot())
    return painted.toString()
}

/** A piece of the line that says whose map it is, with the page it opens. */
internal data class Credit(val text: String, val link: String?)

private val CREDIT = Regex("""<a href="([^"]+)"[^>]*>([^<]*)</a>|[^<]+""")

/** The line under the map, which [style] has as the website shows it. */
internal fun mapCredit(style: String): List<Credit> {
    val html = JSONObject(style).getJSONObject("sources").getJSONObject("openfreemap").getString("attribution")
    return CREDIT.findAll(html).map { found ->
        val link = found.groups[1]?.value
        Credit((if (link == null) found.value else found.groupValues[2]).replace("&copy;", "©"), link)
    }.toList()
}
