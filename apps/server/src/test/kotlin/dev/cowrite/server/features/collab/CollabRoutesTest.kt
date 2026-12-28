package dev.cowrite.server.features.collab

import dev.cowrite.server.FakeDatabase
import dev.cowrite.server.YjsFixtures
import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.postJson
import dev.cowrite.server.features.auth.register
import dev.cowrite.server.kit.YProtocol
import dev.cowrite.server.kit.YProtocol.Message
import dev.cowrite.server.module
import dev.cowrite.server.testConfig
import dev.cowrite.server.testDependencies
import io.ktor.client.HttpClient
import io.ktor.client.plugins.websocket.DefaultClientWebSocketSession
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocket
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import io.ktor.http.ContentType
import io.ktor.http.contentType
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import io.ktor.websocket.Frame
import io.ktor.websocket.readBytes
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs

private fun u(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }

/** Reads frames until one decodes to a message `T`. */
private suspend inline fun <reified T : Message> DefaultClientWebSocketSession.expect(): T =
    withTimeout(5_000) {
        while (true) {
            val frame = incoming.receive()
            if (frame !is Frame.Binary) continue
            val message = YProtocol.decode(frame.readBytes())
            if (message is T) return@withTimeout message
        }
        @Suppress("UNREACHABLE_CODE")
        error("unreachable")
    }

/** What y-websocket does on open: send step 1, then answer the server's step 1 with our state. */
private suspend fun DefaultClientWebSocketSession.handshake(fullState: ByteArray = YProtocol.EMPTY_UPDATE): List<ByteArray> {
    send(Frame.Binary(true, YProtocol.syncStep1(YProtocol.EMPTY_STATE_VECTOR)))
    val replayed = mutableListOf<ByteArray>()
    withTimeout(5_000) {
        while (true) {
            val frame = incoming.receive() as? Frame.Binary ?: continue
            when (val message = YProtocol.decode(frame.readBytes())) {
                is Message.Update -> replayed += message.update
                is Message.SyncStep2 -> break
                else -> Unit
            }
        }
    }
    return replayed
}

/** Waits until the server has handled every frame sent so far (it handles a socket's frames in order). */
private suspend fun DefaultClientWebSocketSession.awaitHandled() {
    handshake()
}

private suspend fun DefaultClientWebSocketSession.answerStateRequest(fullState: ByteArray) {
    expect<Message.SyncStep1>()
    send(Frame.Binary(true, YProtocol.syncStep2(fullState)))
}

class CollabRoutesTest {
    private val db = FakeDatabase()

    private fun withServer(block: suspend ApplicationTestBuilder.(HttpClient) -> Unit) =
        testApplication {
            application { module(testConfig, testDependencies(db)) }
            block(createClient { install(WebSockets) })
        }

    private suspend fun HttpClient.newDocument(token: String): String =
        Json
            .parseToJsonElement(postJson("/api/docs", """{"title":"Doc"}""", token).bodyAsText())
            .jsonObject["id"]!!
            .jsonPrimitive.content

    private suspend fun HttpClient.share(
        token: String,
        id: String,
        username: String,
        role: String,
    ) = put("/api/docs/$id/members") {
        bearerAuth(token)
        contentType(ContentType.Application.Json)
        setBody("""{"username":"$username","role":"$role"}""")
    }

    /** What the desktop does before each (re)connect: trade its session for a single-use ticket. */
    private suspend fun HttpClient.ticket(
        token: String,
        id: String,
    ): HttpResponse = postJson("/api/ws-ticket", """{"documentId":"$id"}""", token)

    private suspend fun HttpClient.socketPath(
        token: String,
        id: String,
    ): String {
        val response = ticket(token, id)
        check(response.status == HttpStatusCode.OK) { response.bodyAsText() }
        return "/ws/docs/$id?ticket=" + Json.parseToJsonElement(response.bodyAsText()).jsonObject["ticket"]!!.jsonPrimitive.content
    }

    private suspend fun HttpClient.closeCode(path: String): Short? {
        var code: Short? = null
        webSocket(path) { code = closeReason.await()?.code }
        return code
    }

    @Test
    fun `tickets are only for members, and refused sockets get terminal close codes`() =
        withServer { ws ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = client.newDocument(ana)
            assertEquals(HttpStatusCode.NotFound, client.ticket(ana, "nope").status)
            assertEquals(HttpStatusCode.Forbidden, client.ticket(bo, id).status)
            assertEquals(HttpStatusCode.Unauthorized, client.ticket("bogus", id).status)
            assertEquals(CollabCloseCode.UNAUTHENTICATED, ws.closeCode("/ws/docs/$id"))
            assertEquals(CollabCloseCode.UNAUTHENTICATED, ws.closeCode("/ws/docs/$id?ticket=bogus"))
            // Session tokens no longer open sockets: they must stay out of URLs.
            assertEquals(CollabCloseCode.UNAUTHENTICATED, ws.closeCode("/ws/docs/$id?token=$ana"))
        }

    @Test
    fun `a ticket opens one socket, for its document, once`() =
        withServer { ws ->
            val ana = client.register("ana")
            val id = client.newDocument(ana)
            val other = client.newDocument(ana)
            val path = client.socketPath(ana, id)
            assertEquals(CollabCloseCode.UNAUTHENTICATED, ws.closeCode(path.replace(id, other)), "another document")
            val fresh = client.socketPath(ana, id)
            ws.webSocket(fresh) { handshake() }
            assertEquals(CollabCloseCode.UNAUTHENTICATED, ws.closeCode(fresh), "used")
            val role = Json.parseToJsonElement(client.ticket(ana, id).bodyAsText()).jsonObject["role"]!!.jsonPrimitive.content
            assertEquals("owner", role)
        }

    @Test
    fun `tickets expire after 30 s`() {
        var now = 0L
        val auth = AuthIntents(db.auth, now = { now })
        kotlinx.coroutines.runBlocking {
            val user = db.auth.createUser("ana", ByteArray(44), 0)!!.first
            val ticket = auth.issueTicket(user, "doc")
            now += 31_000
            assertEquals(null, auth.redeemTicket(ticket, "doc"))
        }
    }

    @Test
    fun `a role change applies to an open session at once`() =
        withServer { ws ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = client.newDocument(ana)
            client.share(ana, id, "bo", "viewer")

            ws.webSocket(client.socketPath(bo, id)) {
                handshake()
                // As a viewer, bo's edit is dropped.
                send(Frame.Binary(true, YProtocol.update(u(66))))
                awaitHandled()
                client.share(ana, id, "bo", "editor")
                // The server closes with a code y-websocket reconnects after.
                val code = withTimeout(5_000) { closeReason.await()?.code }
                assertEquals(CollabCloseCode.ROLE_CHANGED, code)
            }
            // The reconnect (with a new ticket) gets the new role: now bo's edit is kept.
            ws.webSocket(client.socketPath(bo, id)) {
                handshake()
                answerStateRequest(YProtocol.EMPTY_UPDATE)
                send(Frame.Binary(true, YProtocol.update(u(1))))
                awaitHandled()
            }
            ws.webSocket(client.socketPath(ana, id)) {
                assertEquals(listOf(listOf<Byte>(1)), handshake().map { it.toList() })
            }
        }

    @Test
    fun `removing a member ends their session for good`() =
        withServer { ws ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = client.newDocument(ana)
            client.share(ana, id, "bo", "editor")
            ws.webSocket(client.socketPath(bo, id)) {
                handshake()
                assertEquals(HttpStatusCode.NoContent, client.delete("/api/docs/$id/members/BO") { bearerAuth(ana) }.status)
                assertEquals(CollabCloseCode.FORBIDDEN, withTimeout(5_000) { closeReason.await()?.code })
            }
            assertEquals(HttpStatusCode.Forbidden, client.ticket(bo, id).status)
        }

    @Test
    fun `deleting a document ends every session until it is restored`() =
        withServer { ws ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = client.newDocument(ana)
            client.share(ana, id, "bo", "editor")
            ws.webSocket(client.socketPath(bo, id)) {
                handshake()
                assertEquals(HttpStatusCode.NoContent, client.delete("/api/docs/$id") { bearerAuth(ana) }.status)
                assertEquals(CollabCloseCode.NOT_FOUND, withTimeout(5_000) { closeReason.await()?.code })
            }
            assertEquals(HttpStatusCode.NotFound, client.ticket(bo, id).status)
            assertEquals(HttpStatusCode.NoContent, client.postJson("/api/docs/$id/restore", "{}", ana).status)
            assertEquals(HttpStatusCode.OK, client.ticket(bo, id).status)
        }

    @Test
    fun `deleting an account closes its documents and its sessions`() =
        withServer { ws ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            val anas = client.newDocument(ana)
            val bos = client.newDocument(bo)
            client.share(ana, anas, "bo", "editor")
            client.share(bo, bos, "ana", "editor")
            ws.webSocket(client.socketPath(bo, anas)) {
                handshake()
                ws.webSocket(client.socketPath(ana, bos)) {
                    handshake()
                    assertEquals(HttpStatusCode.NoContent, client.delete("/api/me") { bearerAuth(ana) }.status)
                    assertEquals(CollabCloseCode.UNAUTHENTICATED, withTimeout(5_000) { closeReason.await()?.code })
                }
                assertEquals(CollabCloseCode.NOT_FOUND, withTimeout(5_000) { closeReason.await()?.code })
            }
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/auth/me") { bearerAuth(ana) }.status)
            assertEquals(HttpStatusCode.NotFound, client.ticket(bo, anas).status, "ana's document went with her")
            assertEquals(HttpStatusCode.OK, client.ticket(bo, bos).status, "bo's stays")
        }

    @Test
    fun `two clients edit together, and a reconnect brings offline edits`() =
        withServer { ws ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = client.newDocument(ana)
            client.share(ana, id, "bo", "editor")

            ws.webSocket(client.socketPath(ana, id)) {
                handshake()
                answerStateRequest(YProtocol.EMPTY_UPDATE)
                send(Frame.Binary(true, YProtocol.update(YjsFixtures.ana1)))
                send(Frame.Binary(true, YProtocol.update(YjsFixtures.ana2)))
                awaitHandled()

                // bo edited offline. It joins, gets ana's edits, and answers with its full state.
                ws.webSocket(client.socketPath(bo, id)) {
                    val replayed = handshake().map { it.toList() }
                    assertEquals(listOf(YjsFixtures.ana1.toList(), YjsFixtures.ana2.toList()), replayed)
                    answerStateRequest(YjsFixtures.boFull)
                }
                // ana receives bo's offline edit (inside its full state).
                assertContentEquals(YjsFixtures.boFull, expect<Message.Update>().update)
                send(Frame.Binary(true, YProtocol.update(YjsFixtures.ana3)))
                awaitHandled()
            }

            // A fresh client gets the compacted log: bo's snapshot, then ana's later edit.
            ws.webSocket(client.socketPath(ana, id)) {
                assertEquals(listOf(YjsFixtures.boFull.toList(), YjsFixtures.ana3.toList()), handshake().map { it.toList() })
            }
        }

    @Test
    fun `viewers can follow along but not write`() =
        withServer { ws ->
            val ana = client.register("ana")
            val cyToken = client.register("cy")
            val id = client.newDocument(ana)
            client.share(ana, id, "cy", "viewer")

            ws.webSocket(client.socketPath(ana, id)) {
                handshake()
                answerStateRequest(YProtocol.EMPTY_UPDATE)
                ws.webSocket(client.socketPath(cyToken, id)) {
                    handshake()
                    send(Frame.Binary(true, YProtocol.update(u(66))))
                    send(Frame.Binary(true, YProtocol.syncStep2(u(67))))
                    awaitHandled()
                }
                send(Frame.Binary(true, YProtocol.update(u(1))))
                awaitHandled()
            }
            ws.webSocket(client.socketPath(ana, id)) {
                assertEquals(listOf(listOf<Byte>(1)), handshake().map { it.toList() })
            }
        }

    @Test
    fun `answers awareness queries`() =
        withServer { ws ->
            val ana = client.register("ana")
            val id = client.newDocument(ana)
            ws.webSocket(client.socketPath(ana, id)) {
                handshake()
                val presence = YProtocol.awareness(listOf(YProtocol.AwarenessEntry(5, 1, """{"user":{"name":"ana"}}""")))
                send(Frame.Binary(true, presence))
                assertEquals(5, expect<Message.Awareness>().entries.single().clientId)
                send(Frame.Binary(true, u(YProtocol.MESSAGE_QUERY_AWARENESS)))
                assertIs<Message.Awareness>(expect<Message.Awareness>())
            }
        }
}
