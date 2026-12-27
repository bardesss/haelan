package com.haelan.android.bodyage

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import com.haelan.android.R
import com.haelan.android.app.AppRoute
import com.haelan.android.app.Figures
import com.haelan.android.app.PageContext
import com.haelan.android.app.webPathOf
import com.haelan.android.dashboard.BODY_AGE
import com.haelan.android.glance.format.Strings
import com.haelan.android.ui.FigureRow
import com.haelan.android.ui.FigureRows
import com.haelan.android.ui.PageScaffold
import com.haelan.android.ui.Sentence
import com.haelan.android.ui.Tile
import com.haelan.android.ui.WideButton
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.judgedColor
import com.haelan.android.ui.rememberPartText
import kotlinx.coroutines.launch

/** Where the birth date and the sex are, on the website's settings. */
private const val PROFILE_PATH = "/settings#birthday"

/** Body age: the age and how far it is from the calendar age, a year of it, and what moves it. */
@Composable
fun BodyAgeScreen(context: PageContext) {
    // A server from before this answer has the website's page, which brings its own title.
    var tooOld by remember { mutableStateOf(false) }
    if (tooOld) return context.website()

    val words = rememberBodyAgeWords()
    val title = stringResource(R.string.more_body_age)
    val scope = rememberCoroutineScope()
    context.Figures(BODY_AGE, BodyAgePage::parse, tooOld = { LaunchedEffect(Unit) { tooOld = true } }) { state ->
        PageScaffold(
            title, tab = false, state, onRefresh = { scope.launch { context.loader.refresh(BODY_AGE) } },
            context.back, onLog = null, context.zone, Modifier.statusBarsPadding(),
        ) {
            val page = state.value ?: return@PageScaffold
            val current = page.current ?: return@PageScaffold Without(page, words, context.nav)
            val chart = remember(page) { ageChart(page.months) }
            val verdict = words.verdict(current)
            Tile(
                words.window(page, current, context.today), words.age(current.bodyAge), large = true,
                aside = {
                    Text(
                        verdict.text, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                        color = judgedColor(verdict.judged),
                    )
                },
                picture = if (chart == null) null else ({ AgeLines(chart, title, words) }),
            )
            if (current.factors.isNotEmpty()) Factors(current.factors, words)
            FigureRows { FigureRow(words.method, FigureText("")) { context.nav(AppRoute.Web(webPathOf(AppRoute.BodyAge), title)) } }
        }
    }
}

/** Why there is no body age, and the way to Settings when that is where it is missing. */
@Composable
private fun Without(page: BodyAgePage, words: BodyAgeWords, nav: (AppRoute) -> Unit) {
    val reasons = words.reasons(page)
    if (reasons.isEmpty()) {
        Text(
            words.emptyTitle, Modifier.fillMaxWidth(),
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            color = colorResource(R.color.text_primary), textAlign = TextAlign.Center,
        )
        Sentence(words.emptyDetail)
    }
    reasons.forEach { Sentence(it) }
    if (lacksProfile(page)) {
        val settings = stringResource(R.string.more_settings)
        WideButton(settings, Modifier.padding(top = dimensionResource(R.dimen.space_3))) { nav(AppRoute.Web(PROFILE_PATH, settings)) }
    }
}

@Composable
private fun rememberBodyAgeWords(): BodyAgeWords {
    val resources = LocalResources.current
    val locale = rememberPartText().locale
    return remember(resources, locale) {
        val strings = object : Strings {
            override fun has(key: String) = key in BODY_AGE_STRING_IDS
            override fun get(key: String, args: Map<String, String>) = Strings.fill(resources.getString(BODY_AGE_STRING_IDS.getValue(key)), args)
        }
        BodyAgeWords(strings, locale)
    }
}
