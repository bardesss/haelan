package com.haelan.android.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Parcel
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.net.toUri
import com.haelan.android.R
import com.haelan.android.SessionStore
import com.haelan.android.WebData
import com.haelan.android.WebPagePolicy
import com.haelan.android.appVersion
import kotlinx.coroutines.delay
import java.io.ByteArrayInputStream

/**
 * A page of the website inside the frame, signed in, for everything the app has no screen of its own
 * for.
 *
 * The website is a single-page app, so a route such as `/sleep/night/2026-09-20` loads through the
 * server's fallback and every navigation after it stays on the instance's origin. [WebPagePolicy]
 * holds the rule for everything else: another web origin opens in the browser, which never saw the
 * session, and anything that is not the web is refused.
 *
 * The session is the app's, set as the instance's cookie before the page loads. It stays when this
 * page closes; sign-out and a different person signing in clear it, with the rest of what the view
 * kept ([WebData]). A page that learns the instance has let the session go says so ([onSignedOut]):
 * signing in belongs to the app, and the website's own form would renew only the page.
 *
 * A page that cannot be loaded shows the app's own words and Try again, never the web view's error
 * page. [onUp] is the way back for a page opened from another, or null on a tab's own page.
 */
@Composable
fun WebScreen(session: SessionStore.Session, path: String, title: String, onUp: (() -> Unit)?, onSignedOut: () -> Unit) {
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        PageTop(title, onUp)
        val place = rememberSaveable(saver = WebPlace.SAVER) { WebPlace(null) }
        // A new view for a new session, and after the old one's process died.
        key(session, place.generation) { WebPage(session, path, place, onSignedOut, Modifier.fillMaxWidth().weight(1f)) }
    }
}

/** Where a website page is, for as long as the page is somewhere in the frame. */
private class WebPlace(private var kept: Bundle?) {
    var view: WebView? = null

    /** Counts the views this page has had. */
    var generation by mutableIntStateOf(0)

    /** Whether back walks the page's own history; once it cannot, back leaves the page. */
    var canGoBack by mutableStateOf(false)

    /** Whether the app's own message is over the page. It stays until a load has ended well. */
    var failed by mutableStateOf(false)

    /** Whether Try again is still trying. */
    var retrying by mutableStateOf(false)

    /** Whether there is still nothing to show of the load going on now. */
    var waiting by mutableStateOf(true)

    /** Counts the loads that start from nothing: the first one, and each Try again. */
    var attempt by mutableIntStateOf(0)

    /** Whether the load going on now has begun: until then, an end that is reported is the last one's. */
    private var started = false

    /** Whether the load going on now has met an error. */
    private var loadFailed = false

    /** When the page's process last died, on the clock that never jumps. */
    private var diedAtMs: Long? = null

    /** Loads the page as it was, else [first], its own address. */
    fun loadInto(view: WebView, server: String, first: String?) {
        val left = kept
        if (left != null && view.restoreState(left) != null) return
        val address = left?.getString(ADDRESS)?.takeIf { WebPagePolicy.decide(server, it) == WebPagePolicy.Decision.Stay }
        (address ?: first)?.let(view::loadUrl)
    }

    /**
     * The page as it is now. Every page of every tab is kept at once, and Android ends an app that
     * hands it too much, so of a long history only the address on screen is.
     */
    fun keep(): Bundle? {
        view?.let { view ->
            val whole = Bundle().also { view.saveState(it) }
            kept = if (sizeOf(whole) <= MOST_BYTES) whole else Bundle().apply { putString(ADDRESS, view.url) }
        }
        return kept
    }

    fun started() {
        started = true
    }

    /** Something of the page is on screen, or all of it is there. */
    fun loaded() {
        if (!started) return
        waiting = false
        retrying = false
        if (!loadFailed) failed = false
    }

    fun loadFailed() {
        loadFailed = true
        failed = true
        waiting = false
        retrying = false
    }

    private fun startOver() {
        started = false
        loadFailed = false
        waiting = true
        attempt++
    }

    fun retry() {
        startOver()
        diedAtMs = null
        retrying = true
        val view = view
        if (view == null) generation++ else view.reload()
    }

    /**
     * The view's process died. A new view takes over, but not again and again: a page too heavy for
     * the phone would kill that one as well.
     */
    fun died() {
        view = null
        canGoBack = false
        val now = SystemClock.elapsedRealtime()
        val again = diedAtMs?.let { now - it < DIES_AGAIN_MS } == true
        diedAtMs = now
        if (again) return loadFailed()
        startOver()
        generation++
    }

    private fun sizeOf(bundle: Bundle): Int {
        val parcel = Parcel.obtain()
        return try {
            parcel.writeBundle(bundle)
            parcel.dataSize()
        } finally {
            parcel.recycle()
        }
    }

    companion object {
        private const val ADDRESS = "address"
        private const val MOST_BYTES = 50_000
        private const val DIES_AGAIN_MS = 60_000L

        val SAVER = Saver<WebPlace, Bundle>(save = { it.keep() }, restore = { WebPlace(it) })
    }
}

@Composable
private fun WebPage(
    session: SessionStore.Session,
    path: String,
    place: WebPlace,
    onSignedOut: () -> Unit,
    modifier: Modifier,
) {
    val context = LocalContext.current
    val signedOut by rememberUpdatedState(onSignedOut)
    val view = remember { webView(context, session, path, place) { signedOut() } }
    DisposableEffect(view) {
        onDispose {
            // A view that follows this one has the place already, and nothing in it to keep yet.
            if (place.view === view) {
                place.keep()
                place.view = null
            }
            release(view)
        }
    }
    // Away from home, nobody refuses a home address either: the view would wait for minutes.
    LaunchedEffect(view, place.attempt) {
        delay(LONGEST_WAIT_MS)
        if (place.waiting) {
            view.stopLoading()
            place.loadFailed()
        }
    }
    BackHandler(enabled = place.canGoBack && !place.failed) { place.view?.goBack() }
    val background = MaterialTheme.colorScheme.background.toArgb()
    Box(modifier) {
        AndroidView(
            factory = { view },
            // The page's own background arrives with its style sheet; until then the view is the
            // app's page colour rather than a white flash in the dark.
            update = { it.setBackgroundColor(background) },
            modifier = Modifier.fillMaxSize().imePadding(),
        )
        if (place.failed) Unreachable(place.retrying, place::retry)
        if (place.waiting) LinearProgressIndicator(Modifier.fillMaxWidth().align(Alignment.TopCenter))
    }
}

/** How long a page may take to show anything before the app says the instance does not answer. */
private const val LONGEST_WAIT_MS = 15_000L

@Composable
private fun Unreachable(retrying: Boolean, onRetry: () -> Unit) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
    ) {
        Text(
            stringResource(R.string.shell_error_title),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Text(
            stringResource(R.string.shell_error_detail),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Button(onRetry, enabled = !retrying) { Text(stringResource(R.string.shell_error_retry)) }
    }
}

// JavaScript is on because the website is nothing without it, and the view only ever loads the
// instance's own origin (WebPagePolicy); that origin is the one the person already trusts with their
// session in a browser.
@SuppressLint("SetJavaScriptEnabled")
private fun webView(
    context: Context,
    session: SessionStore.Session,
    path: String,
    place: WebPlace,
    onSignedOut: () -> Unit,
): WebView {
    val view = WebView(context).apply {
        // The website is a script and keeps its choices (a collapsed rail, the last range) in
        // storage; without either it draws nothing.
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        // The page is the instance's, never a file or another app's content.
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        // The pages are health data and the instance sends its API answers without no-store, so the
        // view would otherwise keep them in its disk cache. Not reading the cache is what this
        // setting promises; a cache written anyway is cleared with the session (WebData.clear). The
        // cost is the website's scripts fetched again per page, over a LAN.
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        // The website has its own dark theme, chosen by prefers-color-scheme, which the view takes
        // from this app's DayNight theme. Darkening the light page by algorithm instead would draw
        // neither theme. Off is already the default for an app targeting 33 and up; saying so keeps
        // it off whatever a WebView update decides.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) settings.isAlgorithmicDarkeningAllowed = false
        // Says it is the app, so the website leaves its own menu and Sign out out of the page: the
        // frame has both.
        settings.userAgentString = WebPagePolicy.userAgent(settings.userAgentString, appVersion(context))
        webViewClient = PageClient(session.server, place, onSignedOut)
    }
    place.view = view

    // The cookie first, and the page only once the cookie store has it: a load that raced the set
    // would ask as nobody and draw the website's sign-in. flush() writes it to disk, so a process
    // restart with this page open still opens signed in.
    val cookies = CookieManager.getInstance()
    cookies.setAcceptCookie(true)
    cookies.setCookie(session.server, WebPagePolicy.sessionCookie(session.server, session.cookie)) { kept ->
        cookies.flush()
        if (place.view === view) {
            // Without its cookie the page would ask as nobody, and be told the session is over.
            if (!kept) return@setCookie place.loadFailed()
            place.loadInto(view, session.server, WebPagePolicy.pageUrl(session.server, path))
            place.canGoBack = view.canGoBack()
        }
    }
    return view
}

/** Out of the layout first: a view destroyed while still attached can leak its window. */
private fun release(view: WebView) {
    (view.parent as? ViewGroup)?.removeView(view)
    view.destroy()
}

private class PageClient(
    private val server: String,
    private val place: WebPlace,
    private val onSignedOut: () -> Unit,
) : WebViewClient() {

    /**
     * A sign-out the page sends is answered here with a 403 in the instance's envelope and never
     * reaches the instance ([WebPagePolicy.blocksRequest]): the website hides its Sign out in the
     * app, and this holds whatever calls the route anyway. Every other request goes out.
     */
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        if (!WebPagePolicy.blocksRequest(server, request.url.toString())) return null
        val body = WebPagePolicy.SIGN_OUT_REFUSAL.toByteArray(Charsets.UTF_8)
        return WebResourceResponse("application/json", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(body))
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url.toString()
        val decision = WebPagePolicy.decide(server, url)
        if (WebPagePolicy.opensBrowser(decision, request.isForMainFrame)) openInBrowser(view.context, url)
        return WebPagePolicy.shouldOverride(decision)
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
        place.canGoBack = view.canGoBack()
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
        place.started()
        place.canGoBack = view.canGoBack()
    }

    override fun onPageCommitVisible(view: WebView, url: String?) {
        place.loaded()
    }

    /** A certificate the phone does not trust is refused, as a browser does, and said to be a failure. */
    override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
        handler.cancel()
        // One for something inside the page leaves the page itself as it is.
        if (place.waiting) place.loadFailed()
    }

    /** The page itself did not load; something inside it that did not is the page's to show. */
    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame) place.loadFailed()
    }

    /** A proxy in front of an instance that is down answers for it, with a page of its own. */
    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
        if (WebPagePolicy.endsSession(server, request.url.toString(), response.statusCode)) onSignedOut()
        else if (request.isForMainFrame && response.statusCode >= 500) place.loadFailed()
    }

    /** The view ends its own error page here as well, which is not a page that loaded. */
    override fun onPageFinished(view: WebView, url: String?) {
        place.loaded()
    }

    /**
     * The page's renderer died (out of memory, or killed). Returning false would take the whole app
     * down with it; a new view takes over where this one was.
     */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        if (place.view === view) place.died()
        return true
    }
}

/**
 * Another origin, in the browser. BROWSABLE, so only an app that offers itself for web links can
 * answer, not whatever claims the address; and a phone with none says nothing rather than crash.
 */
private fun openInBrowser(context: Context, url: String) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE))
    } catch (e: ActivityNotFoundException) {
        // Nothing to open it with: the link does nothing, as it would on a phone with no browser.
    }
}
