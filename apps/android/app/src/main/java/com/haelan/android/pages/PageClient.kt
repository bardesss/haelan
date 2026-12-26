package com.haelan.android.pages

import com.haelan.android.InstanceClient
import com.haelan.android.InstanceClient.InstanceHttpException
import com.haelan.android.InstanceClient.UnexpectedAnswerException
import com.haelan.android.glance.GlanceClient
import org.json.JSONObject

/** What asking for a page came to, as a case a page can draw rather than a status code. */
sealed interface PageRead {
    /** A body to parse, and the ETag that lets the next read cost a 304. */
    data class Fresh(val json: String, val etag: String?) : PageRead

    /** The copy the ETag belongs to is still current. */
    data object NotModified : PageRead

    /** The session is gone; the person has to sign in again. */
    data object Unauthorised : PageRead

    /** That day has no data; the server names the nearest one that does. */
    data class Nearest(val localDate: String) : PageRead

    /** The server knows this kind of page but has none here: no such night, no such activity. */
    data object Nothing : PageRead

    /** The server does not know this page or this period yet, and wants updating. */
    data object TooOld : PageRead

    /** The server refused the request, in its own words. */
    data class Refused(val message: String) : PageRead

    /** No answer to use: no connection, or a status nobody asked this layer to name. */
    data class Unreachable(val cause: Throwable) : PageRead
}

/**
 * Asks the server for any page of one person. The body comes back as text; reading it is up to the
 * page. [transport] is [InstanceClient.get] in the app and a fake in a test.
 */
class PageClient(
    private val owner: Owner,
    private val cookie: String,
    private val transport: GlanceClient.Transport = GlanceClient.Transport { server, path, cookie, headers ->
        InstanceClient.get(server, path, cookie, headers) { it }
    },
) {

    fun get(key: PageKey, etag: String?): PageRead {
        val headers = if (etag != null) mapOf("If-None-Match" to etag) else emptyMap()
        return when (val outcome = transport.get(owner.server, "/api/v1/p/${owner.personId}/${key.path}", cookie, headers)) {
            is InstanceClient.Outcome.Ok -> answered(outcome.value)
            is InstanceClient.Outcome.Failed -> failed(key, outcome.error)
        }
    }

    private fun answered(reply: InstanceClient.Reply): PageRead = when {
        reply.status == InstanceClient.NOT_MODIFIED -> PageRead.NotModified
        // A hotel's sign-in page answers 200 too. A prefetched page is stored without anything
        // parsing it, so this is the only place that keeps such a page out of the store.
        !looksLikeJson(reply.body) -> PageRead.Unreachable(UnexpectedAnswerException("the page is not JSON"))
        else -> PageRead.Fresh(reply.body, reply.header("etag"))
    }

    private fun failed(key: PageKey, error: Exception): PageRead {
        val answer = (error as? InstanceHttpException)?.answer.orEmpty()
        return when ((error as? InstanceHttpException)?.status) {
            401 -> PageRead.Unauthorised
            404 -> nearestOf(answer)?.let { PageRead.Nearest(it) }
                ?: if (errorOf(answer)?.optString("code").orEmpty().startsWith("no_such_")) PageRead.Nothing else PageRead.TooOld
            400 -> if (key.hasRollingRange) PageRead.TooOld else PageRead.Refused(messageOf(answer))
            else -> PageRead.Unreachable(error)
        }
    }

    private fun looksLikeJson(body: String): Boolean {
        val text = body.trim()
        return text.startsWith("{") && text.endsWith("}") || text.startsWith("[") && text.endsWith("]")
    }

    /** The day in `{ "nearest": "YYYY-MM-DD" }`, or null for any other body, a null day included. */
    private fun nearestOf(answer: String): String? {
        val json = runCatching { JSONObject(answer) }.getOrNull() ?: return null
        return if (json.isNull("nearest")) null else json.optString("nearest").takeIf { it.isNotEmpty() }
    }

    /** The server's error envelope, or null for a body that is not one, such as a proxy's page. */
    private fun errorOf(answer: String): JSONObject? = runCatching { JSONObject(answer).getJSONObject("error") }.getOrNull()

    /** The envelope's sentence, or the body as it came: it is the only account of what went wrong. */
    private fun messageOf(answer: String): String =
        errorOf(answer)?.optString("message")?.takeIf { it.isNotEmpty() } ?: answer
}
