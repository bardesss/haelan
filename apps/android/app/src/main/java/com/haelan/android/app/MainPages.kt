package com.haelan.android.app

import com.haelan.android.pages.PageKey

/**
 * What Sleep, Recovery and Activity show of [today] beside the dashboard's own answer, which they
 * share. Read ahead once the dashboard is there, so that they open at once, without a connection
 * too. Each is the key that page itself asks by: another spelling is another page.
 */
fun mainPages(today: String): List<PageKey> = listOf(
    PageKey("night/$today"),
    PageKey("recovery/period?range=7days&anchor=$today"),
    PageKey("activity/day/$today"),
)
