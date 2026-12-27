package com.haelan.android.glance.format

import java.util.Locale

/** What an activity's type is called. */
class WorkoutWords(private val strings: Strings) {

    private fun t(key: String, vararg args: Pair<String, String>): String = strings.get(key, args.toMap())

    /**
     * The web's exerciseTypeLabel: the type's name in the reader's language, a type newer than this
     * app humanised ("SOME_NEW_SPORT" as "Some new sport"), which is not a translation but beats the
     * raw constant, and a session with no type "Unknown".
     */
    fun typeLabel(type: String?): String {
        if (type == null || type == UNSET_TYPE) return t("activity_exercise_types_unknown")
        val key = "activity_exercise_types_${type.lowercase(Locale.ROOT)}"
        return if (strings.has(key)) t(key)
        else type.lowercase(Locale.ROOT).replace('_', ' ').replaceFirstChar { it.uppercaseChar() }
    }

    private companion object {
        /** The API's own "not set", which names no activity. */
        const val UNSET_TYPE = "EXERCISE_TYPE_UNSPECIFIED"
    }
}
