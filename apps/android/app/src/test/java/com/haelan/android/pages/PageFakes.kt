package com.haelan.android.pages

import com.haelan.android.InstanceClient
import com.haelan.android.InstanceClient.Outcome
import com.haelan.android.glance.GlanceClient

/** The server, answer by answer, by the path under the person. [onAsk] runs while the request is on its way. */
internal class FakeServer : GlanceClient.Transport {
    data class Asked(val path: String, val etag: String?)

    val asked = mutableListOf<Asked>()
    var onAsk: (String) -> Unit = {}
    private val answers = mutableMapOf<String, ArrayDeque<Outcome<InstanceClient.Reply>>>()

    fun answer(path: String, body: String, etag: String? = null) =
        add(path, Outcome.Ok(InstanceClient.Reply(200, body, emptyMap(), if (etag == null) emptyMap() else mapOf("etag" to etag))))

    fun unchanged(path: String) = add(path, Outcome.Ok(InstanceClient.Reply(304, "", emptyMap())))

    fun refuse(path: String, status: Int, body: String) =
        add(path, Outcome.Failed(InstanceClient.InstanceHttpException(status, body)))

    fun unreachable(path: String) = add(path, Outcome.Failed(java.io.IOException("no route")))

    private fun add(path: String, outcome: Outcome<InstanceClient.Reply>) {
        answers.getOrPut(path) { ArrayDeque() }.addLast(outcome)
    }

    override fun get(server: String, path: String, cookie: String?, headers: Map<String, String>): Outcome<InstanceClient.Reply> {
        val page = path.substringAfter("/api/v1/p/").substringAfter("/")
        asked += Asked(page, headers["If-None-Match"])
        val answer = answers[page]?.removeFirstOrNull() ?: error("no answer queued for $page")
        onAsk(page)
        return answer
    }
}

internal fun errorBody(code: String, message: String = "a sentence") =
    """{"error":{"kind":"not_found","code":"$code","message":"$message"}}"""
