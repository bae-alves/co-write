package dev.cowrite.server.features.auth

import dev.cowrite.server.FakeDatabase
import dev.cowrite.server.TestKey
import dev.cowrite.server.module
import dev.cowrite.server.testConfig
import dev.cowrite.server.testDependencies
import io.ktor.client.HttpClient
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

suspend fun HttpClient.postJson(
    path: String,
    body: String,
    token: String? = null,
): HttpResponse =
    post(path) {
        contentType(ContentType.Application.Json)
        header(HttpHeaders.Host, "localhost") // as any real HTTP/1.1 client does
        token?.let { bearerAuth(it) }
        setBody(body)
    }

private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

suspend fun HttpClient.challenge(): String = json(post("/api/auth/challenge").bodyAsText())["nonce"]!!.jsonPrimitive.content

/** What the desktop sends to register or sign in. The test client talks to `http://localhost`. */
suspend fun HttpClient.signIn(
    path: String,
    username: String,
    key: TestKey,
    nonce: String? = null,
    origin: String = "http://localhost",
): HttpResponse {
    val n = nonce ?: challenge()
    val body =
        JsonObject(
            mapOf(
                "username" to Json.parseToJsonElement("\"$username\""),
                "publicKey" to kotlinx.serialization.json.JsonPrimitive(key.publicKeyPem),
                "nonce" to kotlinx.serialization.json.JsonPrimitive(n),
                "origin" to kotlinx.serialization.json.JsonPrimitive(origin),
                "signature" to kotlinx.serialization.json.JsonPrimitive(key.signLogin(origin, n)),
            ),
        )
    return postJson(path, body.toString())
}

/** Registers `username` with a fresh key (or `key`) and returns its session token. */
suspend fun HttpClient.register(
    username: String,
    key: TestKey = TestKey(),
): String {
    val response = signIn("/api/auth/register", username, key)
    check(response.status == HttpStatusCode.OK) { response.bodyAsText() }
    return json(response.bodyAsText())["token"]!!.jsonPrimitive.content
}

private fun withServer(
    db: FakeDatabase = FakeDatabase(),
    publicUrl: String? = null,
    block: suspend ApplicationTestBuilder.() -> Unit,
) = testApplication {
    application {
        val base = testDependencies(db)
        module(testConfig, base.copy(auth = AuthIntents(db.auth, publicOrigin = publicUrl)))
    }
    block()
}

class AuthRoutesTest {
    @Test
    fun `registers with a key, then the token identifies the user`() =
        withServer {
            val token = client.register("Ana")
            val me = client.get("/api/auth/me") { bearerAuth(token) }
            assertEquals(HttpStatusCode.OK, me.status)
            assertEquals("""{"username":"ana"}""", me.bodyAsText())
        }

    @Test
    fun `stores only hashes of tokens`() {
        val db = FakeDatabase()
        withServer(db) {
            val token = client.register("ana")
            assertTrue(db.sessions.keys.none { it.contains(token) })
        }
    }

    @Test
    fun `refuses a taken username, case-insensitively, and a key that has an owner`() =
        withServer {
            val key = TestKey()
            client.register("ana", key)
            assertEquals(HttpStatusCode.Conflict, client.signIn("/api/auth/register", "ANA", TestKey()).status)
            val again = client.signIn("/api/auth/register", "bo", key)
            assertEquals(HttpStatusCode.Conflict, again.status)
            assertTrue(again.bodyAsText().contains("Sign in instead"))
        }

    @Test
    fun `validates usernames, keys and bodies`() =
        withServer {
            assertEquals(HttpStatusCode.BadRequest, client.signIn("/api/auth/register", "a", TestKey()).status)
            assertEquals(HttpStatusCode.BadRequest, client.postJson("/api/auth/register", """{"user":1}""").status)
            val notAKey =
                client.postJson(
                    "/api/auth/register",
                    """{"username":"ana","publicKey":"nope","nonce":"${client.challenge()}","origin":"http://localhost","signature":"AA=="}""",
                )
            assertEquals(HttpStatusCode.BadRequest, notAKey.status)
        }

    @Test
    fun `signs in with the account's key only`() =
        withServer {
            val key = TestKey()
            client.register("ana", key)
            client.register("bo")
            assertEquals(HttpStatusCode.OK, client.signIn("/api/auth/login", "ANA", key).status)
            val foreignKey = client.signIn("/api/auth/login", "bo", key)
            assertEquals(HttpStatusCode.Unauthorized, foreignKey.status)
            val unknown = client.signIn("/api/auth/login", "cy", key)
            assertEquals(HttpStatusCode.Unauthorized, unknown.status)
            assertEquals(foreignKey.bodyAsText(), unknown.bodyAsText(), "does not reveal which usernames exist")
        }

    @Test
    fun `a signature only counts with the key it claims`() =
        withServer {
            val key = TestKey()
            client.register("ana", key)
            val nonce = client.challenge()
            val forged =
                client.postJson(
                    "/api/auth/login",
                    """{"username":"ana","publicKey":${Json.encodeToString(key.publicKeyPem)},"nonce":"$nonce",""" +
                        """"origin":"http://localhost","signature":"${TestKey().signLogin("http://localhost", nonce)}"}""",
                )
            assertEquals(HttpStatusCode.Unauthorized, forged.status)
        }

    @Test
    fun `challenges are single-use, unknown ones fail, and they are bound to this server`() =
        withServer {
            val key = TestKey()
            client.register("ana", key)
            val nonce = client.challenge()
            assertEquals(HttpStatusCode.OK, client.signIn("/api/auth/login", "ana", key, nonce).status)
            assertEquals(HttpStatusCode.Unauthorized, client.signIn("/api/auth/login", "ana", key, nonce).status, "reused")
            assertEquals(HttpStatusCode.Unauthorized, client.signIn("/api/auth/login", "ana", key, "made-up").status)
            val foreign = client.signIn("/api/auth/login", "ana", key, origin = "https://other.example")
            assertEquals(HttpStatusCode.Unauthorized, foreign.status)
            assertTrue(foreign.bodyAsText().contains("not for this server"))
        }

    @Test
    fun `with PUBLIC_URL, only signatures for that origin count`() =
        withServer(publicUrl = "https://write.example.org") {
            val key = TestKey()
            // Even though the request arrived with Host: localhost.
            assertEquals(HttpStatusCode.OK, client.signIn("/api/auth/register", "ana", key, origin = "https://write.example.org").status)
            assertEquals(HttpStatusCode.Unauthorized, client.signIn("/api/auth/login", "ana", key).status)
        }

    @Test
    fun `challenges expire after 60 s`() {
        val db = FakeDatabase()
        var now = 1_000L
        val auth = AuthIntents(db.auth, now = { now })
        val key = TestKey()
        runBlocking {
            val nonce = auth.challenge()
            now += 61_000
            val proof = KeyProof(key.publicKeyPem, nonce, "http://localhost", key.signLogin("http://localhost", nonce))
            assertEquals(AuthResult.ChallengeFailed, auth.register("ana", proof, "localhost"))
        }
    }

    @Test
    fun `manages an account's keys, and removing one ends its sessions`() =
        withServer {
            val laptop = TestKey()
            val desktop = TestKey()
            val laptopToken = client.register("ana", laptop)
            val keys = { token: String -> runBlocking { Json.parseToJsonElement(client.get("/api/me/keys") { bearerAuth(token) }.bodyAsText()).jsonArray } }
            assertEquals(1, keys(laptopToken).size)
            assertTrue(keys(laptopToken).single().jsonObject["fingerprint"]!!.jsonPrimitive.content.startsWith("SHA256:"))

            val added = client.postJson("/api/me/keys", """{"publicKey":${Json.encodeToString(desktop.publicKeyPem)}}""", laptopToken)
            assertEquals(HttpStatusCode.Created, added.status)
            val desktopKeyId = json(added.bodyAsText())["id"]!!.jsonPrimitive.long
            val desktopLogin = client.signIn("/api/auth/login", "ana", desktop)
            assertEquals(HttpStatusCode.OK, desktopLogin.status)
            val desktopToken = json(desktopLogin.bodyAsText())["token"]!!.jsonPrimitive.content

            assertEquals(HttpStatusCode.NoContent, client.delete("/api/me/keys/$desktopKeyId") { bearerAuth(laptopToken) }.status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/auth/me") { bearerAuth(desktopToken) }.status, "session ended")
            assertEquals(HttpStatusCode.Unauthorized, client.signIn("/api/auth/login", "ana", desktop).status)
            assertEquals(HttpStatusCode.OK, client.get("/api/auth/me") { bearerAuth(laptopToken) }.status)

            val laptopKeyId = keys(laptopToken).single().jsonObject["id"]!!.jsonPrimitive.long
            assertEquals(HttpStatusCode.Conflict, client.delete("/api/me/keys/$laptopKeyId") { bearerAuth(laptopToken) }.status, "last key")
        }

    @Test
    fun `keys belong to their account`() =
        withServer {
            val ana = client.register("ana")
            val bo = client.register("bo")
            val anasKey = Json.parseToJsonElement(client.get("/api/me/keys") { bearerAuth(ana) }.bodyAsText()).jsonArray.single()
            val id = anasKey.jsonObject["id"]!!.jsonPrimitive.long
            client.postJson("/api/me/keys", """{"publicKey":${Json.encodeToString(TestKey().publicKeyPem)}}""", bo)
            assertEquals(HttpStatusCode.NotFound, client.delete("/api/me/keys/$id") { bearerAuth(bo) }.status)
            assertEquals(HttpStatusCode.NotFound, client.delete("/api/me/keys/x") { bearerAuth(bo) }.status)
            assertEquals(HttpStatusCode.BadRequest, client.postJson("/api/me/keys", """{"publicKey":"nope"}""", bo).status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/me/keys").status)
        }

    @Test
    fun `logout ends the session`() =
        withServer {
            val token = client.register("ana")
            client.post("/api/auth/logout") { bearerAuth(token) }
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/auth/me") { bearerAuth(token) }.status)
        }

    @Test
    fun `rejects missing and bogus tokens`() =
        withServer {
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/auth/me").status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/auth/me") { bearerAuth("nope") }.status)
            val basic = client.get("/api/auth/me") { header(HttpHeaders.Authorization, "Basic YTpi") }
            assertEquals(HttpStatusCode.Unauthorized, basic.status)
        }

    @Test
    fun `expired sessions are rejected`() {
        val db = FakeDatabase()
        var now = 1_000L
        val auth = AuthIntents(db.auth, now = { now })
        val key = TestKey()
        runBlocking {
            val nonce = auth.challenge()
            val proof = KeyProof(key.publicKeyPem, nonce, "http://localhost", key.signLogin("http://localhost", nonce))
            val result = assertIs<AuthResult.SignedIn>(auth.register("ana", proof, "localhost"))
            assertEquals("ana", auth.authenticate(result.token)?.username)
            now += 31L * 24 * 60 * 60 * 1000
            assertNull(auth.authenticate(result.token))
        }
    }
}
