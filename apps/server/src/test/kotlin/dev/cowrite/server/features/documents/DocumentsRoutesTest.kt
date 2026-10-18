package dev.cowrite.server.features.documents

import dev.cowrite.server.features.auth.postJson
import dev.cowrite.server.features.auth.register
import dev.cowrite.server.module
import dev.cowrite.server.testConfig
import dev.cowrite.server.testDependencies
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DocumentsRoutesTest {
    private fun json(text: String) = Json.parseToJsonElement(text)

    private fun withServer(block: suspend io.ktor.server.testing.ApplicationTestBuilder.() -> Unit) =
        testApplication {
            application { module(testConfig, testDependencies()) }
            block()
        }

    private suspend fun io.ktor.client.HttpClient.invite(
        token: String,
        id: String,
        body: String,
    ) = put("/api/docs/$id/members") {
        bearerAuth(token)
        contentType(ContentType.Application.Json)
        setBody(body)
    }

    @Test
    fun `needs a session`() =
        withServer {
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/docs").status)
        }

    @Test
    fun `creates a document owned by the caller and lists it`() =
        withServer {
            val ana = client.register("ana")
            val created = client.postJson("/api/docs", """{"title":"  Plan  "}""", ana)
            assertEquals(HttpStatusCode.Created, created.status)
            val doc = json(created.bodyAsText()).jsonObject
            assertEquals("Plan", doc["title"]!!.jsonPrimitive.content)
            assertEquals("owner", doc["role"]!!.jsonPrimitive.content)
            assertTrue(Regex("^[A-Za-z0-9_-]{22}$").matches(doc["id"]!!.jsonPrimitive.content))

            val list = json(client.get("/api/docs") { bearerAuth(ana) }.bodyAsText()).jsonArray
            assertEquals(1, list.size)
        }

    @Test
    fun `rejects empty titles`() =
        withServer {
            val ana = client.register("ana")
            assertEquals(HttpStatusCode.BadRequest, client.postJson("/api/docs", """{"title":" "}""", ana).status)
        }

    @Test
    fun `others do not see a document until invited`() =
        withServer {
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = json(client.postJson("/api/docs", """{"title":"Plan"}""", ana).bodyAsText()).jsonObject["id"]!!.jsonPrimitive.content
            assertEquals("[]", client.get("/api/docs") { bearerAuth(bo) }.bodyAsText())

            assertEquals(HttpStatusCode.NoContent, client.invite(ana, id, """{"username":"BO","role":"viewer"}""").status)
            val shared = json(client.get("/api/docs") { bearerAuth(bo) }.bodyAsText()).jsonArray.single().jsonObject
            assertEquals("viewer", shared["role"]!!.jsonPrimitive.content)
            assertEquals("ana", shared["owner"]!!.jsonPrimitive.content)

            assertEquals(HttpStatusCode.NoContent, client.invite(ana, id, """{"username":"bo","role":"editor"}""").status)
            val upgraded = json(client.get("/api/docs") { bearerAuth(bo) }.bodyAsText()).jsonArray.single().jsonObject
            assertEquals("editor", upgraded["role"]!!.jsonPrimitive.content)
        }

    @Test
    fun `only the owner can invite`() =
        withServer {
            val ana = client.register("ana")
            val bo = client.register("bo")
            client.register("cy")
            val id = json(client.postJson("/api/docs", """{"title":"Plan"}""", ana).bodyAsText()).jsonObject["id"]!!.jsonPrimitive.content

            // Not a member: the document might as well not exist.
            assertEquals(HttpStatusCode.NotFound, client.invite(bo, id, """{"username":"cy","role":"editor"}""").status)
            client.invite(ana, id, """{"username":"bo","role":"editor"}""")
            assertEquals(HttpStatusCode.Forbidden, client.invite(bo, id, """{"username":"cy","role":"editor"}""").status)

            assertEquals(HttpStatusCode.BadRequest, client.invite(ana, id, """{"username":"cy","role":"admin"}""").status)
            assertEquals(HttpStatusCode.BadRequest, client.invite(ana, id, """{"username":"ana","role":"viewer"}""").status)
            assertEquals(HttpStatusCode.NotFound, client.invite(ana, id, """{"username":"nobody","role":"viewer"}""").status)
            assertEquals(HttpStatusCode.NotFound, client.invite(ana, "missing", """{"username":"cy","role":"viewer"}""").status)
        }

    private fun roleOf(
        list: String,
        id: String,
    ) = json(list).jsonArray.single { it.jsonObject["id"]!!.jsonPrimitive.content == id }.jsonObject["role"]!!.jsonPrimitive.content

    @Test
    fun `the owner can hand the document over and stays as an editor`() =
        withServer {
            val ana = client.register("ana")
            val cy = client.register("cy")
            val id = json(client.postJson("/api/docs", """{"title":"Plan"}""", ana).bodyAsText()).jsonObject["id"]!!.jsonPrimitive.content
            assertEquals(HttpStatusCode.NoContent, client.invite(ana, id, """{"username":"cy","role":"owner"}""").status)
            assertEquals("editor", roleOf(client.get("/api/docs") { bearerAuth(ana) }.bodyAsText(), id))
            val cys = client.get("/api/docs") { bearerAuth(cy) }.bodyAsText()
            assertEquals("owner", roleOf(cys, id))
            assertEquals("cy", json(cys).jsonArray.single().jsonObject["owner"]!!.jsonPrimitive.content)
            // ana is no longer the owner: she can't invite any more.
            assertEquals(HttpStatusCode.Forbidden, client.invite(ana, id, """{"username":"cy","role":"viewer"}""").status)
        }

    @Test
    fun `the owner can take someone's access away`() =
        withServer {
            val ana = client.register("ana")
            val bo = client.register("bo")
            client.register("cy")
            val id = json(client.postJson("/api/docs", """{"title":"Plan"}""", ana).bodyAsText()).jsonObject["id"]!!.jsonPrimitive.content
            client.invite(ana, id, """{"username":"bo","role":"editor"}""")
            assertEquals(HttpStatusCode.Forbidden, client.delete("/api/docs/$id/members/ana") { bearerAuth(bo) }.status)
            assertEquals(HttpStatusCode.BadRequest, client.delete("/api/docs/$id/members/ana") { bearerAuth(ana) }.status)
            assertEquals(HttpStatusCode.NotFound, client.delete("/api/docs/$id/members/cy") { bearerAuth(ana) }.status)
            assertEquals(HttpStatusCode.NoContent, client.delete("/api/docs/$id/members/bo") { bearerAuth(ana) }.status)
            assertEquals("[]", client.get("/api/docs") { bearerAuth(bo) }.bodyAsText())
        }

    private suspend fun io.ktor.client.HttpClient.trash(token: String) =
        json(get("/api/docs/trash") { bearerAuth(token) }.bodyAsText()).jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content }

    @Test
    fun `only the owner can delete, and only they can restore it from their trash`() =
        withServer {
            val ana = client.register("ana")
            val bo = client.register("bo")
            val id = json(client.postJson("/api/docs", """{"title":"Plan"}""", ana).bodyAsText()).jsonObject["id"]!!.jsonPrimitive.content
            client.invite(ana, id, """{"username":"bo","role":"editor"}""")
            assertEquals(HttpStatusCode.Forbidden, client.delete("/api/docs/$id") { bearerAuth(bo) }.status)
            assertEquals(HttpStatusCode.NotFound, client.delete("/api/docs/missing") { bearerAuth(ana) }.status)

            assertEquals(HttpStatusCode.NoContent, client.delete("/api/docs/$id") { bearerAuth(ana) }.status)
            assertEquals("[]", client.get("/api/docs") { bearerAuth(ana) }.bodyAsText())
            assertEquals("[]", client.get("/api/docs") { bearerAuth(bo) }.bodyAsText())
            // In the trash, it is as gone as a missing document: no sharing, no second delete.
            assertEquals(HttpStatusCode.NotFound, client.invite(ana, id, """{"username":"bo","role":"viewer"}""").status)
            assertEquals(HttpStatusCode.NotFound, client.delete("/api/docs/$id") { bearerAuth(ana) }.status)

            assertEquals(listOf(id), client.trash(ana))
            val trashed = json(client.get("/api/docs/trash") { bearerAuth(ana) }.bodyAsText()).jsonArray.single().jsonObject
            assertTrue(trashed["deletedAt"]!!.jsonPrimitive.content.toLong() > 0)
            assertEquals(emptyList(), client.trash(bo))
            assertEquals(HttpStatusCode.NotFound, client.postJson("/api/docs/$id/restore", "{}", bo).status)

            assertEquals(HttpStatusCode.NoContent, client.postJson("/api/docs/$id/restore", "{}", ana).status)
            assertEquals(HttpStatusCode.NotFound, client.postJson("/api/docs/$id/restore", "{}", ana).status)
            assertEquals(emptyList(), client.trash(ana))
            assertEquals("editor", roleOf(client.get("/api/docs") { bearerAuth(bo) }.bodyAsText(), id), "members come back with it")
        }

    @Test
    fun `without accounts anyone can delete and restore`() =
        testApplication {
            application { module(testConfig, testDependencies(accounts = false)) }
            val id = json(client.postJson("/api/docs", """{"title":"Plan"}""").bodyAsText()).jsonObject["id"]!!.jsonPrimitive.content
            assertEquals(HttpStatusCode.NoContent, client.delete("/api/docs/$id").status)
            assertEquals("[]", client.get("/api/docs").bodyAsText())
            val trashed = json(client.get("/api/docs/trash").bodyAsText()).jsonArray.single().jsonObject
            assertEquals(id, trashed["id"]!!.jsonPrimitive.content)
            assertEquals(HttpStatusCode.NoContent, client.postJson("/api/docs/$id/restore", "{}").status)
            assertEquals(id, json(client.get("/api/docs").bodyAsText()).jsonArray.single().jsonObject["id"]!!.jsonPrimitive.content)
        }
}
