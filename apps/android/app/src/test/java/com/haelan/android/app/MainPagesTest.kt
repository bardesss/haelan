package com.haelan.android.app

import org.junit.Assert.assertEquals
import org.junit.Test

class MainPagesTest {
    @Test
    fun `the three pages beside the dashboard are read ahead for the server's today`() {
        assertEquals(
            listOf("night/2026-09-06", "recovery/period?range=7days&anchor=2026-09-06", "activity/day/2026-09-06"),
            mainPages("2026-09-06").map { it.path },
        )
    }
}
