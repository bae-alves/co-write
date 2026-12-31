package dev.cowrite.server

import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.authRoutes
import dev.cowrite.server.features.collab.CollabIntents
import dev.cowrite.server.features.collab.collabRoutes
import dev.cowrite.server.features.documents.DocumentsIntents
import dev.cowrite.server.features.documents.documentsRoutes
import dev.cowrite.server.features.health.HealthIntents
import dev.cowrite.server.features.health.healthRoutes
import dev.cowrite.server.features.instance.InstanceResponse
import dev.cowrite.server.features.instance.instanceRoutes
import dev.cowrite.server.features.oauth.OAuthIntents
import dev.cowrite.server.features.oauth.oauthRoutes
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.install
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.cors.routing.CORS
import io.ktor.server.plugins.origin
import io.ktor.server.plugins.ratelimit.RateLimit
import io.ktor.server.plugins.ratelimit.RateLimitName
import io.ktor.server.routing.routing
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.pingPeriod
import io.ktor.server.websocket.timeout
import kotlinx.serialization.json.Json
import kotlin.time.Duration.Companion.seconds

/** Every feature's intents, built once in [main] (or by a test) and handed to the routes. */
data class Dependencies(
    val instance: InstanceResponse,
    val health: HealthIntents,
    val auth: AuthIntents,
    val documents: DocumentsIntents,
    val collab: CollabIntents,
    val oauth: OAuthIntents? = null,
)

/** Per client IP: sign-in steps (challenge, register, login, OAuth), and WebSocket tickets. */
object RateLimits {
    val SIGN_IN = RateLimitName("sign-in")
    val TICKETS = RateLimitName("tickets")
}

/**
 * The client's IP. Behind a reverse proxy (`TRUST_PROXY`), the last `X-Forwarded-For` entry: the
 * one the proxy itself appended; earlier ones are whatever the client claimed.
 */
fun ApplicationCall.clientIp(trustProxy: Boolean): String {
    val forwarded = if (trustProxy) request.headers["X-Forwarded-For"]?.split(',')?.lastOrNull()?.trim() else null
    return forwarded?.takeIf { it.isNotEmpty() } ?: request.origin.remoteHost
}

/** Largest WebSocket frame accepted: a full document state on (re)connect. */
const val MAX_FRAME_BYTES = 32L * 1024 * 1024

fun Application.module(
    config: AppConfig,
    dependencies: Dependencies,
) {
    install(ContentNegotiation) { json(Json { explicitNulls = false }) }
    install(CORS) {
        allowMethod(HttpMethod.Get)
        allowMethod(HttpMethod.Post)
        allowMethod(HttpMethod.Put)
        allowMethod(HttpMethod.Delete)
        allowHeader(HttpHeaders.Authorization)
        allowHeader(HttpHeaders.ContentType)
        config.corsAllowedHosts.forEach { allowHost(it, schemes = listOf("http", "https")) }
        // The packaged desktop app serves its renderer from app://co-write.
        allowHost("co-write", schemes = listOf("app"))
    }
    install(RateLimit) {
        register(RateLimits.SIGN_IN) {
            rateLimiter(limit = config.rateLimit, refillPeriod = 60.seconds)
            requestKey { it.clientIp(config.trustProxy) }
        }
        register(RateLimits.TICKETS) {
            rateLimiter(limit = config.rateLimit * 4, refillPeriod = 60.seconds)
            requestKey { it.clientIp(config.trustProxy) }
        }
    }
    install(WebSockets) {
        pingPeriod = 20.seconds
        timeout = 45.seconds
        maxFrameSize = MAX_FRAME_BYTES
        // Ktor's own queue has no end by default. Then a room's outbox never fills, however slow the client.
        channels { outgoing = bounded(8) }
    }

    routing {
        healthRoutes(dependencies.health)
        instanceRoutes(dependencies.instance)
        // Without accounts the whole /api/auth tree answers 404.
        if (dependencies.auth.accounts) {
            authRoutes(dependencies.auth)
            dependencies.oauth?.let { oauthRoutes(it, dependencies.auth) }
        }
        documentsRoutes(dependencies.documents, dependencies.auth)
        collabRoutes(dependencies.collab, dependencies.documents, dependencies.auth)
    }
}
