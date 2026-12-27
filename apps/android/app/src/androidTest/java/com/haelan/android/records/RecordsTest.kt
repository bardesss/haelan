package com.haelan.android.records

import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.InstanceClient
import com.haelan.android.KeystoreWrap
import com.haelan.android.app.AppFrame
import com.haelan.android.app.AppNav
import com.haelan.android.app.AppRoute
import com.haelan.android.app.AppTab
import com.haelan.android.app.PageContext
import com.haelan.android.app.Span
import com.haelan.android.app.pageFor
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceClient
import com.haelan.android.glance.ui.ReadTexts
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageClient
import com.haelan.android.pages.PageLoader
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageStore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.time.ZoneId
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList

/** Records on a real Android, with the answers the server really gives (apps/server/test/android-records-fixture.test.ts). */
@RunWith(AndroidJUnit4::class)
class RecordsTest : ReadTexts() {

    private val folder = File(instrumentation.targetContext.cacheDir, "records-test-pages")
    private val owner = Owner("http://127.0.0.1:9", "p1")
    private val store = PageStore(folder, KeystoreWrap, System::currentTimeMillis)
    private var loader: PageLoader? = null
    private var day by mutableStateOf(TODAY)

    private val waiting = PageState<Glance>(null, null, reachable = true, loading = false, problem = null)

    private val asked = CopyOnWriteArrayList<String>()
    private val opened = CopyOnWriteArrayList<AppRoute>()

    @After
    fun clean() {
        loader?.close()
        folder.deleteRecursively()
    }

    private fun fixture(name: String) = instrumentation.context.assets.open("records/$name").bufferedReader().use { it.readText() }

    private val full by lazy { fixture("records.json") }

    private fun ok(body: String) = InstanceClient.Outcome.Ok(InstanceClient.Reply(200, body, emptyMap()))

    /** The page in the app's own frame, as [answer] fills it. */
    private fun records(language: String = "en", fontScale: Float = 1f, dashboard: PageState<Glance> = waiting, answer: () -> InstanceClient.Outcome<InstanceClient.Reply> = { ok(full) }) {
        loader?.close()
        asked.clear()
        opened.clear()
        day = TODAY
        val client = PageClient(owner, "cookie-1", GlanceClient.Transport { _, path, _, _ ->
            asked += path.removePrefix("/api/v1/p/p1/")
            answer()
        })
        val reads = PageLoader(client, store, owner, System::currentTimeMillis)
        loader = reads
        show(language, fontScale) {
            val context = PageContext(
                loader = reads, nav = { opened += it }, back = {}, today = day, zone = ZoneId.of("Europe/Amsterdam"),
                locale = Locale.forLanguageTag(language), logAllowed = true, log = {}, website = { Text("The website's page") }, signedOut = {}, glance = dashboard,
            )
            AppFrame(AppNav.start().press(AppTab.MORE), emptyMap(), null, {}) { checkNotNull(pageFor(AppRoute.Records)).content(AppRoute.Records, context) }
        }
    }

    private fun gone() {
        instrumentation.runOnMainSync { activity?.finish() }
        instrumentation.waitForIdleSync()
    }

    private fun AccessibilityNodeInfo.says(text: String) = this.text?.toString() == text || contentDescription?.toString() == text

    private fun press(text: String) {
        val button = await(text) { nodes().firstOrNull { node -> (node.isClickable || node.isSelected) && node.within().any { it.says(text) } } }
        assertTrue(button.performAction(AccessibilityAction.ACTION_CLICK.id))
    }

    /** What pressing [text] opens. */
    private fun opens(text: String): AppRoute {
        opened.clear()
        press(text)
        return await("the page of $text") { opened.firstOrNull() }
    }

    @Test
    fun itOpensOnTheNewestRecordAndItsSport() {
        records()
        await("the newest") { find("Newest record · 12 days ago") }
        assertNotNull(find("Most climb, running"))
        assertNotNull(nodes().firstOrNull { it.contentDescription?.startsWith("History of Most climb, running: 61\u00A0m") == true })
        assertNotNull("a run's records", find("Aug 25, 2026"))
        assertEquals("one is new", 1, nodes().count { it.text?.toString() == "New" })
        assertNull("and not the days'", find("Floors"))
        assertEquals(listOf("all-time"), asked.toList())
    }

    @Test
    fun aRecordOpensItsDayOrItsActivity() {
        records()
        assertEquals(AppRoute.Workout("run-5"), opens("Most climb, running"))
        assertEquals(AppRoute.Workout("run-4"), opens("Longest"))
        while (scrollOn()) Unit
        assertEquals(AppRoute.Workout("run-6"), opens("Fastest 5 km: 25:38, Aug 31, 2026"))
        assertEquals("the sport's own card", AppRoute.Web("/records#run", "Records"), opens("All records"))
        gone()

        records()
        press("Days")
        assertEquals(AppRoute.Day(AppTab.ACTIVITY, Span.DAY, "2026-05-11"), opens("Steps"))
        while (scrollOn()) Unit
        assertEquals(AppRoute.Web("/records", "Records"), opens("All records"))
    }

    @Test
    fun aSportHasItsOwnRecords() {
        records()
        press("Cycling")
        await("the ride") { find("42.3\u00A0km") }
        assertNull("no new record", find("New"))
        while (scrollOn()) Unit
        assertNotNull(find("1:38:02"))
        picture("records-cycling")
    }

    @Test
    fun theLastSportIsASwipeAway() {
        records()
        val screen = instrumentation.targetContext.resources.displayMetrics.widthPixels
        val days = await("the days, whole beside the chosen sport") { find("Days")?.takeIf { it.isVisibleToUser } }.bounds()
        assertTrue("$days", dp(days.left) >= EDGE)
        swipe(screen * 9 / 10 to days.centerY(), screen / 10 to days.centerY(), 400)
        // Whole on screen, with the margin of the page after it.
        await("the last sport") { find("Strength")?.takeIf { it.isVisibleToUser && dp(screen - it.bounds().right) >= EDGE } }
        press("Strength")
        await("the lifting") { find("0h\u00A048m") }
        assertNull("nothing is fast about it", find("Fastest"))
        picture("records-strength")
    }

    @Test
    fun theChosenSportIsWholeOnScreenFromTheStart() {
        val newest = JSONObject().put("of", "session").put("category", "strength").put("kind", "longest")
        val body = JSONObject(full).put("newest", newest).toString()
        records { ok(body) }
        val screen = instrumentation.targetContext.resources.displayMetrics.widthPixels
        await("the last sport, unswiped") { find("Strength")?.takeIf { it.isVisibleToUser && dp(screen - it.bounds().right) >= EDGE } }
    }

    @Test
    fun theDaysHaveTheirRecords() {
        records()
        press("Days")
        await("the steps") { find("28,412") }
        for (text in listOf("Distance", "20.5\u00A0km", "Floors", "Active energy", "440\u00A0kcal")) assertNotNull(text, find(text))
        picture("records-days")
    }

    @Test
    fun aNewDayAsksAgainAndLeavesThePageAsItWas() {
        records()
        press("Cycling")
        await("the ride") { find("42.3\u00A0km") }
        assertTrue("there is something to scroll", scrollOn())
        while (scrollOn()) Unit
        val before = await("the last row") { find("All records") }.bounds()
        instrumentation.runOnMainSync { day = "2026-09-07" }
        await("the second question") { asked.takeIf { it.size == 2 } }
        instrumentation.uiAutomation.waitForIdle(500, 10_000)
        assertEquals("still at the end", before, await("the last row") { find("All records") }.bounds())
        assertNotNull("still the rides", find("1:38:02"))
    }

    @Test
    fun twoDaysHaveRecordsButNoNewest() {
        records { ok(fixture("two-days.json")) }
        await("the steps") { find("6,400") }
        assertNull(nodes().firstOrNull { it.text?.startsWith("Newest record") == true })
        press("Walking")
        await("the walk") { find("800\u00A0m") }
        picture("records-two-days")
    }

    @Test
    fun oneSportHasNoOthersToChooseFrom() {
        val body = JSONObject(fixture("two-days.json")).put("records", JSONArray())
        records { ok(body.toString()) }
        await("its name") { find("Walking") }
        for (other in listOf("Days", "Running", "Cycling")) assertNull(other, find(other))
        picture("records-one-sport")
    }

    @Test
    fun noRecordsYetSaysSo() {
        records { ok(fixture("nothing.json")) }
        await("that there is none") { find("Nothing on record yet.") }
        assertNull(find("All records"))
        picture("records-nothing")
    }

    @Test
    fun withoutAConnectionTheStoredRecordsAreShown() {
        store.save(owner, RECORDS, PageStore.Kept(full, null, System.currentTimeMillis()))
        records { InstanceClient.Outcome.Failed(IOException("no route")) }
        await("the newest") { find("Newest record · 12 days ago") }
        await("when it is from") { nodes().firstOrNull { it.text?.startsWith("Shown from ") == true } }
        picture("records-offline")
    }

    @Test
    fun aStoredDayThatIsOverCountsNoDaysFromIt() {
        store.save(owner, RECORDS, PageStore.Kept(full, null, System.currentTimeMillis()))
        val stored = waiting.copy(fetchedAtMs = System.currentTimeMillis() - 24 * 60 * 60 * 1000L, reachable = false)
        records(dashboard = stored) { InstanceClient.Outcome.Failed(IOException("no route")) }
        await("the newest, by its date") { find("Newest record · Aug 25, 2026") }
        gone()

        // Nor is a record of that day today's: by its date it stays that day's once the new one is known.
        val body = JSONObject(full).apply { getJSONArray("records").getJSONObject(0).put("localDate", TODAY) }.toString()
        records(dashboard = stored) { ok(body) }
        press("Days")
        assertEquals(AppRoute.Day(AppTab.ACTIVITY, Span.DAY, TODAY), opens("Steps"))
        gone()
        records { ok(body) }
        press("Days")
        assertEquals(AppRoute.Day(AppTab.ACTIVITY, Span.DAY, null), opens("Steps"))
    }

    @Test
    fun noRecordsOfADayThatIsOverSaysNothingAboutToday() {
        store.save(owner, RECORDS, PageStore.Kept(fixture("nothing.json"), null, System.currentTimeMillis()))
        val stored = waiting.copy(fetchedAtMs = System.currentTimeMillis() - 24 * 60 * 60 * 1000L, reachable = false)
        records(dashboard = stored) { InstanceClient.Outcome.Failed(IOException("no route")) }
        await("why there is nothing") { find("This page needs a connection the first time you open it.") }
        assertNull(find("Nothing on record yet."))
    }

    @Test
    fun anOldServerOpensTheWebsitesPageInstead() {
        records { InstanceClient.Outcome.Failed(InstanceClient.InstanceHttpException(404, """{"error":{"code":"not_found","message":"none"}}""")) }
        await("the website's page") { find("The website's page") }
        assertNull("without a second title", nodes().firstOrNull { it.isHeading && it.text?.toString() == "Records" })
    }

    @Test
    fun recordsAreReadableAtEverySizeInBothLanguages() {
        val wrong = mutableListOf<String>()
        for (dark in listOf(false, true)) {
            dark(dark)
            for (fontScale in listOf(1f, 2f)) for (language in listOf("en", "nl")) {
                records(language, fontScale)
                await("the page") { find(if (language == "en") "Most climb, running" else "Meeste klim, hardlopen") }
                val name = "records-${if (dark) "dark" else "light"}-$fontScale-$language"
                wrong += faultsOnScreen().map { "$name: $it" }
                if (fontScale == 1f && wholeHeight() > LONGEST) wrong += "$name: ${wholeHeight()} dp is longer than a page should be"
                var piece = 1
                do picture("$name-${piece++}") while (scrollOn())
                gone()
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private companion object {
        const val TODAY = "2026-09-06"

        /** From the edge of the screen to the name in a chip, in dp: the margin of the page and that of the chip. */
        const val EDGE = 31

        /** 1.3 screens of 892 dp, in dp. */
        const val LONGEST = 1.3f * 892
    }
}
