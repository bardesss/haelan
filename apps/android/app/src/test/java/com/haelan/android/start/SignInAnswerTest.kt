package com.haelan.android.start

import com.haelan.android.InstanceClient.InstanceHttpException
import com.haelan.android.R
import com.haelan.android.SyncEngine
import com.haelan.android.SyncTypes
import com.haelan.android.TestInstance
import com.haelan.android.sync.PermissionState
import com.haelan.android.sync.Answer
import com.haelan.android.sync.NoAnswer
import com.haelan.android.sync.allowedNow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.net.UnknownHostException

/** What signing in answers, and where it leads. */
class SignInAnswerTest {

    private val instance = TestInstance()

    @After
    fun close() = instance.close()

    private fun answer(status: Int, body: String = "", headers: Map<String, String> = emptyMap()): SignInResult {
        instance.status = status
        instance.body = body
        instance.headers = headers
        return runBlocking { signIn(instance.address, "sam", "made-up") }
    }

    private val cookie = mapOf("Set-Cookie" to "haelan_session=cookie-1; Path=/; HttpOnly")

    @Test
    fun `the person and the session come out of one answer`() {
        assertEquals(SignInResult.Ok("p1", "cookie-1"), answer(200, """{"personId":"p1","username":"sam"}""", cookie))
        val asked = instance.only()
        assertEquals("POST /api/auth/login", "${asked.method} ${asked.path}")
        assertEquals("sam" to "made-up", JSONObject(asked.body).let { it.getString("username") to it.getString("password") })
    }

    @Test
    fun `an account locked after too many tries says how long to wait, and not that it exists`() {
        val wrong = answer(401, """{"error":{"code":"invalid_credentials"}}""")
        assertEquals(SignInResult.Failed(R.string.start_failed, clears = true), wrong)
        assertEquals(wrong, answer(423, """{"error":{"code":"locked"}}"""))
    }

    @Test
    fun `a server that never looked at the password leaves it standing`() {
        for (status in listOf(403, 429, 500)) assertEquals("$status", SignInResult.Failed(R.string.start_broken), answer(status))
        for (status in listOf(404, 502, 504)) assertEquals("$status", SignInResult.Failed(R.string.start_unreachable), answer(status))
    }

    @Test
    fun `something else at the address is not taken for the server`() {
        val other = SignInResult.Failed(R.string.error_not_instance)
        assertEquals(other, answer(200, "<html>Welcome to this hotel</html>", cookie))
        assertEquals(other, answer(200, """{"personId":"p1"}"""))
        assertEquals(other, answer(200, "{}", cookie))
    }

    @Test
    fun `no answer says why`() {
        val closed = TestInstance.closedAddress()
        assertEquals(SignInResult.Failed(R.string.error_refused), runBlocking { signIn(closed, "sam", "made-up") })
        assertEquals(R.string.error_unknown_host, refused(UnknownHostException("nas")).message)
        assertFalse(refused(InstanceHttpException(500, "")).clears)
    }

    @Test
    fun `whether the person uses the phone, which an older server does not say`() {
        assertEquals(true, usesPhoneIn("""{"usesPhone":true}"""))
        assertEquals(false, usesPhoneIn("""{"usesPhone":false}"""))
        assertNull(usesPhoneIn("""{"username":"sam"}"""))
        assertNull(usesPhoneIn("<html>"))
        assertNull(usesPhoneIn("""{"usesPhone":"perhaps"}"""))

        instance.status = 200
        instance.body = """{"usesPhone":true}"""
        assertEquals(true, runBlocking { usesPhone(instance.address, "cookie-1") })
        assertEquals("/api/auth/me haelan_session=cookie-1", instance.only().let { "${it.path} ${it.headers["cookie"]}" })
    }

    private val all = PermissionState.ASKED
    private val steps = SyncEngine.readPermissionOf("steps")

    @Test
    fun `only somebody new here who uses the phone is asked to connect it`() {
        assertEquals(StartStep.CONNECT, stepAfterSignIn(newHere = true, usesPhone = true, granted = emptySet()))
        assertEquals("an older server", StartStep.CONNECT, stepAfterSignIn(newHere = true, usesPhone = null, granted = emptySet()))
        assertEquals("without Health Connect", StartStep.CONNECT, stepAfterSignIn(newHere = true, usesPhone = true, granted = null))
        assertEquals(StartStep.DASHBOARD, stepAfterSignIn(newHere = true, usesPhone = false, granted = emptySet()))
        assertEquals("signed in again", StartStep.DASHBOARD, stepAfterSignIn(newHere = false, usesPhone = true, granted = emptySet()))
    }

    @Test
    fun `with everything allowed there is nothing to ask`() {
        assertEquals(StartStep.FIRST_SYNC, stepAfterSignIn(newHere = true, usesPhone = true, granted = all))
        assertEquals(StartStep.CONNECT, stepAfterSignIn(newHere = true, usesPhone = true, granted = all - steps))
    }

    @Test
    fun `a Health Connect that throws leads to connecting the phone, not to a crash`() = runBlocking {
        val logged = mutableListOf<String>()
        val granted = allowedNow(logged::add) { throw SecurityException("the provider is updating") }
        assertEquals(Answer.None(NoAnswer.SILENT), granted)
        assertEquals(1, logged.size)
        assertEquals(StartStep.CONNECT, stepAfterSignIn(newHere = true, usesPhone = true, granted = granted.orNull))
        for (answer in listOf(Answer.Got(all), Answer.None(NoAnswer.MISSING))) assertEquals(answer, allowedNow(logged::add) { answer })
    }

    @Test
    fun `leaving while Health Connect is asked is not taken for its answer`() {
        assertThrows(CancellationException::class.java) { runBlocking { allowedNow({}) { throw CancellationException("gone") } } }
    }

    @Test
    fun `one permission is enough to go on, and none is not`() {
        assertEquals(StartStep.FIRST_SYNC, stepAfterAsking(all - steps))
        assertEquals(StartStep.FIRST_SYNC, stepAfterAsking(setOf(steps)))
        assertEquals(StartStep.CONNECT, stepAfterAsking(emptySet()))
        val nothingToRead = all - SyncTypes.KEYS.map(SyncEngine::readPermissionOf).toSet()
        assertEquals("only the background", StartStep.CONNECT, stepAfterAsking(nothingToRead))
    }
}
