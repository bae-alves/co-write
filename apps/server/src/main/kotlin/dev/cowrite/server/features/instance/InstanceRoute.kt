package dev.cowrite.server.features.instance

import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import kotlinx.serialization.Serializable

@Serializable
data class ProviderResponse(
    val id: String,
    val name: String,
)

/** What the desktop needs to know before it connects: how people sign in here. */
@Serializable
data class InstanceResponse(
    /** `accounts` or `none`. */
    val auth: String,
    val oauth: List<ProviderResponse>,
)

/** `GET /api/instance`: public, so the desktop can ask before anyone signs in. */
fun Route.instanceRoutes(instance: InstanceResponse) {
    get("/api/instance") { call.respond(instance) }
}
