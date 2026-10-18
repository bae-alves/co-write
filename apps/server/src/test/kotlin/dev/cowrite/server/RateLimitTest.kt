package dev.cowrite.server

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals

class RateLimitTest {
    private fun withServer(
        trustProxy: Boolean,
        block: suspend ApplicationTestBuilder.() -> Unit,
    ) = testApplication {
        application { module(testConfig.copy(rateLimit = 2, trustProxy = trustProxy), testDependencies()) }
        block()
    }

    private suspend fun HttpClient.challenge(forwardedFor: String? = null) =
        post("/api/auth/challenge") { forwardedFor?.let { header("X-Forwarded-For", it) } }.status

    @Test
    fun `limits sign-in requests per client`() =
        withServer(trustProxy = false) {
            assertEquals(HttpStatusCode.OK, client.challenge())
            assertEquals(HttpStatusCode.OK, client.challenge())
            assertEquals(HttpStatusCode.TooManyRequests, client.challenge())
            // Without TRUST_PROXY a forged header changes nothing.
            assertEquals(HttpStatusCode.TooManyRequests, client.challenge("203.0.113.9"))
            // Other endpoints are not limited.
            assertEquals(HttpStatusCode.OK, client.get("/health").status)
        }

    @Test
    fun `behind a proxy, the client is the address the proxy appended`() =
        withServer(trustProxy = true) {
            repeat(2) { assertEquals(HttpStatusCode.OK, client.challenge("1.1.1.1, 198.51.100.1")) }
            // The client claimed another first hop, but the proxy saw the same address.
            assertEquals(HttpStatusCode.TooManyRequests, client.challenge("9.9.9.9, 198.51.100.1"))
            assertEquals(HttpStatusCode.OK, client.challenge("198.51.100.2"))
        }
}
