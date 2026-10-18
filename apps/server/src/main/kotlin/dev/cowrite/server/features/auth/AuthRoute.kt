package dev.cowrite.server.features.auth

import dev.cowrite.server.RateLimits
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.plugins.ratelimit.rateLimit
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import kotlinx.serialization.Serializable

/** Register or sign in: a username plus proof of holding the key (see [KeyProof]). */
@Serializable
data class AuthRequest(
    val username: String,
    val publicKey: String,
    val nonce: String,
    val origin: String,
    val signature: String,
) {
    fun proof() = KeyProof(publicKey, nonce, origin, signature)
}

@Serializable
data class ChallengeResponse(
    val nonce: String,
)

@Serializable
data class KeyResponse(
    val id: Long,
    val fingerprint: String,
    val createdAt: Long,
)

@Serializable
data class AddKeyRequest(
    val publicKey: String,
)

@Serializable
data class AuthResponse(
    val username: String,
    val token: String,
)

@Serializable
data class MeResponse(
    val username: String,
)

@Serializable
data class ErrorResponse(
    val error: String,
)

fun ApplicationCall.bearerToken(): String? =
    request.headers[HttpHeaders.Authorization]
        ?.takeIf { it.startsWith("Bearer ", ignoreCase = true) }
        ?.substring("Bearer ".length)
        ?.trim()

/** Resolves the caller from the bearer token, or answers 401 and returns null. */
suspend fun ApplicationCall.requireUser(auth: AuthIntents): User? {
    val user = auth.authenticate(bearerToken())
    if (user == null) respond(HttpStatusCode.Unauthorized, ErrorResponse("Sign in first."))
    return user
}

/** Parses the JSON body, or answers 400 and returns null. */
suspend inline fun <reified T : Any> ApplicationCall.receiveOrBadRequest(): T? =
    try {
        receive<T>()
    } catch (e: Exception) {
        respond(HttpStatusCode.BadRequest, ErrorResponse("Malformed request body."))
        null
    }

private suspend fun ApplicationCall.respondAuth(result: AuthResult) =
    when (result) {
        is AuthResult.SignedIn -> respond(HttpStatusCode.OK, AuthResponse(result.user.username, result.token))
        is AuthResult.Invalid -> respond(HttpStatusCode.BadRequest, ErrorResponse(result.reason))
        AuthResult.WrongCredentials ->
            respond(HttpStatusCode.Unauthorized, ErrorResponse("No account with that username uses this key."))
        AuthResult.ChallengeFailed ->
            respond(HttpStatusCode.Unauthorized, ErrorResponse("The sign-in challenge expired or was not for this server. Try again."))
        AuthResult.UsernameTaken -> respond(HttpStatusCode.Conflict, ErrorResponse("That username is taken."))
        AuthResult.KeyTaken -> respond(HttpStatusCode.Conflict, ErrorResponse("This key already belongs to an account. Sign in instead."))
    }

private fun AccountKey.toResponse() = KeyResponse(id, fingerprint, createdAt)

fun Route.authRoutes(intents: AuthIntents) {
    route("/api/auth") {
        rateLimit(RateLimits.SIGN_IN) {
            post("/challenge") {
                call.respond(ChallengeResponse(intents.challenge()))
            }
            post("/register") {
                val body = call.receiveOrBadRequest<AuthRequest>() ?: return@post
                call.respondAuth(intents.register(body.username, body.proof(), call.request.headers[HttpHeaders.Host]))
            }
            post("/login") {
                val body = call.receiveOrBadRequest<AuthRequest>() ?: return@post
                call.respondAuth(intents.login(body.username, body.proof(), call.request.headers[HttpHeaders.Host]))
            }
        }
        post("/logout") {
            call.bearerToken()?.let { intents.logout(it) }
            call.respond(HttpStatusCode.NoContent)
        }
        get("/me") {
            val user = call.requireUser(intents) ?: return@get
            call.respond(MeResponse(user.username))
        }
    }
    delete("/api/me") {
        val user = call.requireUser(intents) ?: return@delete
        intents.deleteAccount(user)
        call.respond(HttpStatusCode.NoContent)
    }
    route("/api/me/keys") {
        get {
            val user = call.requireUser(intents) ?: return@get
            call.respond(intents.keys(user).map { it.toResponse() })
        }
        post {
            val user = call.requireUser(intents) ?: return@post
            val body = call.receiveOrBadRequest<AddKeyRequest>() ?: return@post
            when (val result = intents.addKey(user, body.publicKey)) {
                is AddKeyResult.Added -> call.respond(HttpStatusCode.Created, result.key.toResponse())
                is AddKeyResult.Invalid -> call.respond(HttpStatusCode.BadRequest, ErrorResponse(result.reason))
                AddKeyResult.KeyTaken -> call.respond(HttpStatusCode.Conflict, ErrorResponse("This key already belongs to an account."))
            }
        }
        delete("/{id}") {
            val user = call.requireUser(intents) ?: return@delete
            val id = call.parameters["id"]?.toLongOrNull()
            when (if (id == null) RemovalResult.NOT_FOUND else intents.removeKey(user, id)) {
                RemovalResult.REMOVED -> call.respond(HttpStatusCode.NoContent)
                RemovalResult.NOT_FOUND -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No such key."))
                RemovalResult.LAST_SIGN_IN_METHOD ->
                    call.respond(HttpStatusCode.Conflict, ErrorResponse("This is your account's last way to sign in."))
            }
        }
    }
}
