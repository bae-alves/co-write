package dev.cowrite.server.features.documents

import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.ErrorResponse
import dev.cowrite.server.features.auth.receiveOrBadRequest
import dev.cowrite.server.features.auth.requireUser
import io.ktor.http.HttpStatusCode
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.delete
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.put
import io.ktor.server.routing.route
import kotlinx.serialization.Serializable

@Serializable
data class DocumentResponse(
    val id: String,
    val title: String,
    val owner: String?,
    val role: String,
    val updatedAt: Long,
    /** Only for documents in the trash. */
    val deletedAt: Long? = null,
)

@Serializable
data class CreateDocumentRequest(
    val title: String,
)

@Serializable
data class MemberRequest(
    val username: String,
    val role: String,
)

private fun Document.toResponse() = DocumentResponse(id, title, owner, role.wire, updatedAt, deletedAt)

fun Route.documentsRoutes(
    intents: DocumentsIntents,
    auth: AuthIntents,
) {
    route("/api/docs") {
        get {
            val user = call.requireUser(auth) ?: return@get
            call.respond(intents.list(user).map { it.toResponse() })
        }
        post {
            val user = call.requireUser(auth) ?: return@post
            val body = call.receiveOrBadRequest<CreateDocumentRequest>() ?: return@post
            when (val result = intents.create(user, body.title)) {
                is CreateResult.Created -> call.respond(HttpStatusCode.Created, result.document.toResponse())
                is CreateResult.Invalid -> call.respond(HttpStatusCode.BadRequest, ErrorResponse(result.reason))
            }
        }
        get("/trash") {
            val user = call.requireUser(auth) ?: return@get
            call.respond(intents.trashed(user).map { it.toResponse() })
        }
        delete("/{id}") {
            val user = call.requireUser(auth) ?: return@delete
            when (intents.trash(user, call.parameters["id"].orEmpty())) {
                TrashResult.Done -> call.respond(HttpStatusCode.NoContent)
                TrashResult.NotFound -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No such document."))
                TrashResult.Forbidden -> call.respond(HttpStatusCode.Forbidden, ErrorResponse("Only the owner can delete this document."))
            }
        }
        post("/{id}/restore") {
            val user = call.requireUser(auth) ?: return@post
            when (intents.restore(user, call.parameters["id"].orEmpty())) {
                TrashResult.Done -> call.respond(HttpStatusCode.NoContent)
                TrashResult.NotFound, TrashResult.Forbidden ->
                    call.respond(HttpStatusCode.NotFound, ErrorResponse("That document is not in your trash any more."))
            }
        }
        // Without accounts there is nobody to invite: the route does not exist (404).
        if (auth.accounts) {
            put("/{id}/members") {
                val user = call.requireUser(auth) ?: return@put
                val body = call.receiveOrBadRequest<MemberRequest>() ?: return@put
                val id = call.parameters["id"].orEmpty()
                when (val result = intents.invite(user, id, body.username, body.role)) {
                    InviteResult.Done -> call.respond(HttpStatusCode.NoContent)
                    InviteResult.NotFound -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No such document."))
                    InviteResult.Forbidden ->
                        call.respond(HttpStatusCode.Forbidden, ErrorResponse("Only the owner can share this document."))
                    InviteResult.UnknownUser -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No user with that name."))
                    is InviteResult.Invalid -> call.respond(HttpStatusCode.BadRequest, ErrorResponse(result.reason))
                }
            }
            delete("/{id}/members/{username}") {
                val user = call.requireUser(auth) ?: return@delete
                val id = call.parameters["id"].orEmpty()
                when (val result = intents.removeMember(user, id, call.parameters["username"].orEmpty())) {
                    InviteResult.Done -> call.respond(HttpStatusCode.NoContent)
                    InviteResult.NotFound -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No such document."))
                    InviteResult.Forbidden ->
                        call.respond(HttpStatusCode.Forbidden, ErrorResponse("Only the owner can share this document."))
                    InviteResult.UnknownUser -> call.respond(HttpStatusCode.NotFound, ErrorResponse("That user has no access."))
                    is InviteResult.Invalid -> call.respond(HttpStatusCode.BadRequest, ErrorResponse(result.reason))
                }
            }
        }
    }
}
