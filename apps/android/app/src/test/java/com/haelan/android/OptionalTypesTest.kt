package com.haelan.android

import androidx.health.connect.client.permission.HealthPermission
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The types an updated app may have to leave out: their permission was never asked on a phone that
 * paired earlier, and an instance that was not updated refuses them. Neither is a failure, and
 * every other type goes on as if they were not there.
 */
class OptionalTypesTest {

    private val optionalKeys = listOf("lean_mass", "bone_mass", "body_water", "nutrition")
    private val everyPermission = SyncEngine.readPermissions()
    private val everyId = SyncTypes.ALL.map { it.dataTypeId }.toSet()

    private fun permissionOf(key: String): String =
        HealthPermission.getReadPermission(SyncEngine.recordTypeOf(key))

    /** The run as its reporter heard it, in order. */
    private class Heard : SyncEngine.Reporter {
        val lines = mutableListOf<String>()

        override fun typeStarted(key: String) { lines += "$key started" }
        override fun typeOk(key: String) { lines += "$key ok" }
        override fun typeEmpty(key: String) { lines += "$key empty" }
        override fun typeFailed(key: String, error: Throwable) { lines += "$key failed" }
        override fun typeSkipped(key: String, why: SyncEngine.Skip) { lines += "$key skipped $why" }
        override fun sessionExpired() { lines += "expired" }
    }

    /** Only [keys] switched on, so a case reads as the types it is about. */
    private fun prefsWith(vararg keys: String): MemoryPreferences =
        MemoryPreferences(SyncTypes.KEYS.associate<String, String, Any> { "sync_$it" to (it in keys) }.toMutableMap())

    /** A run whose every type posts once and saves its change token. */
    private fun run(
        prefs: MemoryPreferences,
        granted: Set<String>,
        known: Set<String>,
        posted: MutableList<String>,
    ): List<String> {
        val heard = Heard()
        runBlocking {
            SyncEngine.runTypes(prefs, granted, known, heard) { type ->
                posted += type.dataTypeId
                ChangeFeed.save(prefs, "owner", type.dataTypeId, "token", null)
                InstanceClient.Outcome.Ok(true)
            }
        }
        return heard.lines
    }

    @Test
    fun `only the types added after the first release are optional`() {
        assertEquals(optionalKeys, SyncTypes.ALL.filter { it.optional }.map { it.key })
    }

    @Test
    fun `a type that is not optional is never skipped, whatever is missing`() {
        for (type in SyncTypes.ALL.filterNot { it.optional }) {
            assertNull(type.key, SyncEngine.skipFor(type, emptySet(), emptySet()))
        }
    }

    @Test
    fun `an optional type is skipped without its permission`() {
        for (key in optionalKeys) {
            assertEquals(
                key,
                SyncEngine.Skip.NO_PERMISSION,
                SyncEngine.skipFor(SyncTypes.forKey(key), everyPermission - permissionOf(key), everyId),
            )
        }
    }

    @Test
    fun `an optional type is skipped when the instance does not list it`() {
        for (key in optionalKeys) {
            val type = SyncTypes.forKey(key)
            assertEquals(key, SyncEngine.Skip.OLD_INSTANCE, SyncEngine.skipFor(type, everyPermission, everyId - type.dataTypeId))
        }
    }

    @Test
    fun `the missing permission is named first when both are missing`() {
        for (key in optionalKeys) {
            assertEquals(key, SyncEngine.Skip.NO_PERMISSION, SyncEngine.skipFor(SyncTypes.forKey(key), emptySet(), emptySet()))
        }
    }

    @Test
    fun `an optional type goes with its own permission and an instance that lists it`() {
        for (key in optionalKeys) {
            val type = SyncTypes.forKey(key)
            assertNull(key, SyncEngine.skipFor(type, setOf(permissionOf(key)), setOf(type.dataTypeId)))
        }
    }

    @Test
    fun `a skipped type posts nothing, saves no token, and the next type still runs`() {
        val prefs = prefsWith("body_fat", "lean_mass", "bone_mass", "body_temp")
        val posted = mutableListOf<String>()

        val heard = run(prefs, everyPermission - permissionOf("lean_mass"), everyId - "bone-mass", posted)

        assertEquals(
            listOf(
                "body_fat started", "body_fat ok",
                "lean_mass skipped NO_PERMISSION",
                "bone_mass skipped OLD_INSTANCE",
                "body_temp started", "body_temp ok",
            ),
            heard,
        )
        assertEquals(listOf("body-fat", "core-body-temperature"), posted)
        assertNull(ChangeFeed.load(prefs, "owner", "lean-body-mass"))
        assertNull(ChangeFeed.load(prefs, "owner", "bone-mass"))
        assertNotNull(ChangeFeed.load(prefs, "owner", "core-body-temperature"))
    }

    @Test
    fun `food is skipped without its permission or on an instance that does not list it, and the next type still runs`() {
        val everythingElse = listOf("hydration started", "hydration ok", "heart_rate started", "heart_rate ok")
        for ((skip, granted, known) in listOf(
            Triple(SyncEngine.Skip.NO_PERMISSION, everyPermission - "android.permission.health.READ_NUTRITION", everyId),
            Triple(SyncEngine.Skip.OLD_INSTANCE, everyPermission, everyId - "nutrition-log"),
        )) {
            val prefs = prefsWith("hydration", "nutrition", "heart_rate")
            val posted = mutableListOf<String>()
            val heard = run(prefs, granted, known, posted)
            assertEquals(everythingElse.toMutableList().apply { add(2, "nutrition skipped $skip") }, heard)
            assertEquals(skip.name, listOf("hydration-log", "heart-rate"), posted)
            assertNull(skip.name, ChangeFeed.load(prefs, "owner", "nutrition-log"))
        }
    }

    @Test
    fun `a type skipped once runs as soon as nothing is missing`() {
        val prefs = prefsWith("body_water")
        val posted = mutableListOf<String>()

        assertEquals(listOf("body_water skipped NO_PERMISSION"), run(prefs, emptySet(), everyId, posted))
        assertEquals(listOf("body_water started", "body_water ok"), run(prefs, everyPermission, everyId, posted))
        assertEquals(listOf("body-water-mass"), posted)
    }

    @Test
    fun `an optional type that is switched off is not reported at all`() {
        assertEquals(emptyList<String>(), run(prefsWith(), emptySet(), emptySet(), mutableListOf()))
    }

    @Test
    fun `an older type without its permission is still tried, and fails on its own`() {
        val heard = Heard()
        runBlocking {
            SyncEngine.runTypes(prefsWith("weight", "height"), emptySet(), emptySet(), heard) { type ->
                if (type.key == "weight") throw SecurityException("no permission")
                InstanceClient.Outcome.Ok(false)
            }
        }
        assertEquals(listOf("weight started", "weight failed", "height started", "height empty"), heard.lines)
    }

    @Test
    fun `a 401 still ends the whole run`() {
        val heard = Heard()
        runBlocking {
            SyncEngine.runTypes(prefsWith("weight", "height"), everyPermission, everyId, heard) {
                InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(401, ""))
            }
        }
        assertEquals(listOf("weight started", "expired"), heard.lines)
    }

    @Test
    fun `each reason has its own sentence`() {
        assertEquals(R.string.skip_no_permission, sentenceFor(SyncEngine.Skip.NO_PERMISSION))
        assertEquals(R.string.skip_old_instance, sentenceFor(SyncEngine.Skip.OLD_INSTANCE))
    }
}
