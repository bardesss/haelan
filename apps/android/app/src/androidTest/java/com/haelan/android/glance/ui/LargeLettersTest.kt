package com.haelan.android.glance.ui

import androidx.compose.runtime.Composable
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.glance.CalendarDay
import com.haelan.android.glance.CalendarMonth
import com.haelan.android.glance.CalendarSleep
import com.haelan.android.glance.CalendarSteps
import com.haelan.android.glance.CalendarUiState
import com.haelan.android.glance.DayLog
import com.haelan.android.glance.EditProblem
import com.haelan.android.glance.LogSheetActions
import com.haelan.android.glance.LogSheetState
import com.haelan.android.glance.PresetEdit
import com.haelan.android.glance.SheetProblem
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.lang.reflect.Proxy
import java.time.ZoneId

/**
 * The calendar, the log panel and what is worth noting at the phone's normal, larger and double
 * letter sizes, in both languages: no word is split over two lines without a hyphen, no text is cut off, and
 * no two texts lie over each other. Each is saved as a picture before anything is judged.
 */
@RunWith(AndroidJUnit4::class)
class LargeLettersTest : ReadTexts() {

    private val zone = ZoneId.of("Europe/Amsterdam")

    private val calendar = CalendarUiState(
        month = "2026-08", selected = "2026-08-19", today = "2026-08-20", firstDay = "2026-06-01",
        loaded = CalendarMonth(
            "2026-08", "2026-06-01",
            (1..20).map {
                CalendarDay(
                    "2026-08-%02d".format(it),
                    listOf(CalendarSleep.WITHIN, CalendarSleep.OUTSIDE, null)[it % 3],
                    listOf(CalendarSteps.REACHED, CalendarSteps.BELOW)[it % 2],
                )
            },
        ),
    )

    private val log = LogSheetState.open(
        "2026-08-12", "2026-08-20",
        DayLog(LogSheetState.SEED_KINDS, mood = 3, counts = mapOf("caffeine" to 2, "reading" to 1), note = null, today = "2026-08-20"),
    ).copy(moodProblem = SheetProblem.Unreachable)

    private val edit = log.copy(
        moodProblem = null,
        edit = PresetEdit(LogSheetState.SEED_KINDS.drop(5), draft = "", problem = EditProblem.Duplicate("reading")),
    )

    /** Every gesture of the log panel, going nowhere. */
    private val noActions = Proxy.newProxyInstance(
        LogSheetActions::class.java.classLoader, arrayOf(LogSheetActions::class.java),
    ) { proxy, method, args ->
        when (method.name) {
            "equals" -> proxy === args[0]
            "hashCode" -> 0
            else -> null
        }
    } as LogSheetActions

    @Composable
    private fun Calendar() = CalendarSheet(calendar, rememberCardText(zone), onShowMonth = {}, onPick = {}, onToday = {}, onDismiss = {})

    @Composable
    private fun Log(state: LogSheetState) = LogSheet(state, rememberCardText(zone), noActions)

    @Test
    fun everyTextIsWholeAndClearOfTheOthers() {
        val wrong = mutableListOf<String>()
        dark(true)

        fun read(name: String, language: String, fontScale: Float, content: @Composable () -> Unit) {
            show(language, fontScale, content)
            wrong += faultsOnScreen().map { "$name $fontScale $language: $it" }
            var page = 1
            do picture("large-letters-$name-$fontScale-$language-${page++}") while (scrollOn())
        }

        /** One page that cannot be read is one more fault, and the others are still looked at. */
        fun look(name: String, language: String, fontScale: Float, content: @Composable () -> Unit) {
            try {
                read(name, language, fontScale, content)
            } catch (e: Throwable) {
                wrong += "$name $fontScale $language cannot be read: ${e.stackTraceToString().lines().take(6).joinToString("\n")}"
            }
            instrumentation.runOnMainSync { activity?.finish() }
            instrumentation.waitForIdleSync()
        }

        for (fontScale in listOf(1f, 1.3f, 2f)) for (language in listOf("nl", "en")) {
            phoneSettings(language, fontScale)
            look("worth-noting", language, fontScale) { Notings(everyNoting) }
            look("calendar", language, fontScale) { Calendar() }
            look("log", language, fontScale) { Log(log) }
            look("log-edit", language, fontScale) { Log(edit) }
        }
        assertEquals("", wrong.joinToString("\n"))
    }
}
