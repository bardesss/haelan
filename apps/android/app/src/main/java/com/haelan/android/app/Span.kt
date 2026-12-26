package com.haelan.android.app

/**
 * How many days a page looks at, counted back from its last one. [range] is the word the server's
 * `period` routes take, and a single day has none: it is asked by its date.
 */
enum class Span(val range: String?) {
    DAY(null),
    DAYS_7("7days"),
    DAYS_30("30days"),
    DAYS_90("90days"),
    MONTHS_12("12months"),
}
