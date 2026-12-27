package com.haelan.android.start

import android.app.Application
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.haelan.android.FakeInstance
import com.haelan.android.R
import com.haelan.android.SessionStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** What the model behind the start screens keeps, and what it forgets. */
@RunWith(AndroidJUnit4::class)
class StartModelTest {

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as Application

    @Before
    @After
    fun forget() {
        SessionStore.prefs(app).edit().clear().commit()
    }

    private fun <T> onMain(read: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(read) }
        return checkNotNull(result).getOrThrow()
    }

    /** Everything a session that ends has to do with, by its name. */
    private fun StartModel.state() = mapOf(
        "step" to step, "ended" to ended, "tried" to tried, "connectProblem" to connectProblem,
        "syncStarted" to syncStarted, "syncProblem" to syncProblem, "server" to server, "username" to username,
    )

    @Test
    fun goingBackToSignInSaysThatTheSessionEndedAndForgetsWhatCameAfterIt() = onMain {
        val model = StartModel(app)
        model.server = "http://nas:4235"
        model.username = "robin"
        // Without a password it only says so, and somebody has tried.
        model.submit()
        model.notConnected(R.string.start_connect_refused)
        model.step = StartStep.FIRST_SYNC
        model.syncStarted = true
        model.syncProblem = "The instance did not answer in time."
        val typed = mapOf<String, Any?>("server" to "http://nas:4235", "username" to "robin")
        assertEquals(
            typed + mapOf(
                "step" to StartStep.FIRST_SYNC, "ended" to false, "tried" to true, "connectProblem" to R.string.start_connect_refused,
                "syncStarted" to true, "syncProblem" to "The instance did not answer in time.",
            ),
            model.state(),
        )

        model.backToSignIn()

        assertEquals(
            typed + mapOf(
                "step" to StartStep.SIGN_IN, "ended" to true, "tried" to false, "connectProblem" to null,
                "syncStarted" to false, "syncProblem" to null,
            ),
            model.state(),
        )
    }

    @Test
    fun aHealthConnectThatThrowsAfterSigningInLeadsToConnectingThePhone() {
        val phone = BrokenHealthConnect(app)
        FakeInstance { path ->
            when (path) {
                "/api/auth/login" -> FakeInstance.Answer("200 OK", """{"personId":"p2"}""", header = "Set-Cookie: haelan_session=cookie-2; Path=/; HttpOnly")
                "/api/auth/me" -> FakeInstance.Answer("200 OK", """{"usesPhone":true}""")
                else -> FakeInstance.Answer("503 Service Unavailable")
            }
        }.use { instance ->
            val model = onMain {
                StartModel(phone.app()).apply {
                    server = instance.address
                    username = "robin"
                    password = "made-up"
                    submit()
                }
            }
            val until = System.currentTimeMillis() + 20_000
            while (onMain { model.working } && System.currentTimeMillis() < until) Thread.sleep(100)
            assertEquals(StartStep.CONNECT, onMain { model.step })
        }
        assertTrue("Health Connect was asked", phone.asked > 0)
        assertEquals("signed in all the same", "p2", SessionStore.loadSession(SessionStore.prefs(app))?.personId)
    }
}
