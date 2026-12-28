package dev.cowrite.server.features.oauth

import dev.cowrite.server.RateLimits
import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.AuthResponse
import dev.cowrite.server.features.auth.ErrorResponse
import dev.cowrite.server.features.auth.RemovalResult
import dev.cowrite.server.features.auth.bearerToken
import dev.cowrite.server.features.auth.receiveOrBadRequest
import dev.cowrite.server.features.auth.requireUser
import io.ktor.http.HttpStatusCode
import io.ktor.server.plugins.ratelimit.rateLimit
import io.ktor.server.response.respond
import io.ktor.server.response.respondRedirect
import io.ktor.server.response.respondText
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import kotlinx.serialization.Serializable

@Serializable
data class OAuthTokenRequest(
    val code: String,
    val codeVerifier: String,
)

@Serializable
data class IdentityResponse(
    val id: Long,
    val provider: String,
    val name: String,
    val createdAt: Long,
)

/** The browser legs answer in plain text: a person reads them, in a browser tab. */
fun Route.oauthRoutes(
    intents: OAuthIntents,
    auth: AuthIntents,
) {
    // The sign-in flow itself: the browser's two legs, and the desktop's exchange.
    rateLimit(RateLimits.SIGN_IN) {
        get("/api/oauth/{provider}/start") {
            val params = call.request.queryParameters
            when (val result = intents.start(call.parameters["provider"], params["port"]?.toIntOrNull(), params["code_challenge"])) {
                is StartResult.Redirect -> call.respondRedirect(result.url)
                is StartResult.Invalid -> call.respondText(result.reason, status = HttpStatusCode.BadRequest)
                StartResult.UnknownProvider -> call.respondText("This server offers no such sign-in.", status = HttpStatusCode.NotFound)
            }
        }

        get("/api/oauth/{provider}/callback") {
            val params = call.request.queryParameters
            when (val result = intents.callback(call.parameters["provider"], params["code"], params["state"], params["error"])) {
                is CallbackResult.Redirect -> call.respondRedirect(result.url)
                is CallbackResult.Invalid -> call.respondText(result.reason, status = HttpStatusCode.BadRequest)
            }
        }

        post("/api/oauth/token") {
            val body = call.receiveOrBadRequest<OAuthTokenRequest>() ?: return@post
            // A session links the identity to its account; a bad one must not quietly create another.
            val bearer = call.bearerToken()
            val caller = if (bearer == null) null else call.requireUser(auth) ?: return@post
            when (val result = intents.exchange(body.code, body.codeVerifier, caller)) {
                is ExchangeResult.SignedIn -> call.respond(AuthResponse(result.user.username, result.token))
                is ExchangeResult.Linked -> call.respond(AuthResponse(result.user.username, bearer!!))
                ExchangeResult.Expired -> call.respond(HttpStatusCode.BadRequest, ErrorResponse("This sign-in expired. Try again."))
                ExchangeResult.LinkedElsewhere ->
                    call.respond(HttpStatusCode.Conflict, ErrorResponse("That account already signs in to another co-write account."))
            }
        }
    }

    get("/api/me/identities") {
        val user = call.requireUser(auth) ?: return@get
        call.respond(intents.identities(user).map { IdentityResponse(it.id, it.provider, it.name, it.createdAt) })
    }

    delete("/api/me/identities/{id}") {
        val user = call.requireUser(auth) ?: return@delete
        val id = call.parameters["id"]?.toLongOrNull()
        when (if (id == null) RemovalResult.NOT_FOUND else intents.unlink(user, id)) {
            RemovalResult.REMOVED -> call.respond(HttpStatusCode.NoContent)
            RemovalResult.NOT_FOUND -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No such sign-in."))
            RemovalResult.LAST_SIGN_IN_METHOD ->
                call.respond(HttpStatusCode.Conflict, ErrorResponse("This is your account's last way to sign in."))
        }
    }
}
