package com.haelan.android

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.haelan.android.app.AppActivity
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Signing in on a phone that somebody was signed in on before. */
@RunWith(AndroidJUnit4::class)
class SignInTest {

    @get:Rule
    val failures = FailurePicture()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context: Context = instrumentation.targetContext
    private val key = PageKey("night/2026-09-06")
    private val screens = mutableListOf<Activity>()

    private val instance = FakeInstance { path ->
        if (path == "/api/auth/login") {
            FakeInstance.Answer("200 OK", """{"personId":"p2"}""", header = "Set-Cookie: haelan_session=cookie-2; Path=/; HttpOnly")
        } else FakeInstance.Answer("503 Service Unavailable")
    }

    @Before
    fun clean() {
        PageStore.of(context).clear()
        SessionStore.prefs(context).edit().clear().commit()
    }

    @After
    fun close() {
        screens.forEach { instrumentation.runOnMainSync(it::finish) }
        instrumentation.waitForIdleSync()
        instance.close()
        clean()
    }

    /** Signs in as p2, on a phone whose last person was [before], who left a page behind. */
    private fun signInAfter(before: String): PageStore.Kept? {
        val owner = Owner(instance.address, before)
        PageStore.of(context).save(owner, key, PageStore.Kept("""{"asleep":420}""", null, 100L))
        assertNotNull(PageStore.of(context).load(owner, key))
        SessionStore.saveWebOwner(SessionStore.prefs(context), WebData.owner(instance.address, before))

        val app = instrumentation.addMonitor(AppActivity::class.java.name, null, false)
        val signIn = instrumentation.startActivitySync(
            Intent(context, SignInActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        screens += signIn
        instrumentation.runOnMainSync {
            signIn.findViewById<TextView>(R.id.serverUrl).text = instance.address
            signIn.findViewById<TextView>(R.id.username).text = "robin"
            signIn.findViewById<TextView>(R.id.password).text = "made-up"
            signIn.findViewById<TextView>(R.id.buttonSignIn).performClick()
        }
        screens += checkNotNull(app.waitForActivityWithTimeout(20_000)) { "signing in did not open the app" }
        assertEquals("p2", SessionStore.loadSession(SessionStore.prefs(context))?.personId)
        return PageStore.of(context).load(owner, key)
    }

    @Test
    fun somebodyElseSigningInDeletesThePagesOfTheOneBefore() = assertNull(signInAfter("p1"))

    @Test
    fun theSamePersonSigningInAgainKeepsTheirs() = assertNotNull(signInAfter("p2"))
}
