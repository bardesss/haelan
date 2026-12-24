package com.haelan.android

import androidx.health.connect.client.records.BasalMetabolicRateRecord
import androidx.health.connect.client.records.ExerciseRoute
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Mass
import androidx.health.connect.client.units.Power
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import kotlin.reflect.KClass

/**
 * A read that stops halfway, run against a phone and an instance held in memory. Two sources write
 * the same type: one every day, and one that wrote a single record long ago. The instance's
 * cursor only knows the sources it has heard from, so on its own it cannot say what is missing.
 */
class UnfinishedReadTest {

    private val end: Instant = Instant.parse("2026-09-14T12:00:00Z")
    private val session = SyncEngine.Session("https://haelan.test", "p1", "cookie")
    private val offset = ZoneOffset.ofHours(2)

    private fun daysBack(days: Int): Instant = end.minus(days.toLong(), ChronoUnit.DAYS)

    /** A typed-in record is a source of its own, which is what makes it the second one here. */
    private fun metadata(id: String, typedIn: Boolean): Metadata =
        if (typedIn) Metadata.manualEntryWithId(id) else Metadata.unknownRecordingMethodWithId(id)

    private fun weight(id: String, at: Instant, typedIn: Boolean = false): Record =
        WeightRecord(at, offset, Mass.kilograms(80.0), metadata(id, typedIn))

    private fun recordOf(key: String, id: String, at: Instant, typedIn: Boolean): Record = when (key) {
        "weight" -> weight(id, at, typedIn)
        "nutrition" -> NutritionRecord(at, offset, at.plusSeconds(600), offset, metadata(id, typedIn))
        "basal" -> BasalMetabolicRateRecord(at, offset, Power.kilocaloriesPerDay(1700.0), metadata(id, typedIn))
        "resting" -> RestingHeartRateRecord(at, offset, 55L, metadata(id, typedIn))
        else -> throw IllegalArgumentException(key)
    }

    /** A record a day for [days] days, and one typed in at the start of it all. */
    private fun history(key: String = "weight", days: Int = 90): List<Record> =
        (days downTo 1).map { recordOf(key, "day-$it", daysBack(it), typedIn = false) } +
            recordOf(key, "old", daysBack(days - 1).plusSeconds(3600), typedIn = true)

    /** Health Connect with its change log, a few records per page. */
    private class Phone(records: List<Record>, private val pageSize: Int = 7) : SyncEngine.HealthRecords {
        private val held = records.associateBy { it.metadata.id }.toMutableMap()
        private val log = mutableListOf<ChangeFeed.Change>()
        val windowStarts = mutableListOf<Instant>()
        var drains = 0

        val ids: Set<String> get() = held.keys.toSet()

        fun write(record: Record) {
            held[record.metadata.id] = record
            log += ChangeFeed.Change(record.metadata.id, deleted = false)
        }

        fun delete(id: String) {
            held.remove(id)
            log += ChangeFeed.Change(id, deleted = true)
        }

        override suspend fun freshToken(type: KClass<out Record>): String = log.size.toString()

        override fun window(start: Instant, end: Instant): SyncEngine.BatchSource {
            windowStarts += start
            val pages = held.values
                .filter { SyncEngine.startOf(it) >= start && SyncEngine.startOf(it) < end }
                .sortedBy { SyncEngine.startOf(it) }
                .chunked(pageSize)
                .ifEmpty { listOf(emptyList()) }
            return object : SyncEngine.BatchSource {
                override fun <T : Record> batches(type: KClass<T>): suspend () -> SyncEngine.Batch<T>? =
                    pagesOf(pages.map { page -> SyncEngine.Batch(page.map { type.java.cast(it)!! }, emptyList()) })
            }
        }

        override fun changes(token: String): SyncEngine.ChangeFeedSource {
            drains++
            val changes = log.drop(token.toInt())
            return object : SyncEngine.ChangeFeedSource {
                override val nextToken: String = log.size.toString()
                override val expired: Boolean = false
                override fun <T : Record> batches(type: KClass<T>): suspend () -> SyncEngine.Batch<T>? {
                    val records = changes.filterNot { it.deleted }.mapNotNull { held[it.recordId] }.distinct()
                    return pagesOf(listOf(SyncEngine.Batch(records.map { type.java.cast(it)!! }, changes)))
                }
            }
        }

        private fun <T : Record> pagesOf(pages: List<SyncEngine.Batch<T>>): suspend () -> SyncEngine.Batch<T>? {
            val left = pages.iterator()
            return { if (left.hasNext()) left.next() else null }
        }
    }

    /** What the instance holds, and the one cursor it answers: the lowest of its sources' newest. */
    private class Instance {
        val held = mutableMapOf<String, String>()
        var newest = mutableMapOf<String, Long>()
        var requests = 0

        /** Refuse every request after this many more. */
        var accepts = Int.MAX_VALUE

        /** Refuse whatever carries this record. */
        var refusedId: String? = null
        var cancels = false

        val cursor: Long? get() = newest.values.minOrNull()

        fun post(path: String, payload: String): InstanceClient.Outcome<Unit> {
            val body = JSONObject(payload)
            if (path.endsWith("/deletions")) {
                val ids = body.getJSONArray("recordIds")
                for (i in 0 until ids.length()) held.remove(ids.getString(i))
                return InstanceClient.Outcome.Ok(Unit)
            }
            requests++
            val points = body.getJSONArray("dataPoints").let { all -> (0 until all.length()).map { all.getJSONObject(it) } }
            if (accepts == 0 || points.any { it.getString("name") == refusedId }) {
                if (cancels) throw CancellationException("the worker was stopped")
                // An answer that is not asked again, so no test waits out a retry.
                return InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(413, ""))
            }
            accepts--
            val source = body.getJSONObject("dataSource").toString()
            for (point in points) {
                held[point.getString("name")] = source
                newest[source] = maxOf(newest[source] ?: Long.MIN_VALUE, SyncEngine.instantMsOf(point)!!)
            }
            return InstanceClient.Outcome.Ok(Unit)
        }
    }

    private val prefs = MemoryPreferences()

    /** One run of one type, answering how many requests it made. */
    private fun run(
        phone: Phone,
        instance: Instance,
        key: String = "weight",
        fallbackStart: Instant = Instant.EPOCH,
        owner: String = RouteLedger.ownerOf(session),
    ): Int {
        val before = instance.requests
        runBlocking {
            SyncEngine.syncType(
                phone, session, "com.haelan.android", prefs, key, owner, instance.cursor, fallbackStart, end, null,
            ) { path, payload -> instance.post(path, payload) }
        }
        return instance.requests - before
    }

    @Test
    fun `nothing of a second source is lost when a first read stops halfway`() {
        for (key in listOf("weight", "nutrition", "basal", "resting")) {
            prefs.values.clear()
            val phone = Phone(history(key))
            val instance = Instance().apply { accepts = 60 }
            run(phone, instance, key)
            assertTrue("$key: the first run has to stop halfway", instance.held.size < phone.ids.size)

            instance.accepts = Int.MAX_VALUE
            run(phone, instance, key)

            assertEquals(key, phone.ids, instance.held.keys)
        }
    }

    @Test
    fun `nothing is lost when the worker is stopped halfway`() {
        val phone = Phone(history())
        val instance = Instance().apply { accepts = 60; cancels = true }
        try {
            run(phone, instance)
            fail("a stopped worker has to stop")
        } catch (expected: CancellationException) {
            // What a stopped worker looks like from here.
        }
        instance.accepts = Int.MAX_VALUE
        run(phone, instance)
        assertEquals(phone.ids, instance.held.keys)
    }

    @Test
    fun `the next run goes on where the last one stopped`() {
        for (key in listOf("weight", "nutrition", "basal", "resting")) {
            prefs.values.clear()
            val phone = Phone(history(key, days = 300))
            val instance = Instance().apply { accepts = 200 }
            run(phone, instance, key)
            instance.accepts = Int.MAX_VALUE

            val requests = run(phone, instance, key)

            assertEquals(key, phone.ids, instance.held.keys)
            assertTrue("$key: $requests requests for the last hundred days", requests in 100..106)
        }
    }

    @Test
    fun `a read that always fails at the same record sends a few days again and not the years before it`() {
        val phone = Phone(history(days = 300))
        val instance = Instance().apply { refusedId = "day-50" }
        run(phone, instance)
        repeat(20) {
            val requests = run(phone, instance)
            assertTrue("$requests requests before the refusal", requests <= 6)
        }

        instance.refusedId = null
        run(phone, instance)
        assertEquals(phone.ids, instance.held.keys)
    }

    @Test
    fun `what changed on the phone between two halves of a read arrives with the drain after it`() {
        val phone = Phone(history())
        val instance = Instance().apply { accepts = 60 }
        run(phone, instance)
        assertTrue("day-80" in instance.held)

        // Both behind the point the read goes on from, so only the change log can tell.
        phone.delete("day-80")
        phone.write(weight("late", daysBack(75).plusSeconds(60)))
        instance.accepts = Int.MAX_VALUE
        run(phone, instance)
        run(phone, instance)

        assertEquals(1, phone.drains)
        assertEquals(phone.ids, instance.held.keys)
    }

    @Test
    fun `a finished type does not read its history again`() {
        val phone = Phone(history())
        val instance = Instance()
        run(phone, instance)
        assertEquals(1, phone.windowStarts.size)

        run(phone, instance)
        assertEquals("the change feed answers the second run", 1, phone.windowStarts.size)
        assertEquals(1, phone.drains)
    }

    @Test
    fun `a type the instance held before this app remembered anything reads thirty days`() {
        val phone = Phone(history())
        val instance = Instance().apply { newest["earlier"] = daysBack(1).toEpochMilli() }
        run(phone, instance)
        assertEquals(listOf(daysBack(30)), phone.windowStarts)
    }

    @Test
    fun `an unfinished read starts over once the phone may show more of its past`() {
        val phone = Phone(history())
        val instance = Instance().apply { accepts = 10 }
        run(phone, instance, fallbackStart = daysBack(30))
        instance.accepts = Int.MAX_VALUE

        run(phone, instance)

        assertEquals(phone.ids, instance.held.keys)
    }

    @Test
    fun `a finished type does not read its past because the phone may now show more of it`() {
        val phone = Phone(history())
        val instance = Instance()
        run(phone, instance, fallbackStart = daysBack(30))
        run(phone, instance)
        assertEquals(1, phone.windowStarts.size)
    }

    @Test
    fun `an instance that lost everything gets the whole read again`() {
        val phone = Phone(history())
        run(phone, Instance().apply { accepts = 60 })

        val empty = Instance()
        run(phone, empty)

        assertEquals(phone.ids, empty.held.keys)
    }

    @Test
    fun `an instance put back to an earlier backup halfway gets the whole read again`() {
        val phone = Phone(history(days = 300))
        val instance = Instance().apply { accepts = 50 }
        run(phone, instance)
        val backup = instance.held.toMap() to instance.newest.toMap()
        // The second source has aged out of the cursor, as it does on an instance after two weeks.
        instance.newest.keys.removeAll { "MANUAL" in it }
        instance.accepts = 100
        run(phone, instance)
        instance.accepts = 50
        run(phone, instance)

        instance.held.keys.retainAll(backup.first.keys)
        instance.newest = backup.second.filterKeys { "MANUAL" !in it }.toMutableMap()
        instance.accepts = Int.MAX_VALUE
        run(phone, instance)

        assertEquals(phone.ids, instance.held.keys)
    }

    @Test
    fun `another account on the same phone starts its own read`() {
        val phone = Phone(history())
        run(phone, Instance().apply { accepts = 60 })

        val other = Instance()
        run(phone, other, owner = "https://haelan.test|p2")

        assertEquals(phone.ids, other.held.keys)
    }

    @Test
    fun `the routes sent by both halves of a read are known as delivered`() {
        val phone = Phone(
            (90 downTo 1).map {
                val at = daysBack(it)
                ExerciseSessionRecord(
                    startTime = at,
                    startZoneOffset = offset,
                    endTime = at.plusSeconds(1800),
                    endZoneOffset = offset,
                    metadata = metadata("day-$it", typedIn = false),
                    exerciseType = ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
                    exerciseRoute = ExerciseRoute(listOf(ExerciseRoute.Location(at.plusSeconds(60), 52.1, 4.3))),
                )
            },
        )
        val instance = Instance().apply { accepts = 60 }
        run(phone, instance, "exercise")
        val firstHalf = RouteLedger.load(prefs, RouteLedger.ownerOf(session)).sent
        assertEquals("only what landed is filed", instance.held.keys, firstHalf)

        instance.accepts = Int.MAX_VALUE
        run(phone, instance, "exercise")
        assertEquals(phone.ids, RouteLedger.load(prefs, RouteLedger.ownerOf(session)).sent)
    }

    @Test
    fun `a finished read leaves its change token and nothing else behind`() {
        val phone = Phone(history())
        val instance = Instance().apply { accepts = 60 }
        run(phone, instance)
        instance.accepts = Int.MAX_VALUE
        run(phone, instance)

        val owner = RouteLedger.ownerOf(session)
        assertNotNull(ChangeFeed.load(prefs, owner, "weight"))
        assertEquals(
            setOf(ChangeFeed.keyFor(owner, "weight"), ChangeFeed.cursorKeyFor(owner, "weight")),
            prefs.values.keys,
        )
    }
}
