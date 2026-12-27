package com.haelan.android.logbook

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalResources
import com.haelan.android.R
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.LogWords
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.GLANCE_STRING_IDS
import com.haelan.android.glance.ui.glanceLocale
import java.util.Locale

/** Every key [LogbookWords] asks for beside the log sheet's own, and its resource. */
internal val LOGBOOK_STRING_IDS: Map<String, Int> = mapOf(
    "logbook_mood_past" to R.string.logbook_mood_past,
    "logbook_weeks_empty" to R.string.logbook_weeks_empty,
    "logbook_weeks_quiet" to R.string.logbook_weeks_quiet,
    "logbook_weeks_times_one" to R.string.logbook_weeks_times_one,
    "logbook_weeks_times_other" to R.string.logbook_weeks_times_other,
    "logbook_weeks_since" to R.string.logbook_weeks_since,
    "logbook_mood" to R.string.logbook_mood,
    "logbook_mood_days_one" to R.string.logbook_mood_days_one,
    "logbook_mood_days_other" to R.string.logbook_mood_days_other,
    "logbook_notes_days_one" to R.string.logbook_notes_days_one,
    "logbook_notes_days_other" to R.string.logbook_notes_days_other,
    "logbook_offline" to R.string.logbook_offline,
)

/** What the Logbook says beside the words of the log sheet, [log]. */
class LogbookWords(private val strings: Strings, private val locale: Locale) {

    val log = LogWords(strings, locale)

    private fun t(key: String, vararg args: Pair<String, String>) = strings.get(key, args.toMap())

    private fun counted(key: String, count: Int) = t(if (count == 1) "${key}_one" else "${key}_other", "count" to "$count")

    fun moodQuestion(isToday: Boolean): String = t(if (isToday) "log_panel_mood_label" else "logbook_mood_past")

    /** "Caffeine", or "Caffeine · 2". */
    fun chip(kind: String, count: Int): String = if (count == 0) log.kind(kind) else "${log.kind(kind)} · $count"

    val addNote: String get() = "+ ${t("log_panel_note_label")}"

    /** Why nothing can be logged now. */
    val offline: String get() = t("logbook_offline")

    /** Why there is no picture of the last four weeks. */
    fun nothing(overview: LogbookOverview): String = when {
        overview.loggedDays == 0 -> t("logbook_weeks_empty")
        overview.loggedNow == 0 -> t("logbook_weeks_quiet")
        // Logged, without a mood or a kind to draw.
        else -> counted("logbook_notes_days", overview.loggedNow)
    }

    fun name(row: LogbookRow): String = row.kind?.let { log.kind(it.kind) } ?: t("logbook_mood")

    /** What a row's dots come to, for somebody who does not see them. */
    fun spoken(row: LogbookRow): String {
        val kind = row.kind ?: return "${name(row)}, ${counted("logbook_mood_days", row.dots.size)}"
        val times = kind.since?.let { t("logbook_weeks_since", "date" to GlanceFormat.headerDate(it, locale, short = true)) }
        return "${name(row)}, ${times ?: counted("logbook_weeks_times", kind.times)}"
    }
}

@Composable
internal fun rememberLogbookWords(): LogbookWords {
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    return remember(resources, LocalConfiguration.current) {
        val ids = GLANCE_STRING_IDS + LOGBOOK_STRING_IDS
        val strings = object : Strings {
            override fun has(key: String) = key in ids
            override fun get(key: String, args: Map<String, String>) =
                Strings.fill(resources.getString(checkNotNull(ids[key]) { "no string resource for $key" }), args)
        }
        LogbookWords(strings, glanceLocale(resources.getString(R.string.glance_locale)))
    }
}
