package com.haelan.android

import androidx.health.connect.client.records.MealType
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Mass
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset

/**
 * An upload is put in time order and cut at twelve hours by the instant each point carries, read
 * back out of the JSON the mappers wrote. [WireTime] leaves zero seconds out of an interval's
 * time, so the points here come from the mappers themselves: a time the reader cannot parse
 * counts as unknown, and such a point is neither ordered nor measured.
 */
class UploadInstantTest {

    private val offset = ZoneOffset.ofHours(2)
    private val wholeMinute = Instant.parse("2026-08-18T07:30:00Z")

    private fun food(at: Instant, zone: ZoneOffset? = offset, id: String = "hc-$at"): JSONObject =
        SyncEngine.toNutritionPoints(
            listOf(
                NutritionRecord(
                    startTime = at,
                    startZoneOffset = zone,
                    endTime = at.plusSeconds(600),
                    endZoneOffset = zone,
                    metadata = Metadata.unknownRecordingMethodWithId(id),
                    mealType = MealType.MEAL_TYPE_UNKNOWN,
                ),
            ),
        ).single()

    private fun weight(at: Instant): JSONObject =
        SyncEngine.toWeightPoints(
            listOf(WeightRecord(at, offset, Mass.kilograms(80.0), Metadata.unknownRecordingMethodWithId("hc-$at"))),
        ).single()

    /** The clock a chunk is measured with: the instant plus the offset beside it. */
    private fun local(at: Instant): Long = at.plusSeconds(offset.totalSeconds.toLong()).toEpochMilli()

    private fun chunks(points: List<JSONObject>): List<List<JSONObject>> =
        SyncEngine.chunksInTimeOrder(points, false, { it.toString().length }, { SyncEngine.instantMsOf(it) })

    @Test
    fun `an interval that starts on a whole minute has a known instant`() {
        assertEquals(local(wholeMinute), SyncEngine.instantMsOf(food(wholeMinute)))
    }

    @Test
    fun `an interval on a whole minute without an offset has a known instant`() {
        assertEquals(wholeMinute.toEpochMilli(), SyncEngine.instantMsOf(food(wholeMinute, zone = null)))
    }

    @Test
    fun `an interval that starts between two minutes keeps its seconds and milliseconds`() {
        for (at in listOf(wholeMinute.plusSeconds(17), wholeMinute.plusMillis(17_250))) {
            assertEquals("$at", local(at), SyncEngine.instantMsOf(food(at)))
        }
    }

    @Test
    fun `a sample has a known instant on a whole minute and between two`() {
        for (at in listOf(wholeMinute, wholeMinute.plusSeconds(17), wholeMinute.plusMillis(17_250))) {
            assertEquals("$at", local(at), SyncEngine.instantMsOf(weight(at)))
        }
    }

    @Test
    fun `a time nobody can read stays unknown`() {
        val point = food(wholeMinute)
        point.getJSONObject("nutritionLog").getJSONObject("interval").put("startTime", "this morning")
        assertNull(SyncEngine.instantMsOf(point))
    }

    @Test
    fun `intervals on whole minutes are sent in time order and never more than twelve hours at once`() {
        // Two days, an entry every three hours, handed over the way a change feed can: out of order.
        val times = (0L until 16L).map { wholeMinute.plus(Duration.ofHours(it * 3)) }
        val sent = chunks(times.reversed().map { food(it) })

        assertEquals(times.map { "hc-$it" }, sent.flatten().map { it.getString("name") })
        assertEquals(listOf(5, 5, 5, 1), sent.map { it.size })
        for (chunk in sent) {
            val instants = chunk.map { SyncEngine.instantMsOf(it)!! }
            assertTrue(instants.last() - instants.first() <= SyncEngine.MAX_CHUNK_SPAN_MS)
        }
    }

    @Test
    fun `whole minutes and times with seconds share one order`() {
        val times = listOf(wholeMinute, wholeMinute.plusSeconds(90), wholeMinute.plusSeconds(180))
        val sent = chunks(listOf(times[1], times[2], times[0]).map { food(it) })
        assertEquals(times.map { "hc-$it" }, sent.single().map { it.getString("name") })
    }
}
