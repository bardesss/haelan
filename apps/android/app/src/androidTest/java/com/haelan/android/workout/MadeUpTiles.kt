package com.haelan.android.workout

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.io.ByteArrayOutputStream
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.PI
import kotlin.math.asinh
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.tan

private const val EXTENT = 4096

/** How far past its edge a tile still draws, so that a line does not end there. */
private const val MARGIN = 128

private const val WEST = 3.985
private const val EAST = 4.045
private const val SOUTH = 54.092
private const val NORTH = 54.115

/**
 * The tile server, on the phone itself: a town that does not exist, in the middle of the North Sea
 * where the made-up walk is, with streets, houses, a park, a canal and names. [asked] is every
 * address the map fetched, and [broken] answers in the place of all of them.
 */
class MadeUpTiles : Interceptor {

    val asked = CopyOnWriteArrayList<String>()

    @Volatile
    var broken: (() -> Int)? = null

    override fun intercept(chain: Interceptor.Chain): Response {
        val url = chain.request().url
        asked += url.toString()
        val path = url.pathSegments
        val status = broken?.invoke() ?: 200
        val body = when {
            status != 200 -> ByteArray(0)
            url.encodedPath == "/planet" ->
                """{"tilejson":"3.0.0","tiles":["https://tiles.openfreemap.org/planet/made-up/{z}/{x}/{y}.pbf"],"minzoom":0,"maxzoom":14}""".toByteArray()
            path.first() == "planet" -> tile(path[2].toInt(), path[3].toInt(), path[4].removeSuffix(".pbf").toInt())
            path.first() == "fonts" -> letters(path[1], path[2].removeSuffix(".pbf"))
            else -> error("the map asked for $url")
        }
        return Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(status).message("made up")
            .header("Cache-Control", "max-age=86400").body(body.toResponseBody("application/octet-stream".toMediaType())).build()
    }
}

/** The bytes of a protocol buffer, the format of both a vector tile and its letters. */
private class Buffer {
    private val out = ByteArrayOutputStream()

    fun varint(value: Long) = apply {
        var rest = value
        while (rest >= 0x80) {
            out.write((rest and 0x7F or 0x80).toInt())
            rest = rest ushr 7
        }
        out.write(rest.toInt())
    }

    fun number(field: Int, value: Int) = varint(field * 8L).varint(value.toLong())
    fun signed(field: Int, value: Int) = number(field, zigzag(value))
    fun bytes(field: Int, value: ByteArray) = varint(field * 8L + 2).varint(value.size.toLong()).apply { out.write(value) }
    fun text(field: Int, value: String) = bytes(field, value.toByteArray())
    fun numbers(field: Int, values: List<Int>) = bytes(field, Buffer().apply { values.forEach { varint(it.toLong()) } }.done())
    fun done(): ByteArray = out.toByteArray()
}

private fun zigzag(value: Int) = (value shl 1) xor (value shr 31)

private typealias Spot = Pair<Int, Int>

/** The features of one layer of a tile. */
private class Layer(private val name: String) {
    private val keys = mutableListOf<String>()
    private val values = mutableListOf<String>()
    private val features = mutableListOf<ByteArray>()

    /** [type]: 1 a point, 2 a line, 3 a polygon. */
    fun add(type: Int, tags: Map<String, String>, spots: List<Spot>) {
        fun MutableList<String>.at(text: String) = indexOf(text).takeIf { it >= 0 } ?: size.also { add(text) }
        var last = 0 to 0
        fun moves(to: List<Spot>) = to.flatMap { spot ->
            listOf(zigzag(spot.first - last.first), zigzag(spot.second - last.second)).also { last = spot }
        }
        val drawn = listOf(1 or (1 shl 3)) + moves(spots.take(1)) +
            (if (spots.size > 1) listOf(2 or (spots.size - 1 shl 3)) + moves(spots.drop(1)) else emptyList()) +
            (if (type == 3) listOf(7 or (1 shl 3)) else emptyList())
        features += Buffer().numbers(2, tags.flatMap { (key, value) -> listOf(keys.at(key), values.at(value)) })
            .number(3, type).numbers(4, drawn).done()
    }

    fun done(): ByteArray = Buffer().number(15, 2).text(1, name).apply {
        features.forEach { bytes(2, it) }
        keys.forEach { text(3, it) }
        values.forEach { bytes(4, Buffer().text(1, it).done()) }
    }.number(5, EXTENT).done()
}

private fun tile(z: Int, x: Int, y: Int): ByteArray {
    val across = (1 shl z).toDouble()
    fun column(longitude: Double) = floor(((longitude + 180) / 360 * across - x) * EXTENT).toInt()
    fun row(latitude: Double) = floor(((1 - asinh(tan(Math.toRadians(latitude))) / PI) / 2 * across - y) * EXTENT).toInt()
    val inside = -MARGIN..EXTENT + MARGIN
    fun held(at: Int) = at.coerceIn(inside)

    val layers = listOf("landcover", "water", "building", "transportation", "transportation_name", "place").associateWith(::Layer)

    /** A box from south-west to north-east, as far as this tile has it. */
    fun box(layer: String, tags: Map<String, String>, south: Double, west: Double, north: Double, east: Double) {
        val (left, right) = held(column(west)) to held(column(east))
        val (top, bottom) = held(row(north)) to held(row(south))
        if (left < right && top < bottom) layers.getValue(layer).add(3, tags, listOf(left to top, right to top, right to bottom, left to bottom))
    }

    /** A street straight north or straight east, with its name. */
    fun street(name: String, kind: String, from: Spot, to: Spot) {
        if (from.first == to.first && from.first !in inside || from.second == to.second && from.second !in inside) return
        val spots = listOf(from, to).map { held(it.first) to held(it.second) }
        if (spots[0] == spots[1]) return
        layers.getValue("transportation").add(2, mapOf("class" to kind), spots)
        layers.getValue("transportation_name").add(2, mapOf("class" to kind, "name" to name), spots)
    }

    box("landcover", mapOf("class" to "grass"), 54.1005, 4.0045, 54.1035, 4.0115)
    box("landcover", mapOf("class" to "wood"), 54.108, 4.017, 54.113, 4.031)
    box("water", mapOf("class" to "river"), SOUTH, 4.0142, NORTH, 4.0152)
    box("water", mapOf("class" to "lake"), 54.095, 4.023, 54.0985, 4.033)
    val easts = generateSequence(WEST) { it + 0.002 }.takeWhile { it <= EAST }.toList()
    val norths = generateSequence(SOUTH) { it + 0.00125 }.takeWhile { it <= NORTH }.toList()
    easts.forEachIndexed { index, at ->
        val kind = if (index % 8 == 4) "primary" else "minor"
        street("Sample street $index", kind, column(at) to row(SOUTH), column(at) to row(NORTH))
        // Four houses to a block. Nobody has to find one by its number.
        for (block in norths) for (side in listOf(0.0003, 0.0011)) for (row in listOf(0.0002, 0.0007)) {
            if (at + side in 4.004..4.0115 && block + row in 54.1002..54.1035) continue
            box("building", emptyMap(), block + row, at + side, block + row + 0.0003, at + side + 0.0005)
        }
    }
    norths.forEachIndexed { index, at ->
        street("Example lane $index", if (index % 6 == 5) "secondary" else "minor", column(WEST) to row(at), column(EAST) to row(at))
    }
    val town = column(4.0175) to row(54.1037)
    if (town.first in 0 until EXTENT && town.second in 0 until EXTENT) layers.getValue("place").add(1, mapOf("class" to "town", "name" to "Madeupton"), listOf(town))
    return Buffer().apply { layers.values.forEach { bytes(3, it.done()) } }.done()
}

private const val LETTER_SIZE = 24

/** Around a letter, in its picture. */
private const val BORDER = 3

/** The letters a map is written with, each a picture of how far every pixel is from its edge. The phone's own font will do. */
private fun letters(font: String, range: String): ByteArray {
    val stack = Buffer().text(1, font).text(2, range)
    if (range == "0-255") for (letter in ' '..'~') stack.bytes(3, letter(letter))
    return Buffer().bytes(1, stack.done()).done()
}

private fun letter(letter: Char): ByteArray {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = LETTER_SIZE.toFloat()
        color = Color.BLACK
    }
    val bounds = Rect().also { paint.getTextBounds(letter.toString(), 0, 1, it) }
    val glyph = Buffer().number(1, letter.code)
    if (!bounds.isEmpty) {
        val wide = bounds.width() + 2 * BORDER
        val tall = bounds.height() + 2 * BORDER
        val drawn = Bitmap.createBitmap(wide, tall, Bitmap.Config.ARGB_8888)
        Canvas(drawn).drawText(letter.toString(), (BORDER - bounds.left).toFloat(), (BORDER - bounds.top).toFloat(), paint)
        val pixels = IntArray(wide * tall).also { drawn.getPixels(it, 0, wide, 0, 0, wide, tall) }
        fun ink(x: Int, y: Int) = x in 0 until wide && y in 0 until tall && Color.alpha(pixels[y * wide + x]) > 127
        glyph.bytes(2, ByteArray(wide * tall) { at ->
            val (x, y) = at % wide to at / wide
            val own = ink(x, y)
            var near = 8.0
            for (dy in -8..8) for (dx in -8..8) if (ink(x + dx, y + dy) != own) near = minOf(near, hypot(dx.toDouble(), dy.toDouble()))
            // Half a pixel to the edge between this one and that one; three quarters is the edge itself.
            val out = if (own) 0.5 - near else near - 0.5
            (255 * (0.75 - out / 8)).toInt().coerceIn(0, 255).toByte()
        })
    }
    return glyph.number(3, bounds.width()).number(4, bounds.height()).signed(5, bounds.left).signed(6, -bounds.top - 26)
        .number(7, paint.measureText(letter.toString()).toInt()).done()
}
