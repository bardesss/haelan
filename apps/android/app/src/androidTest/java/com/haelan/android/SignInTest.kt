package com.haelan.android

import android.app.Activity
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Parcel
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.haelan.android.app.AppActivity
import com.haelan.android.glance.ui.DrawnScreen
import com.haelan.android.pages.Owner
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PageStore
import com.haelan.android.start.BrokenHealthConnect
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Signing in for real, up to the app or to connecting the phone. */
@RunWith(AndroidJUnit4::class)
class SignInTest : DrawnScreen() {

    private val context: Context = instrumentation.targetContext
    private val key = PageKey("night/2026-09-06")
    private val screens = mutableListOf<Activity>()

    @Volatile
    private var login = "200 OK"

    @Volatile
    private var me = """{"username":"robin","usesPhone":false}"""

    private val instance = FakeInstance { path ->
        when (path) {
            "/api/auth/login" -> FakeInstance.Answer(login, """{"personId":"p2"}""", header = "Set-Cookie: haelan_session=cookie-2; Path=/; HttpOnly")
            "/api/auth/me" -> FakeInstance.Answer("200 OK", me)
            else -> FakeInstance.Answer("503 Service Unavailable")
        }
    }

    private lateinit var app: Instrumentation.ActivityMonitor

    @Before
    fun clean() {
        phoneSettings("en", 1f)
        PageStore.of(context).clear()
        SessionStore.prefs(context).edit().clear().commit()
        app = instrumentation.addMonitor(AppActivity::class.java.name, null, false)
    }

    @After
    fun closeScreens() {
        screens.forEach { instrumentation.runOnMainSync(it::finish) }
        instrumentation.waitForIdleSync()
        instrumentation.removeMonitor(app)
        instance.close()
        PageStore.of(context).clear()
        SessionStore.prefs(context).edit().clear().commit()
    }

    private fun open(expired: Boolean = false): Activity = instrumentation.startActivitySync(
        Intent(context, SignInActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(SignInActivity.EXTRA_EXPIRED, expired),
    ).also { screens += it }

    /** Server, username and password, as they stand from top to bottom. */
    private fun fields() = await("the three fields") { nodes().filter { it.isEditable }.takeIf { it.size == 3 } }

    private fun type(field: Int, text: String) {
        val typed = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        assertTrue(fields()[field].performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, typed))
    }

    private fun press(name: String) {
        val button = await(name) { nodes().lastOrNull { it.isClickable && name in it.texts() } }
        assertTrue(button.performAction(AccessibilityNodeInfo.ACTION_CLICK))
    }

    private fun signIn(): Activity {
        val screen = open()
        listOf(instance.address, "robin", PASSWORD).forEachIndexed(::type)
        press("Sign in")
        return screen
    }

    private fun theApp() {
        screens += checkNotNull(app.waitForActivityWithTimeout(20_000)) { "signing in did not open the app" }
        assertEquals("p2", SessionStore.loadSession(SessionStore.prefs(context))?.personId)
    }

    /** Signs in as p2, on a phone whose last person was [before], who left a page behind. */
    private fun signInAfter(before: String, server: String = instance.address): PageStore.Kept? {
        val owner = Owner(server, before)
        PageStore.of(context).save(owner, key, PageStore.Kept("""{"asleep":420}""", null, 100L))
        assertNotNull(PageStore.of(context).load(owner, key))
        SessionStore.saveWebOwner(SessionStore.prefs(context), WebData.owner(server, before))
        signIn()
        theApp()
        return PageStore.of(context).load(owner, key)
    }

    @Test
    fun somebodyElseSigningInDeletesThePagesOfTheOneBefore() = assertNull(signInAfter("p1"))

    @Test
    fun theSamePersonSigningInAgainKeepsTheirs() {
        // Who uses the phone, and is still not asked to connect it a second time.
        me = """{"username":"robin","usesPhone":true}"""
        assertNotNull(signInAfter("p2"))
    }

    @Test
    fun theSamePersonAtANewAddressIsNotNewHere() {
        me = """{"username":"robin","usesPhone":true}"""
        assertNull("kept by an address that is gone", signInAfter("p2", server = "http://old.example:4235"))
    }

    @Test
    fun aFirstTimeConnectsThePhoneAndLaterGoesToTheApp() {
        me = """{"username":"robin","usesPhone":true}"""
        signIn()
        await("connecting the phone") { find("Connect your phone") }
        assertEquals("p2", SessionStore.loadSession(SessionStore.prefs(context))?.personId)
        // The emulator has no Health Connect.
        press("Allow in Health Connect")
        await("what is missing") { find("Health Connect is not available here. Install it first.") }
        picture("start-connect-without-health-connect")
        assertEquals("not without a choice", 0, app.hits)
        press("Later")
        theApp()
    }

    @Test
    fun aHealthConnectThatThrowsWhenAskedForAccessSaysSoAndLeavesTheWayOn() {
        me = """{"username":"robin","usesPhone":true}"""
        val screen = signIn()
        await("connecting the phone") { find("Connect your phone") }
        val broken = BrokenHealthConnect(screen.baseContext)
        instrumentation.runOnMainSync { broken.standBehind(screen) }
        press("Allow in Health Connect")
        await("what is wrong") { find("Health Connect is not responding. Try again in a moment.") }
        assertTrue("Health Connect was asked", broken.asked > 0)
        press("Later")
        theApp()
    }

    @Test
    fun aSessionThatEndsBeforeTheDashboardSaysWhySignInIsBack() {
        me = """{"username":"robin","usesPhone":true}"""
        val screen = signIn()
        await("connecting the phone") { find("Connect your phone") }
        // As a sync does that meets a 401 while another app is in front.
        SessionStore.clearSession(SessionStore.prefs(context))
        val again = instrumentation.addMonitor(SignInActivity::class.java.name, null, false)
        instrumentation.runOnMainSync(screen::recreate)
        screens += checkNotNull(again.waitForActivityWithTimeout(20_000)) { "the screen did not come back" }
        instrumentation.removeMonitor(again)
        await("why") { find("Your session ended. Sign in again to go on where you were.") }
        assertEquals(listOf(instance.address, "robin"), fields().take(2).map { it.text.toString() })
        assertEquals(0, app.hits)
    }

    @Test
    fun aRefusedPasswordIsToBeTypedAgainAndNothingElse() {
        login = "401 Unauthorized"
        signIn()
        await("the refusal") { find("That username and password do not match. After 10 wrong tries, wait 15 minutes.") }
        picture("start-refused")
        assertEquals(listOf(instance.address, "robin"), fields().take(2).map { it.text.toString() })
        assertFalse("the password still stands", PASSWORD.length == fields()[2].text?.count { it == '•' })
        assertNull(SessionStore.loadSession(SessionStore.prefs(context)))
    }

    @Test
    fun aServerThatIsOffLeavesThePasswordStanding() {
        login = "502 Bad Gateway"
        signIn()
        await("what is wrong") { find("haelan did not answer. Check that the server is on, then try again.") }
        login = "200 OK"
        press("Sign in")
        theApp()
    }

    @Test
    fun anEndedSessionReturnsToSignInWithTheServerAndNameFilledIn() {
        val prefs = SessionStore.prefs(context)
        SessionStore.saveSession(prefs, instance.address, "robin", "p2", "cookie-1")
        SessionStore.clearSession(prefs)
        open(expired = true)
        await("why") { find("Your session ended. Sign in again to go on where you were.") }
        assertEquals(listOf(instance.address, "robin"), fields().take(2).map { it.text.toString() })
        picture("start-expired")
    }

    @Test
    fun thePasswordIsNotInWhatAndroidSaves() {
        val screen = open()
        listOf(instance.address, "robin", PASSWORD).forEachIndexed(::type)
        await("the password") { fields()[2].takeIf { it.text?.length == PASSWORD.length } }
        val saved = Bundle()
        instrumentation.runOnMainSync { instrumentation.callActivityOnSaveInstanceState(screen, saved) }
        val parcel = Parcel.obtain()
        val bytes = try {
            parcel.writeBundle(saved)
            parcel.marshall()
        } finally {
            parcel.recycle()
        }
        fun holds(text: String) = listOf(Charsets.UTF_8, Charsets.UTF_16LE).any { String(bytes, Charsets.ISO_8859_1).contains(String(text.toByteArray(it), Charsets.ISO_8859_1)) }
        assertTrue("the name is saved, so this looks in the right place", holds("robin"))
        assertFalse(holds(PASSWORD))
    }

    private companion object {
        const val PASSWORD = "made-up-secret"
    }
}
