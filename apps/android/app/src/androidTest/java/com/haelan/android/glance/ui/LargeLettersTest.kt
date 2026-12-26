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
import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceNav
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.GlanceUiState
import com.haelan.android.glance.LogSheetActions
import com.haelan.android.glance.LogSheetState
import com.haelan.android.glance.PresetEdit
import com.haelan.android.glance.SheetProblem
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.lang.reflect.Proxy
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * The whole overview, the calendar and the log panel at the phone's normal, larger and double letter
 * sizes, in both languages: no word is split over two lines without a hyphen, no text is cut off, and
 * no two texts lie over each other. Every page is saved as a picture before anything is judged.
 *
 * What a chart writes on its own canvas (a gauge's number, the ring's, a strip's usual) is not a
 * text the screen knows of, so that is for the pictures.
 */
@RunWith(AndroidJUnit4::class)
class LargeLettersTest : ReadTexts() {

    private val zone = ZoneId.of("Europe/Amsterdam")
    private val now = ZonedDateTime.of(2026, 8, 20, 11, 45, 0, 0, zone).toInstant().toEpochMilli()

    /** Today with everything on it: the strip's four kinds, a night outside its usual, a reading from another day, workouts with long names. */
    private val today: Glance = previewGlance.let { glance ->
        val run = glance.day.workouts.single()
        glance.copy(
            worthNoting = previewNotingAll,
            sleep = glance.sleep?.let {
                it.copy(asleep = it.asleep.copy(value = 500.0, standing = GlanceStanding.ABOVE, judged = GlanceJudgement.BETTER))
            },
            recovery = glance.recovery.copy(
                restingHeartRate = glance.recovery.restingHeartRate.copy(value = 104.0, standing = GlanceStanding.ABOVE),
                hrv = glance.recovery.hrv.copy(asOfDate = "2026-08-19"),
                respiratoryRate = glance.recovery.index.copy(metric = "respiratory_rate", value = 17.4, standing = GlanceStanding.ABOVE),
            ),
            day = glance.day.copy(
                steps = glance.day.steps.copy(value = 12345.0),
                workouts = listOf(
                    run,
                    run.copy(id = "body", summary = run.summary.copy(exerciseType = "BODY_WEIGHT", distanceMeters = null, paceSecondsPerKm = null)),
                    run.copy(id = "strength", summary = run.summary.copy(exerciseType = "FUNCTIONAL_STRENGTH_TRAINING"), excluded = true),
                ),
            ),
            log = DayLog(LogSheetState.SEED_KINDS, mood = 4, counts = mapOf("caffeine" to 2), note = null, today = "2026-08-20"),
        )
    }

    /** A finished day above its usual, without a night: recovery has the page's width and its strip, no score, and no resting heart rate. */
    private val past: Glance = previewGlance.copy(
        sleep = null,
        finished = true,
        day = previewGlance.day.copy(
            steps = previewGlance.day.steps.copy(value = 12345.0, partial = false, standing = GlanceStanding.ABOVE, judged = GlanceJudgement.BETTER),
        ),
        recovery = previewGlance.recovery.copy(
            index = previewGlance.recovery.index.copy(value = null, strip = previewGlance.day.steps.strip.map { it.copy(value = it.value?.div(200)) }),
            band = null,
            restingHeartRate = previewGlance.recovery.restingHeartRate.copy(value = null),
        ),
        nav = GlanceNav(previous = "2026-08-19", next = "2026-08-21"),
    )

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
    private fun Page(glance: Glance, calendar: CalendarUiState? = null, log: LogSheetState? = null) = GlanceScreen(
        GlanceUiState(
            shownDay = if (glance.finished) glance.today else null,
            glance = glance, fetchedAtMs = now, reachable = true, loading = false, problem = null,
            today = "2026-08-20", confirmed = true,
        ),
        rememberCardText(zone),
        nowMs = now,
        onOpenSync = {},
        onOpenDay = {},
        onOpenPage = { _, _ -> },
        calendar = calendar,
        logSheet = log,
        logActions = noActions,
    )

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
            look("today", language, fontScale) { Page(today) }
            look("finished-day", language, fontScale) { Page(past) }
            look("calendar", language, fontScale) { Page(today, calendar = calendar) }
            look("log", language, fontScale) { Page(today, log = log) }
            look("log-edit", language, fontScale) { Page(today, log = edit) }
        }
        assertEquals("", wrong.joinToString("\n"))
    }
}
