package com.haelan.android

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/** An instance on the emulator itself: [answer] says what each path gets. Gone once it is closed. */
class FakeInstance(port: Int = 0, private val answer: (path: String) -> Answer) : AutoCloseable {

    class Answer(val status: String, val body: String = "", val type: String = "application/json", val header: String? = null)

    private val listening = ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"))

    val address = "http://127.0.0.1:${listening.localPort}"

    init {
        thread(isDaemon = true) {
            while (true) {
                val asked = runCatching { listening.accept() }.getOrNull() ?: break
                // Each on its own: a browser opens connections it may never use, and one may be made to wait.
                thread(isDaemon = true) { runCatching { asked.use(::reply) } }
            }
        }
    }

    private fun reply(asked: Socket) {
        val request = asked.getInputStream().bufferedReader()
        val path = request.readLine().orEmpty().split(' ').getOrElse(1) { "" }
        val headers = generateSequence { request.readLine() }.takeWhile { it.isNotEmpty() }.toList()
        // Read to its end: closing on what was sent and not read resets the connection.
        val length = headers.firstOrNull { it.startsWith("content-length:", ignoreCase = true) }?.substringAfter(':')?.trim()?.toInt() ?: 0
        repeat(length) { request.read() }
        val answer = answer(path)
        val head = listOfNotNull(
            "HTTP/1.1 ${answer.status}", "Content-Type: ${answer.type}", "Content-Length: ${answer.body.toByteArray().size}",
            "Connection: close", answer.header,
        )
        asked.getOutputStream().apply {
            write((head.joinToString("\r\n") + "\r\n\r\n" + answer.body).toByteArray())
            flush()
        }
    }

    override fun close() = listening.close()
}
