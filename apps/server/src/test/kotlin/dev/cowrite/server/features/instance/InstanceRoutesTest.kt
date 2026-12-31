package dev.cowrite.server.features.instance

import dev.cowrite.server.AppConfig
import dev.cowrite.server.features.auth.postJson
import dev.cowrite.server.features.collab.CollabCloseCode
import dev.cowrite.server.kit.YProtocol
import dev.cowrite.server.module
import dev.cowrite.server.testConfig
import dev.cowrite.server.testDependencies
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocket
import io.ktor.client.request.get
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import io.ktor.websocket.Frame
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class InstanceRoutesTest {
    private fun withServer(
        accounts: Boolean,
        block: suspend ApplicationTestBuilder.() -> Unit,
    ) = testApplication {
        application { module(testConfig, testDependencies(accounts = accounts)) }
        block()
    }

    @Test
    fun `reads AUTH from the environment, accounts by default`() {
        assertTrue(AppConfig.fromEnv(emptyMap()).accounts)
        assertFalse(AppConfig.fromEnv(mapOf("AUTH" to " None ")).accounts)
        assertTrue(AppConfig.fromEnv(mapOf("AUTH" to "accounts")).accounts)
        assertFailsWith<IllegalArgumentException> { AppConfig.fromEnv(mapOf("AUTH" to "nobody")) }
    }

    @Test
    fun `tells the desktop how people sign in`() {
        withServer(accounts = true) {
            assertEquals("""{"auth":"accounts","oauth":[]}""", client.get("/api/instance").bodyAsText())
        }
        withServer(accounts = false) {
            assertEquals("""{"auth":"none","oauth":[]}""", client.get("/api/instance").bodyAsText())
        }
    }

    @Test
    fun `without accounts, everyone lists, creates and edits every document`() =
        withServer(accounts = false) {
            val created = client.postJson("/api/docs", """{"title":"Notes"}""")
            assertEquals(HttpStatusCode.Created, created.status)
            val doc = Json.parseToJsonElement(created.bodyAsText()).jsonObject
            assertEquals("editor", doc["role"]!!.jsonPrimitive.content)
            assertNull(doc["owner"], "nobody owns it")
            val id = doc["id"]!!.jsonPrimitive.content

            val list = Json.parseToJsonElement(client.get("/api/docs").bodyAsText()).jsonArray
            assertEquals(listOf(id), list.map { it.jsonObject["id"]!!.jsonPrimitive.content })

            val ws = createClient { install(WebSockets) }
            var closed: Short? = 0
            ws.webSocket("/ws/docs/$id") {
                send(Frame.Binary(true, YProtocol.syncStep1(YProtocol.EMPTY_STATE_VECTOR)))
                incoming.receive() // the replay's sync step 2: the room let us in
                closed = null
            }
            assertNull(closed)
            ws.webSocket("/ws/docs/nope") { closed = closeReason.await()?.code }
            assertEquals(CollabCloseCode.NOT_FOUND, closed)
        }

    @Test
    fun `without accounts, who asks for a ticket gets one all the same`() =
        withServer(accounts = false) {
            val doc = Json.parseToJsonElement(client.postJson("/api/docs", """{"title":"Notes"}""").bodyAsText()).jsonObject
            val response = client.postJson("/api/ws-ticket", """{"documentId":"${doc["id"]!!.jsonPrimitive.content}"}""")
            assertEquals(HttpStatusCode.OK, response.status)
            assertEquals("editor", Json.parseToJsonElement(response.bodyAsText()).jsonObject["role"]!!.jsonPrimitive.content)
        }

    @Test
    fun `without accounts, account routes do not exist`() =
        withServer(accounts = false) {
            val register = client.postJson("/api/auth/register", """{"username":"ana","password":"password1"}""")
            assertEquals(HttpStatusCode.NotFound, register.status)
            assertEquals(HttpStatusCode.NotFound, client.get("/api/auth/me").status)
            val invite =
                client.put("/api/docs/x/members") {
                    contentType(ContentType.Application.Json)
                    setBody("""{"username":"bo","role":"editor"}""")
                }
            assertEquals(HttpStatusCode.NotFound, invite.status)
        }
}
