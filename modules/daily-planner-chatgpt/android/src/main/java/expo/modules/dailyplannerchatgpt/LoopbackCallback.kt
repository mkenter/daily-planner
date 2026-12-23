package expo.modules.dailyplannerchatgpt

import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/** A single OAuth callback, never a proxy. No request data is logged. */
internal class LoopbackCallback(private val state: String, timeoutMs: Int = 600_000) {
  private val server = ServerSocket().apply {
    reuseAddress = false
    bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 4)
    soTimeout = timeoutMs
  }
  val redirect = "http://127.0.0.1:${server.localPort}/auth/callback"
  private val result = CompletableFuture<String>()
  private val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs.toLong())
  @Volatile private var incoming: Socket? = null

  init {
    Thread({
      try {
        while (!result.isDone && System.nanoTime() < deadline) {
          server.soTimeout = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime()).coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
          val socket = server.accept()
          incoming = socket
          socket.use { handle(it) }
          incoming = null
        }
        if (!result.isDone) result.completeExceptionally(IllegalStateException("Sign-in timed out."))
      } catch (_: Exception) {
        result.completeExceptionally(IllegalStateException("Sign-in cancelled or timed out."))
      } finally {
        server.close()
      }
    }, "DailyPlannerOAuthCallback").apply {
      isDaemon = true
    }.start()
  }

  private fun handle(socket: Socket) {
    socket.soTimeout = 1500
    try {
      val input = socket.getInputStream()
      val bytes = ArrayList<Byte>()
      while (bytes.size < 16_384) {
        val next = input.read()
        if (next < 0) return
        bytes.add(next.toByte())
        if (bytes.size >= 4 && bytes.takeLast(4) == listOf<Byte>(13, 10, 13, 10)) break
      }
      val request = String(bytes.toByteArray(), StandardCharsets.US_ASCII)
      val lines = request.split("\r\n")
      val parts = lines.first().split(' ')
      val hosts = lines.drop(1).filter { it.startsWith("Host:", ignoreCase = true) }
      val target = if (parts.size == 3) URI(parts[1]) else null
      val parameters = target?.rawQuery?.split('&')?.map { pair ->
        val pieces = pair.split('=', limit = 2)
        URLDecoder.decode(pieces[0], "UTF-8") to
          URLDecoder.decode(pieces.getOrElse(1) { "" }, "UTF-8")
      } ?: emptyList()
      val states = parameters.filter { it.first == "state" }
      val valid = parts.size == 3 && parts[0] == "GET" && parts[2] == "HTTP/1.1" &&
        hosts.size == 1 && hosts[0].substringAfter(':').trim() == "127.0.0.1:${server.localPort}" &&
        target != null && !target.isAbsolute && target.rawAuthority == null &&
        target.rawPath == "/auth/callback" && target.rawFragment == null &&
        states.size == 1 && MessageDigest.isEqual(states[0].second.toByteArray(), state.toByteArray()) &&
        listOf("code", "error", "client_id").all { key -> parameters.count { it.first == key } <= 1 }
      val html = if (valid) {
        "<!doctype html><meta name=viewport content='width=device-width'><title>Daily Planner</title>" +
          "<h1>Return to Daily Planner</h1><p>Close this browser tab to finish signing in.</p>"
      } else {
        "<!doctype html><title>Daily Planner</title><p>This callback was not accepted. Return to Daily Planner and try again.</p>"
      }
      val body = html.toByteArray(StandardCharsets.UTF_8)
      val header = "HTTP/1.1 ${if (valid) "200 OK" else "400 Bad Request"}\r\n" +
        "Content-Type: text/html; charset=utf-8\r\nContent-Length: ${body.size}\r\n" +
        "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n" +
        "Content-Security-Policy: default-src 'none'; frame-ancestors 'none'\r\nConnection: close\r\n\r\n"
      try {
        socket.getOutputStream().apply {
          write(header.toByteArray(StandardCharsets.US_ASCII))
          write(body)
          flush()
        }
      } finally {
        // The JS caller closes this socket after await resolves. Finish the HTTP
        // response first, but retain a valid callback even if the browser closes early.
        if (valid) result.complete(redirect + "?" + target!!.rawQuery)
      }
    } catch (_: Exception) {
      // Invalid or slow local traffic must not consume an authorization attempt.
    }
  }

  fun await(): String = result.get(610, TimeUnit.SECONDS)

  fun cancelIfWaiting() {
    if (!result.isDone) close()
  }

  fun close() {
    result.completeExceptionally(IllegalStateException("Sign-in cancelled."))
    incoming?.close()
    server.close()
  }
}
