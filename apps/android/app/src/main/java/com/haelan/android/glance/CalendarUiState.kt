package com.haelan.android.glance

/**
 * The month calendar's sheet while it is open: the month shown, what the instance listed for it
 * (null while it loads), and the edges its arrows stop at.
 */
data class CalendarUiState(
    /** YYYY-MM. */
    val month: String,
    /** The day the sheet marks as chosen: the day on screen, or today. */
    val selected: String,
    /** The person's today, the last pickable day. */
    val today: String,
    /** The month's listing, or null while it loads or after a read that got none. */
    val loaded: CalendarMonth?,
    /**
     * The archive's first day, remembered across months (the web keeps it in a ref), so a month
     * still loading keeps the ‹ arrow's answer from the last one. Null until a month has said.
     */
    val firstDay: String?,
)
