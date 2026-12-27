package com.haelan.android.glance.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalResources
import com.haelan.android.R
import com.haelan.android.glance.format.GlanceWords
import java.time.ZoneId
import java.util.Locale

/**
 * What a sheet or a page needs to word itself: the sentences, and the locale and zone the few words
 * built in place (a long date, a clock time) are written in. One per composition.
 */
class CardText(
    val words: GlanceWords,
    val locale: Locale,
    val zone: ZoneId,
)

/** The [CardText] for the language the resources resolved to and [zone], rebuilt when either changes. */
@Composable
fun rememberCardText(zone: ZoneId): CardText {
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    val locale = remember(resources, LocalConfiguration.current) { glanceLocale(resources.getString(R.string.glance_locale)) }
    return remember(resources, locale, zone) {
        val strings = ResourceStrings(resources)
        CardText(GlanceWords(strings, locale, zone), locale, zone)
    }
}
