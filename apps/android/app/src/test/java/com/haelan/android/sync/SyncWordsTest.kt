package com.haelan.android.sync

import androidx.health.connect.client.permission.HealthPermission
import com.haelan.android.SyncEngine
import com.haelan.android.SyncRunState
import com.haelan.android.SyncTypes
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

class SyncWordsTest {

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val now = Instant.parse("2026-09-06T08:58:00Z").toEpochMilli()
    private val sentAt = Instant.parse("2026-09-06T08:42:00Z").toEpochMilli()
    private val background = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND

    private val english = SyncWords(ENGLISH, Locale.ENGLISH) { "The instance did not answer in time." }
    private val dutch = SyncWords(DUTCH, DUTCH_LOCALE) { "De instantie gaf niet op tijd antwoord." }

    private fun ui(
        off: Set<String> = emptySet(),
        run: SyncRunState.Status = SyncRunState.Status(),
        lastRunMs: Long = sentAt,
        missing: Set<String> = emptySet(),
        inBackground: Boolean = true,
        noAnswer: NoAnswer? = null,
    ) = SyncUi(
        run, lastRunMs,
        rows = SyncGroupName.entries.flatMap { group ->
            group.keys.map { SyncRow(it, group, it !in off, lastRunMs, run.reasons[it], empty = false) }
        },
        missingPermissions = missing, routesWaiting = 0, inBackground, noAnswer,
    )

    private fun ran(vararg failed: String, stopped: Throwable? = null): SyncRunState.Status {
        val state = SyncRunState()
        state.begin(SyncTypes.KEYS.toSet())
        failed.forEach { state.mark(it, SyncRunState.Mark.FAILED, "refused") }
        stopped?.let(state::failed)
        state.finish()
        return state.status()
    }

    private val steps = SyncEngine.readPermissionOf("steps")
    private val weight = SyncEngine.readPermissionOf("weight")

    @Test
    fun `one problem at a time, the most serious first`() {
        val stopped = IllegalStateException("no")
        val everything = ui(run = ran("sleep", "hrv", stopped = stopped), missing = setOf(steps, weight, background), inBackground = false, noAnswer = NoAnswer.MISSING)
        assertEquals(SyncProblem.NoHealthConnect, everything.problem())
        assertEquals(SyncProblem.NotResponding, everything.copy(noAnswer = NoAnswer.SILENT).problem())
        val found = everything.copy(noAnswer = null)
        assertEquals(SyncProblem.NotAllowed(2), found.problem())
        val allowed = found.copy(missingPermissions = setOf(background))
        assertEquals(SyncProblem.Stopped(stopped), allowed.problem())
        val through = allowed.copy(run = ran("sleep", "hrv"))
        assertEquals(SyncProblem.NotSent(listOf("sleep", "hrv")), through.problem())
        val sent = through.copy(run = ran())
        assertEquals(SyncProblem.NotInBackground, sent.problem())
        assertEquals(SyncProblem.Paused, sent.copy(missingPermissions = emptySet()).problem())
        assertNull(sent.copy(missingPermissions = emptySet(), inBackground = true).problem())
    }

    @Test
    fun `a Health Connect that is not there is to be installed, one that throws is to be waited for`() {
        val missing = checkNotNull(ui(noAnswer = NoAnswer.MISSING).problem())
        assertEquals("Health Connect is missing or too old", english.problem(missing))
        assertEquals("Health Connect ontbreekt of is te oud", dutch.problem(missing))
        assertEquals("Install", english.solution(missing, askedInVain = false))
        assertEquals("Off", english.background(ui(noAnswer = NoAnswer.MISSING)))

        val silent = checkNotNull(ui(noAnswer = NoAnswer.SILENT).problem())
        assertEquals("Health Connect is not responding. Try again in a moment.", english.problem(silent))
        assertEquals("Health Connect reageert niet. Probeer het zo opnieuw.", dutch.problem(silent))
        for (askedInVain in listOf(false, true)) assertNull(english.solution(silent, askedInVain))
        assertEquals("On", english.background(ui(noAnswer = NoAnswer.SILENT)))
    }

    @Test
    fun `a kind that is off has no problem`() {
        val off = ui(off = setOf("steps", "sleep"), run = ran("sleep"), missing = setOf(steps))
        assertNull(off.problem())
        assertEquals(SyncStanding.UP_TO_DATE, off.standing(now))
        assertNull(english.why(off, off.rows.first { it.key == "sleep" }, now, zone))
    }

    @Test
    fun `stale after the time SyncStatus uses is not called up to date`() {
        val day = 24 * 60 * 60 * 1000L
        assertEquals("Up to date", english.standing(ui(lastRunMs = now - day + 1).standing(now)))
        assertEquals("Not up to date", english.standing(ui(lastRunMs = now - day).standing(now)))
        assertEquals("Nothing sent yet", english.standing(ui(lastRunMs = 0).standing(now)))
        assertEquals("Nothing is switched on", english.standing(ui(off = SyncTypes.KEYS.toSet()).standing(now)))
    }

    @Test
    fun `21 of 23 counts switched-on kinds`() {
        val two = ui(off = setOf("steps", "weight"))
        assertEquals("21 of 23", english.switchedOn(two.rows))
        assertEquals("21 van 23", dutch.switchedOn(two.rows))
        assertEquals("6 of 7", english.switchedOn(two.rows.filter { it.group == SyncGroupName.ACTIVITY }))
    }

    @Test
    fun `a failed run stands still and says which kind`() {
        val one = ui(run = ran("sleep"))
        assertEquals(SyncStanding.INCOMPLETE, one.standing(now))
        assertEquals("Not sent: Sleep", english.problem(checkNotNull(one.problem())))
        val three = ui(run = ran("sleep", "weight", "hrv"))
        assertEquals("Not sent: Sleep and 2 more", english.problem(checkNotNull(three.problem())))
        assertEquals("Niet verstuurd: Slaap en nog 2", dutch.problem(checkNotNull(three.problem())))
        assertEquals("Try again", english.solution(checkNotNull(one.problem()), askedInVain = false))
    }

    @Test
    fun `a run that stopped says why until the next one`() {
        val stopped = ui(run = ran(stopped = IllegalStateException("no")))
        assertEquals(SyncStanding.INCOMPLETE, stopped.standing(now))
        assertEquals("The instance did not answer in time.", english.problem(checkNotNull(stopped.problem())))
        val again = SyncRunState().apply { begin(setOf("steps")); failed(IllegalStateException("no")); finish(); begin(setOf("steps")) }
        assertNull(ui(run = again.status()).problem())
    }

    @Test
    fun `a run says how far it is`() {
        val state = SyncRunState().apply {
            begin(setOf("steps", "sleep", "weight", "hrv"))
            mark("steps", SyncRunState.Mark.SENT)
            mark("sleep", SyncRunState.Mark.RUNNING)
        }
        val going = ui(run = state.status())
        assertEquals("Sending your data", english.standing(going.standing(now)))
        assertEquals("1 of 4", english.detail(going, now, zone))
        assertEquals(0.25f, going.run.progress(), 0f)
    }

    @Test
    fun `the last run has a time, and a date when it was not today`() {
        assertEquals("Sent today at 10:42", english.detail(ui(), now, zone))
        assertEquals("Vandaag om 10:42 verstuurd", dutch.detail(ui(), now, zone))
        val yesterday = ui(lastRunMs = sentAt - 24 * 60 * 60 * 1000L)
        assertEquals("Sent Sat, Sep 5 at 10:42", english.detail(yesterday, now, zone))
        assertEquals("Verstuurd op za 5 sep om 10:42", dutch.detail(yesterday, now, zone))
        assertNull(english.detail(ui(lastRunMs = 0), now, zone))
    }

    @Test
    fun `a permission asked for in vain is given in Health Connect itself`() {
        val refused = checkNotNull(ui(missing = setOf(steps, weight)).problem())
        assertEquals("2 types not allowed yet", english.problem(refused))
        assertEquals("1 type nog niet toegestaan", dutch.problem(SyncProblem.NotAllowed(1)))
        assertEquals("Allow", english.solution(refused, askedInVain = false))
        assertEquals("Open Health Connect", english.solution(refused, askedInVain = true))
    }

    @Test
    fun `the background is on only when both the phone and Health Connect let it`() {
        assertEquals("On", english.background(ui()))
        assertEquals("Not always", english.background(ui(inBackground = false)))
        assertEquals("Off", english.background(ui(missing = setOf(background))))
    }

    @Test
    fun `the first group with a problem is open, else Activity`() {
        assertEquals(SyncGroupName.ACTIVITY, ui().firstGroup())
        assertEquals(SyncGroupName.BODY, ui(missing = setOf(weight)).firstGroup())
        assertEquals(SyncGroupName.HEART, ui(run = ran("hrv")).firstGroup())
        assertEquals(SyncGroupName.ACTIVITY, ui(off = setOf("weight"), missing = setOf(weight)).firstGroup())
    }

    @Test
    fun `a kind that is not allowed says so`() {
        val refused = ui(missing = setOf(weight), run = ran("sleep"))
        fun why(key: String) = english.why(refused, refused.rows.first { it.key == key }, now, zone)
        assertEquals("Not allowed in Health Connect yet", why("weight"))
        assertEquals("refused", why("sleep"))
        assertNull(why("steps"))
    }

    @Test
    fun `a kind left behind while others went says since when`() {
        val old = sentAt - 3 * 24 * 60 * 60 * 1000L
        fun why(lastMs: Long, empty: Boolean = false, all: Long = sentAt): String? {
            val ui = ui(lastRunMs = all).let { it.copy(rows = it.rows.map { row -> if (row.key == "steps") row.copy(lastMs = lastMs, empty = empty) else row }) }
            return english.why(ui, ui.rows.first { it.key == "steps" }, now, zone)
        }
        assertEquals("Sent Thu, Sep 3 at 10:42", why(old))
        assertEquals("Checked Thu, Sep 3 at 10:42", why(old, empty = true))
        assertEquals("Never synced", why(0))
        assertNull("it keeps up", why(sentAt))
        assertNull("nothing went, which Phone sync says", why(old, all = old))
    }

    @Test
    fun `a run with nothing new to send does not say it sent`() {
        val nothing = ui().let { it.copy(rows = it.rows.map { row -> row.copy(empty = true) }) }
        assertEquals("Up to date", english.standing(nothing.standing(now)))
        assertEquals("Checked today at 10:42", english.detail(nothing, now, zone))
        assertEquals("Vandaag om 10:42 gecontroleerd", dutch.detail(nothing, now, zone))
    }

    @Test
    fun `every text is there in both languages`() {
        for (key in SYNC_STRING_IDS.keys) for (language in listOf(ENGLISH, DUTCH)) assertTrue(key, language.has(key))
        for (key in SyncTypes.KEYS) assertNotEquals("", english.kind(key))
        assertEquals("every kind has a name of its own", SyncTypes.KEYS.size, SyncTypes.KEYS.map(english::kind).toSet().size)
        for (group in SyncGroupName.entries) assertNotEquals("", dutch.group(group))
    }
}
