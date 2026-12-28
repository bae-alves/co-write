package dev.cowrite.server.features.documents

import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.User
import dev.cowrite.server.features.collab.CollabCloseCode
import dev.cowrite.server.features.collab.CollabIntents
import dev.cowrite.server.kit.Secrets

/**
 * Document identity and permissions. Knows nothing about content; that is the collab feature.
 * Without accounts ([accounts] false, `AUTH=none`) documents have no owner and everyone edits all of them.
 */
class DocumentsIntents(
    private val repository: DocumentsRepository,
    private val accounts: Boolean = true,
    /** Rooms whose connections must learn about role changes. */
    private val collab: CollabIntents? = null,
    private val now: () -> Long = System::currentTimeMillis,
    private val newId: () -> String = { Secrets.randomId(16) },
) {
    companion object {
        const val MAX_TITLE = 200

        /** How long a deleted document can be restored. Mirrors `TRASH_DAYS` in @co-write/shared. */
        const val TRASH_DAYS = 30
        private const val TRASH_MILLIS = TRASH_DAYS * 24L * 60 * 60 * 1000
        private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")
    }

    /** Purging happens on the way, like expired tickets: whenever someone looks at a list. */
    private suspend fun purge() = repository.purgeTrash(now() - TRASH_MILLIS)

    suspend fun list(user: User): List<Document> {
        purge()
        return if (accounts) repository.listFor(user.id) else repository.listAll()
    }

    suspend fun create(
        user: User,
        rawTitle: String,
    ): CreateResult {
        val title = rawTitle.trim()
        if (title.isEmpty() || title.length > MAX_TITLE) {
            return CreateResult.Invalid("Titles are 1–$MAX_TITLE characters.")
        }
        val document = repository.create(newId(), title, user.id.takeIf { accounts }, now())
        return CreateResult.Created(document)
    }

    /** Members get their role; everyone else is told the document does not exist or is not theirs. */
    suspend fun access(
        user: User,
        documentId: String,
    ): Access {
        if (!ID.matches(documentId)) return Access.NotFound
        if (!accounts) return if (repository.exists(documentId)) Access.Granted(Role.EDITOR) else Access.NotFound
        repository.roleOf(documentId, user.id)?.let { return Access.Granted(it) }
        return if (repository.exists(documentId)) Access.Forbidden else Access.NotFound
    }

    /** The caller's own role, if they may manage the document's members (they own it). */
    private suspend fun ownerCheck(
        user: User,
        documentId: String,
    ): InviteResult? =
        when (val access = access(user, documentId)) {
            Access.NotFound, Access.Forbidden -> InviteResult.NotFound
            is Access.Granted -> if (access.role != Role.OWNER) InviteResult.Forbidden else null
        }

    /** Connections of `userId` in the document reconnect, and so pick up their new role. */
    private suspend fun roleChanged(
        documentId: String,
        userId: Long,
    ) = collab?.revoke(documentId, userId, CollabCloseCode.ROLE_CHANGED, "Your role changed.")

    /**
     * Only the owner may add members or change their roles. Making someone the owner hands the
     * document over: the previous owner stays as an editor.
     */
    suspend fun invite(
        user: User,
        documentId: String,
        rawUsername: String,
        roleName: String,
    ): InviteResult {
        if (!accounts) return InviteResult.NotFound
        val role = Role.fromWire(roleName) ?: return InviteResult.Invalid("Role must be owner, editor or viewer.")
        ownerCheck(user, documentId)?.let { return it }
        val username = AuthIntents.normalize(rawUsername)
        if (username == user.username) return InviteResult.Invalid("You already own this document.")
        val memberId = repository.userIdOf(username) ?: return InviteResult.UnknownUser
        val previous = repository.roleOf(documentId, memberId)
        if (role == Role.OWNER) {
            repository.transferOwnership(documentId, user.id, memberId)
            roleChanged(documentId, user.id)
        } else {
            repository.setMember(documentId, memberId, role)
        }
        if (previous != null && previous != role) roleChanged(documentId, memberId)
        return InviteResult.Done
    }

    /**
     * Moves the document to the trash: it disappears for every member at once and open connections
     * end, but its content stays until [TRASH_DAYS] have passed. Only the owner may do this; without
     * accounts, anyone.
     */
    suspend fun trash(
        user: User,
        documentId: String,
    ): TrashResult {
        when (val access = access(user, documentId)) {
            Access.NotFound, Access.Forbidden -> return TrashResult.NotFound
            is Access.Granted -> if (accounts && access.role != Role.OWNER) return TrashResult.Forbidden
        }
        // Ownership is checked again in the same statement: it may have been handed over, or deleted, meanwhile.
        if (!repository.trash(documentId, user.id.takeIf { accounts }, now())) return TrashResult.NotFound
        collab?.revoke(documentId, null, CollabCloseCode.NOT_FOUND, "This document was deleted.")
        return TrashResult.Done
    }

    /** What the user can restore: the documents they own in the trash; without accounts, all of them. */
    suspend fun trashed(user: User): List<Document> {
        purge()
        return repository.listTrash(user.id.takeIf { accounts })
    }

    /** Takes the document out of the trash, with its members and content as they were. */
    suspend fun restore(
        user: User,
        documentId: String,
    ): TrashResult {
        if (!ID.matches(documentId)) return TrashResult.NotFound
        purge()
        return if (repository.restore(documentId, user.id.takeIf { accounts })) TrashResult.Done else TrashResult.NotFound
    }

    /** The owner takes someone's access away; their open connections end for good. */
    suspend fun removeMember(
        user: User,
        documentId: String,
        rawUsername: String,
    ): InviteResult {
        if (!accounts) return InviteResult.NotFound
        ownerCheck(user, documentId)?.let { return it }
        val username = AuthIntents.normalize(rawUsername)
        if (username == user.username) return InviteResult.Invalid("Hand the document to someone else before leaving it.")
        val memberId = repository.userIdOf(username) ?: return InviteResult.UnknownUser
        if (!repository.removeMember(documentId, memberId)) return InviteResult.UnknownUser
        collab?.revoke(documentId, memberId, CollabCloseCode.FORBIDDEN, "You no longer have access to this document.")
        return InviteResult.Done
    }
}
