package dev.cowrite.server.features.oauth

import dev.cowrite.server.FakeDatabase
import dev.cowrite.server.OAuthProviderConfig
import dev.cowrite.server.TestKey
import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.postJson
import dev.cowrite.server.features.auth.register
import dev.cowrite.server.features.instance.InstanceResponse
import dev.cowrite.server.features.instance.ProviderResponse
import dev.cowrite.server.module
import dev.cowrite.server.testConfig
import dev.cowrite.server.testDependencies
import io.ktor.client.HttpClient
import io.ktor.client.request.bearerAuth
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.Url
import io.ktor.http.parseUrlEncodedParameters
import io.ktor.server.application.Application
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import io.ktor.server.netty.NettyApplicationEngine
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.TestInstance
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private const val PUBLIC = "https://write.example.org"
private const val SECRET = "s3cret"

/**
 * The whole OAuth flow, with a fake GitHub and a fake OpenID Connect provider answering over real
 * HTTP, so the provider client is exercised too. The browser's legs are played by the test.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OAuthRoutesTest {
    /** Provider codes the fake providers accept, and who they belong to. */
    private val people = mapOf("gh-ana" to ("42" to "Ana"), "gh-bo" to ("43" to "bo"), "oidc-cy" to ("sub-cy" to "cy"))
    private lateinit var provider: EmbeddedServer<NettyApplicationEngine, NettyApplicationEngine.Configuration>
    private lateinit var fake: String

    private fun Application.fakeProviders() {
        routing {
            // GitHub and the OIDC provider share token handling: a form post with the client secret.
            post("/token") {
                val form = call.receiveText().parseUrlEncodedParameters()
                val ok = form["client_secret"] == SECRET && form["code"] in people && form["redirect_uri"]!!.startsWith(PUBLIC)
                val body = if (ok) """{"access_token":"at-${form["code"]}"}""" else """{"error":"bad_verification_code"}"""
                call.respondText(body, io.ktor.http.ContentType.Application.Json)
            }
            get("/user") {
                val (id, login) = people.getValue(call.request.headers[HttpHeaders.Authorization]!!.removePrefix("Bearer at-"))
                call.respondText("""{"id":$id,"login":"$login"}""", io.ktor.http.ContentType.Application.Json)
            }
            get("/.well-known/openid-configuration") {
                val endpoints = """"authorization_endpoint":"$fake/authorize","token_endpoint":"$fake/token","userinfo_endpoint":"$fake/userinfo""""
                call.respondText("{$endpoints}", io.ktor.http.ContentType.Application.Json)
            }
            get("/userinfo") {
                val (sub, name) = people.getValue(call.request.headers[HttpHeaders.Authorization]!!.removePrefix("Bearer at-"))
                call.respondText("""{"sub":"$sub","preferred_username":"$name"}""", io.ktor.http.ContentType.Application.Json)
            }
        }
    }

    @BeforeAll
    fun startProvider() {
        provider = embeddedServer(Netty, port = 0, host = "127.0.0.1") { fakeProviders() }.start()
        fake = "http://127.0.0.1:${runBlocking { provider.engine.resolvedConnectors().first().port }}"
    }

    @AfterAll
    fun stopProvider() = provider.stop()

    private fun withServer(
        db: FakeDatabase = FakeDatabase(),
        publicOrigin: String? = PUBLIC,
        block: suspend ApplicationTestBuilder.(HttpClient) -> Unit,
    ) = testApplication {
        val configs =
            listOf(
                OAuthProviderConfig("github", "GitHub", "gh-client", SECRET),
                OAuthProviderConfig("oidc", "Keycloak", "oidc-client", SECRET, issuer = fake),
            )
        val providers = HttpOAuthProvidersRepository(OAuthEndpoints("$fake/authorize", "$fake/token", "$fake/user"))
        application {
            val base = testDependencies(db)
            val oauth = OAuthIntents(db.oauth, providers, base.auth, configs, publicOrigin)
            val instance = InstanceResponse("accounts", oauth.available.map { ProviderResponse(it.id, it.name) })
            module(testConfig, base.copy(instance = instance, oauth = oauth))
        }
        block(createClient { followRedirects = false })
    }

    private val verifier = "v".repeat(43)

    /** Plays the browser: start → provider → callback → the desktop's loopback port. Returns the one-time code. */
    private suspend fun HttpClient.browse(
        providerId: String,
        providerCode: String,
        codeVerifier: String = verifier,
    ): String {
        val start = get("/api/oauth/$providerId/start?port=5555&code_challenge=${OAuthIntents.s256(codeVerifier)}")
        assertEquals(HttpStatusCode.Found, start.status, start.bodyAsText())
        val authorize = Url(start.headers[HttpHeaders.Location]!!)
        assertTrue(authorize.toString().startsWith("$fake/authorize?"))
        assertEquals("$PUBLIC/api/oauth/$providerId/callback", authorize.parameters["redirect_uri"])
        val state = authorize.parameters["state"]!!
        val back = get("/api/oauth/$providerId/callback?code=$providerCode&state=$state")
        assertEquals(HttpStatusCode.Found, back.status, back.bodyAsText())
        val desktop = Url(back.headers[HttpHeaders.Location]!!)
        assertEquals("127.0.0.1", desktop.host)
        assertEquals(5555, desktop.port)
        return desktop.parameters["code"] ?: error("no code: $desktop")
    }

    private suspend fun HttpClient.redeem(
        code: String,
        codeVerifier: String = verifier,
        token: String? = null,
    ): HttpResponse = postJson("/api/oauth/token", """{"code":"$code","codeVerifier":"$codeVerifier"}""", token)

    private fun json(text: String) = Json.parseToJsonElement(text).jsonObject

    private suspend fun HttpResponse.token() = json(bodyAsText())["token"]!!.jsonPrimitive.content

    @Test
    fun `offers the configured providers, and none without PUBLIC_URL`() {
        withServer { client ->
            assertEquals(
                """{"auth":"accounts","oauth":[{"id":"github","name":"GitHub"},{"id":"oidc","name":"Keycloak"}]}""",
                client.get("/api/instance").bodyAsText(),
            )
        }
        withServer(publicOrigin = null) { client ->
            assertEquals("""{"auth":"accounts","oauth":[]}""", client.get("/api/instance").bodyAsText())
            assertEquals(HttpStatusCode.NotFound, client.get("/api/oauth/github/start?port=5555&code_challenge=${OAuthIntents.s256(verifier)}").status)
        }
    }

    @Test
    fun `first sign-in creates an account, the next one signs in to it`() =
        withServer { client ->
            val first = client.redeem(client.browse("github", "gh-ana"))
            assertEquals(HttpStatusCode.OK, first.status, first.bodyAsText())
            assertEquals("ana", json(first.bodyAsText())["username"]!!.jsonPrimitive.content)
            val again = client.redeem(client.browse("github", "gh-ana"))
            assertEquals("ana", json(again.bodyAsText())["username"]!!.jsonPrimitive.content)
            val me = client.get("/api/auth/me") { bearerAuth(again.token()) }
            assertEquals("""{"username":"ana"}""", me.bodyAsText())
        }

    @Test
    fun `works with a generic OpenID Connect provider`() =
        withServer { client ->
            val response = client.redeem(client.browse("oidc", "oidc-cy"))
            assertEquals("cy", json(response.bodyAsText())["username"]!!.jsonPrimitive.content)
        }

    @Test
    fun `a taken username gets a number`() =
        withServer { client ->
            client.register("ana")
            val response = client.redeem(client.browse("github", "gh-ana"))
            assertEquals("ana-2", json(response.bodyAsText())["username"]!!.jsonPrimitive.content)
        }

    @Test
    fun `refuses a verifier that does not match, and codes are single-use`() =
        withServer { client ->
            val code = client.browse("github", "gh-ana")
            assertEquals(HttpStatusCode.BadRequest, client.redeem(code, codeVerifier = "w".repeat(43)).status, "PKCE mismatch")
            assertEquals(HttpStatusCode.BadRequest, client.redeem(code).status, "the failed attempt used it up")
            val fresh = client.browse("github", "gh-ana")
            assertEquals(HttpStatusCode.OK, client.redeem(fresh).status)
            assertEquals(HttpStatusCode.BadRequest, client.redeem(fresh).status, "reused")
        }

    @Test
    fun `the browser legs refuse bad input and pass provider errors to the desktop`() =
        withServer { client ->
            assertEquals(HttpStatusCode.BadRequest, client.get("/api/oauth/github/start?port=80&code_challenge=x").status)
            assertEquals(HttpStatusCode.BadRequest, client.get("/api/oauth/github/start?port=5555").status)
            assertEquals(HttpStatusCode.NotFound, client.get("/api/oauth/gitlab/start?port=5555&code_challenge=${OAuthIntents.s256(verifier)}").status)
            assertEquals(HttpStatusCode.BadRequest, client.get("/api/oauth/github/callback?code=x&state=forged").status)

            val start = client.get("/api/oauth/github/start?port=5555&code_challenge=${OAuthIntents.s256(verifier)}")
            val state = Url(start.headers[HttpHeaders.Location]!!).parameters["state"]!!
            val refused = client.get("/api/oauth/github/callback?code=not-a-real-code&state=$state")
            val desktop = Url(refused.headers[HttpHeaders.Location]!!)
            assertEquals(5555, desktop.port)
            assertTrue(desktop.parameters["error"]!!.isNotBlank())
            assertEquals(HttpStatusCode.BadRequest, client.get("/api/oauth/github/callback?code=gh-ana&state=$state").status, "state used")
        }

    @Test
    fun `signed in, it links the identity, and keys and identities both count as ways in`() =
        withServer { client ->
            val key = TestKey()
            val ana = client.register("ana", key)
            val linked = client.redeem(client.browse("github", "gh-ana"), token = ana)
            assertEquals(HttpStatusCode.OK, linked.status, linked.bodyAsText())
            assertEquals(ana, linked.token(), "the session stays the same")

            // The GitHub sign-in now opens the same account.
            val viaGitHub = client.redeem(client.browse("github", "gh-ana"))
            assertEquals("ana", json(viaGitHub.bodyAsText())["username"]!!.jsonPrimitive.content)

            // With an identity linked, the account's only key may go...
            val keyId = Json.parseToJsonElement(client.get("/api/me/keys") { bearerAuth(ana) }.bodyAsText()).jsonArray.single().jsonObject["id"]!!.jsonPrimitive.long
            assertEquals(HttpStatusCode.NoContent, client.delete("/api/me/keys/$keyId") { bearerAuth(viaGitHub.token()) }.status)
            // ...but then the identity is the last way in.
            val identities = Json.parseToJsonElement(client.get("/api/me/identities") { bearerAuth(viaGitHub.token()) }.bodyAsText()).jsonArray
            val identity = identities.single().jsonObject
            assertEquals("github", identity["provider"]!!.jsonPrimitive.content)
            assertEquals("Ana", identity["name"]!!.jsonPrimitive.content)
            val id = identity["id"]!!.jsonPrimitive.long
            assertEquals(HttpStatusCode.Conflict, client.delete("/api/me/identities/$id") { bearerAuth(viaGitHub.token()) }.status)
        }

    @Test
    fun `unlinking ends the sessions the identity started`() =
        withServer { client ->
            val ana = client.register("ana")
            client.redeem(client.browse("github", "gh-ana"), token = ana)
            val viaGitHub = client.redeem(client.browse("github", "gh-ana")).token()
            val id = Json.parseToJsonElement(client.get("/api/me/identities") { bearerAuth(ana) }.bodyAsText()).jsonArray.single().jsonObject["id"]!!.jsonPrimitive.long
            assertEquals(HttpStatusCode.NoContent, client.delete("/api/me/identities/$id") { bearerAuth(ana) }.status)
            assertEquals(HttpStatusCode.Unauthorized, client.get("/api/auth/me") { bearerAuth(viaGitHub) }.status)
            assertEquals(HttpStatusCode.OK, client.get("/api/auth/me") { bearerAuth(ana) }.status)
        }

    @Test
    fun `an identity links to one account only, and a bad session never creates one`() =
        withServer { client ->
            val ana = client.register("ana")
            val bo = client.register("bo")
            client.redeem(client.browse("github", "gh-ana"), token = ana)
            assertEquals(HttpStatusCode.Conflict, client.redeem(client.browse("github", "gh-ana"), token = bo).status)
            assertEquals(HttpStatusCode.Unauthorized, client.redeem(client.browse("github", "gh-bo"), token = "bogus").status)
        }

    @Test
    fun `one-time codes expire after 60 s`() {
        val db = FakeDatabase()
        var now = 0L
        val auth = AuthIntents(db.auth, now = { now })
        val providers =
            object : OAuthProvidersRepository {
                override suspend fun authorizeUrl(
                    provider: OAuthProviderConfig,
                    redirectUri: String,
                    state: String,
                ) = "https://provider.example/?state=$state"

                override suspend fun identity(
                    provider: OAuthProviderConfig,
                    redirectUri: String,
                    code: String,
                ) = ProviderIdentity("1", "ana")
            }
        val intents = OAuthIntents(db.oauth, providers, auth, listOf(OAuthProviderConfig("github", "GitHub", "id", "s")), PUBLIC, now = { now })
        runBlocking {
            val start = intents.start("github", 5555, OAuthIntents.s256(verifier)) as StartResult.Redirect
            val state = Url(start.url).parameters["state"]
            val back = intents.callback("github", "c", state, null) as CallbackResult.Redirect
            now += 61_000
            assertEquals(ExchangeResult.Expired, intents.exchange(Url(back.url).parameters["code"]!!, verifier, null))
        }
    }
}
