package com.haelan.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The rule the app promises about its own uploads: a type travels only when a real path
 * produced it. Before this table existed, five types came from a random generator on the
 * phone (A-03), so these tests are mostly about what must not come back.
 */
class SyncTypesTest {

    private val inventedDailyTypes = listOf(
        "active-minutes",
        "active-zone-minutes",
        "daily-sleep-temperature-derivations",
        "daily-heart-rate-zones",
    )

    private val averagedOnTheDevice = listOf(
        "daily-heart-rate-variability",
        "daily-oxygen-saturation",
        "daily-respiratory-rate",
        "daily-vo2-max",
    )

    @Test
    fun everyTypeIsReadFromHealthConnect() {
        assertEquals(setOf(SyncTypes.HEALTH_CONNECT), SyncTypes.ALL.map { it.source }.toSet())
    }

    @Test
    fun anInventedTypeIsRefusedRatherThanSent() {
        for (dataTypeId in inventedDailyTypes + averagedOnTheDevice) {
            assertFalse(dataTypeId, SyncTypes.isDeclared(dataTypeId))
            assertThrows(IllegalStateException::class.java) { SyncTypes.declared(dataTypeId) }
        }
    }

    @Test
    fun theRestingHeartRateIsStillSentBecauseTheDeviceComputesIt() {
        assertTrue(SyncTypes.isDeclared("daily-resting-heart-rate"))
    }

    /**
     * The fifth of A-03's invented types survived phase 2 on the strength of a measurement, not
     * of a second look: a measurement found BasalMetabolicRateRecord, one record a day. The four above
     * have no record class in connect-client at all.
     */
    @Test
    fun theBasalRateIsSentBecauseHealthConnectRecordsIt() {
        assertTrue(SyncTypes.isDeclared("basal-energy-burned"))
    }

    @Test
    fun everyToggleOnTheScreenNamesADeclaredType() {
        assertEquals(SyncTypes.KEYS.toSet(), SyncTypes.ALL.map { it.key }.toSet())
        for (key in SyncTypes.KEYS) {
            assertTrue(key, SyncTypes.typesFor(key).isNotEmpty())
        }
    }

    @Test
    fun aTypeIsDeclaredOnceAndItsIdAppearsOnce() {
        assertEquals(SyncTypes.KEYS.size, SyncTypes.KEYS.toSet().size)
        assertEquals(SyncTypes.ALL.size, SyncTypes.ALL.map { it.dataTypeId }.toSet().size)
    }

    @Test
    fun everyDeclaredTypeIsReachableFromAToggle() {
        for (type in SyncTypes.ALL) {
            assertTrue(type.dataTypeId, type.key in SyncTypes.KEYS)
        }
    }

    /** The ids are archived by the instance, so they are fixed. */
    @Test
    fun theLaterBodyMeasuresFollowBodyFatUnderTheirOwnIds() {
        val at = SyncTypes.BODY_KEYS.indexOf("body_fat")
        val keys = SyncTypes.BODY_KEYS.subList(at + 1, at + 4)
        assertEquals(listOf("lean_mass", "bone_mass", "body_water"), keys)
        assertEquals(listOf("lean-body-mass", "bone-mass", "body-water-mass"), keys.map { SyncTypes.forKey(it).dataTypeId })
    }

    @Test
    fun foodFollowsHydrationUnderGooglesId() {
        assertEquals(listOf("hydration", "nutrition"), SyncTypes.BODY_KEYS.takeLast(2))
        assertEquals("nutrition-log", SyncTypes.forKey("nutrition").dataTypeId)
    }

    @Test
    fun everyToggleResolvesToExactlyOneDeclaredType() {
        for (key in SyncTypes.KEYS) {
            assertEquals(key, key, SyncTypes.forKey(key).key)
        }
        // A toggle that survived phase 2 in name only: no type names this key any more, so
        // asking for it is still the mistake the table refuses.
        assertThrows(IllegalStateException::class.java) { SyncTypes.forKey("zone_minutes") }
    }
}
