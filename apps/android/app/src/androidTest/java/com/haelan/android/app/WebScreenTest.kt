package com.haelan.android.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.FakeInstance
import com.haelan.android.FakeInstance.Answer
import com.haelan.android.SessionStore
import com.haelan.android.glance.ui.DrawnScreen
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch

/** A website page in the frame, on an instance that answers in every way but well. */
@RunWith(AndroidJUnit4::class)
class WebScreenTest : DrawnScreen() {

    private var instance: FakeInstance? = null
    private val held = CountDownLatch(1)

    @Volatile
    private var signedOut = false

    @After
    fun stop() {
        held.countDown()
        instance?.close()
    }

    private fun open(answer: (String) -> Answer) {
        val server = FakeInstance(answer = answer).also { instance = it }.address
        show("en") {
            WebScreen(SessionStore.Session(server, "p1", "cookie-1", "sam"), "/sleep", "Sleep", onUp = null, onSignedOut = { signedOut = true })
        }
    }

    private fun page(body: String) = Answer("200 OK", body, type = "text/html")

    @Test
    fun aPageToldTheSessionIsOverEndsIt() {
        open { path -> if (path == "/api/auth/me") Answer("401 Unauthorized", "{}") else page("<p>A page</p><script>fetch('/api/auth/me')</script>") }
        await("the way to sign-in") { signedOut.takeIf { it } }
    }

    @Test
    fun aProxysOwnErrorPageIsNotShown() {
        open { Answer("502 Bad Gateway", "<p>nginx</p>", type = "text/html") }
        await("the app's own message") { find("This instance did not answer.") }
        assertFalse(signedOut)
    }

    @Test
    fun anInstanceThatNeverAnswersIsNotWaitedForForever() {
        open { held.await(); page("late") }
        await("the app's own message") { find("This instance did not answer.") }
    }
}
