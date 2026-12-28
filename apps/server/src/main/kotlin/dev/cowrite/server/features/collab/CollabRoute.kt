package dev.cowrite.server.features.collab

import dev.cowrite.server.RateLimits
import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.ErrorResponse
import dev.cowrite.server.features.auth.receiveOrBadRequest
import dev.cowrite.server.features.auth.requireUser
import dev.cowrite.server.features.documents.Access
import dev.cowrite.server.features.documents.DocumentsIntents
import io.ktor.http.HttpStatusCode
import io.ktor.server.plugins.ratelimit.rateLimit
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.post
import io.ktor.server.websocket.webSocket
import io.ktor.websocket.CloseReason
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readBytes
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.util.concurrent.atomic.AtomicLong

/** Frames queued for one slow client before it is disconnected. */
private const val OUTBOX_CAPACITY = 4096

private val peerIds = AtomicLong()

@Serializable
data class TicketRequest(
    val documentId: String,
)

@Serializable
data class TicketResponse(
    val ticket: String,
    /** The caller's role on the document right now (it may have changed since the list was fetched). */
    val role: String,
)

/**
 * `POST /api/ws-ticket` hands out a single-use ticket for one document; `/ws/docs/{id}?ticket=…`
 * redeems it, checks the caller's role, then hands frames to the room. The session token never
 * appears in a URL. Outgoing frames go through a bounded queue so one slow client never stalls a
 * room. Without accounts (`AUTH=none`) no ticket is needed.
 */
fun Route.collabRoutes(
    collab: CollabIntents,
    documents: DocumentsIntents,
    auth: AuthIntents,
) {
    rateLimit(RateLimits.TICKETS) {
        post("/api/ws-ticket") {
            val user = call.requireUser(auth) ?: return@post
            val body = call.receiveOrBadRequest<TicketRequest>() ?: return@post
            when (val access = documents.access(user, body.documentId)) {
                is Access.Granted -> call.respond(TicketResponse(auth.issueTicket(user, body.documentId), access.role.wire))
                Access.NotFound -> call.respond(HttpStatusCode.NotFound, ErrorResponse("No such document."))
                Access.Forbidden -> call.respond(HttpStatusCode.Forbidden, ErrorResponse("No access."))
            }
        }
    }

    webSocket("/ws/docs/{id}") {
        val documentId = call.parameters["id"].orEmpty()
        val user = auth.redeemTicket(call.request.queryParameters["ticket"], documentId)
        if (user == null) return@webSocket close(CloseReason(CollabCloseCode.UNAUTHENTICATED, "Sign in again."))
        val role =
            when (val access = documents.access(user, documentId)) {
                is Access.Granted -> access.role
                Access.NotFound -> return@webSocket close(CloseReason(CollabCloseCode.NOT_FOUND, "No such document."))
                Access.Forbidden -> return@webSocket close(CloseReason(CollabCloseCode.FORBIDDEN, "No access."))
            }

        val outbox = Channel<ByteArray>(OUTBOX_CAPACITY)
        val writer = launch { for (frame in outbox) send(Frame.Binary(true, frame)) }
        val peer =
            object : Peer {
                override val id = peerIds.incrementAndGet()
                override val userId = user.id

                override fun close(
                    code: Short,
                    reason: String,
                ) {
                    outbox.close()
                    launch { close(CloseReason(code, reason)) }
                }

                override fun send(frame: ByteArray) {
                    if (outbox.trySend(frame).isFailure) {
                        outbox.close()
                        launch { close(CloseReason(CloseReason.Codes.TRY_AGAIN_LATER, "Too slow.")) }
                    }
                }
            }

        collab.join(documentId, peer, role.canWrite)
        try {
            for (frame in incoming) {
                if (frame is Frame.Binary) collab.receive(documentId, peer, frame.readBytes())
            }
        } finally {
            // Runs even when the session is cancelled (e.g. the socket died mid-write), so the
            // room never keeps a dead peer.
            withContext(NonCancellable) { collab.leave(documentId, peer) }
            outbox.close()
            writer.cancel()
        }
    }
}
