package com.haelan.android

import androidx.health.connect.client.records.BodyWaterMassRecord
import androidx.health.connect.client.records.BoneMassRecord
import androidx.health.connect.client.records.LeanBodyMassRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Mass
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneOffset

/** Lean mass, bone mass and body water cross the way weight does: grams, as a string. */
class BodyMassPointsTest {

    private val at = Instant.parse("2026-08-18T07:00:00Z")
    private val offset = ZoneOffset.ofHours(2)
    private val mass = Mass.kilograms(62.35)
    private val metadata = Metadata.unknownRecordingMethodWithId("hc-1")

    private fun assertPoint(payloadKey: String, point: JSONObject) {
        assertEquals("hc-1", point.getString("name"))
        assertEquals(setOf("name", payloadKey), point.keys().asSequence().toSet())
        val payload = point.getJSONObject(payloadKey)
        assertEquals(setOf("sampleTime", "massGrams"), payload.keys().asSequence().toSet())
        // get, not getString: the value has to be a string on the wire, not a number read as one.
        assertEquals("62350", payload.get("massGrams"))
        val sampleTime = payload.getJSONObject("sampleTime")
        assertEquals("2026-08-18T07:00:00Z", sampleTime.getString("physicalTime"))
        assertEquals("7200s", sampleTime.getString("utcOffset"))
    }

    @Test
    fun `lean mass`() {
        val record = LeanBodyMassRecord(at, offset, mass, metadata)
        assertPoint("leanBodyMass", SyncEngine.toLeanMassPoints(listOf(record)).single())
        assertEquals(at, SyncEngine.startOf(record))
    }

    @Test
    fun `bone mass`() {
        val record = BoneMassRecord(at, offset, mass, metadata)
        assertPoint("boneMass", SyncEngine.toBoneMassPoints(listOf(record)).single())
        assertEquals(at, SyncEngine.startOf(record))
    }

    @Test
    fun `body water`() {
        val record = BodyWaterMassRecord(at, offset, mass, metadata)
        assertPoint("bodyWaterMass", SyncEngine.toBodyWaterPoints(listOf(record)).single())
        assertEquals(at, SyncEngine.startOf(record))
    }
}
