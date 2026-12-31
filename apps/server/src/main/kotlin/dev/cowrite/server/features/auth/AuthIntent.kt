package dev.cowrite.server.features.auth

import dev.cowrite.server.features.collab.CollabCloseCode
import dev.cowrite.server.features.collab.CollabIntents
import dev.cowrite.server.kit.Ed25519
import dev.cowrite.server.kit.Secrets
import java.net.URI
import kotlin.time.Duration
import kotlin.time.Duration.Companion.days
import kotlin.time.Duration.Companion.seconds

/**
 * Accounts and sessions: key-based register and sign-in, sessions, an account's keys. Without
 * accounts ([accounts] false, `AUTH=none`) every caller is [User.ANYONE].
 *
 * @param publicOrigin this server's origin (`PUBLIC_URL`); signatures must be made for it. When
 *   unset, the origin a client signed must at least name the host it sent the request to.
 */
class AuthIntents(
    private val repository: AuthRepository,
    val accounts: Boolean = true,
    private val publicOrigin: String? = null,
    private val now: () -> Long = System::currentTimeMillis,
    private val sessionLifetime: Duration = 30.days,
    private val challengeLifetime: Duration = 60.seconds,
    private val ticketLifetime: Duration = 30.seconds,
    /** Rooms to close connections in when an account goes. */
    private val collab: CollabIntents? = null,
) {
    companion object {
        private val USERNAME = Regex("^[a-z0-9_.-]{2,32}$")

        /** Usernames are case-insensitive; they are stored lower-case. */
        fun normalize(username: String): String = username.trim().lowercase()
    }

    /** A new session for `user`, started with a key or an OAuth identity. */
    suspend fun startSession(
        user: User,
        keyId: Long? = null,
        identityId: Long? = null,
    ): AuthResult.SignedIn {
        val token = Secrets.randomId(32)
        val expiresAt = now() + sessionLifetime.inWholeMilliseconds
        repository.createSession(Secrets.hashToken(token), user.id, keyId, identityId, expiresAt)
        return AuthResult.SignedIn(user, token)
    }

    private fun isThisServer(
        origin: String,
        requestHost: String?,
    ): Boolean {
        if (publicOrigin != null) return origin == publicOrigin
        val authority = runCatching { URI(origin).rawAuthority }.getOrNull() ?: return false
        return requestHost != null && authority.equals(requestHost, ignoreCase = true)
    }

    /**
     * Runs [then] with the proven key's DER, or answers why the proof fails. The nonce is used up
     * either way, so every attempt needs a fresh challenge.
     */
    private suspend fun withProvenKey(
        proof: KeyProof,
        requestHost: String?,
        then: suspend (der: ByteArray) -> AuthResult,
    ): AuthResult {
        val fresh = proof.nonce.length in 1..128 && repository.consumeChallenge(proof.nonce, now())
        if (!fresh || !isThisServer(proof.origin, requestHost)) return AuthResult.ChallengeFailed
        val der =
            Ed25519.parsePublicKey(proof.publicKey)
                ?: return AuthResult.Invalid("Keys are Ed25519 public keys in PEM (SPKI) format.")
        if (!Ed25519.verify(der, Ed25519.loginMessage(proof.origin, proof.nonce), proof.signature)) {
            return AuthResult.WrongCredentials
        }
        return then(der)
    }

    /** A single-use nonce to sign, valid for [challengeLifetime]. */
    suspend fun challenge(): String {
        val nonce = Secrets.randomId(32)
        repository.createChallenge(nonce, now() + challengeLifetime.inWholeMilliseconds, now())
        return nonce
    }

    suspend fun register(
        rawUsername: String,
        proof: KeyProof,
        requestHost: String?,
    ): AuthResult {
        val username = normalize(rawUsername)
        if (!USERNAME.matches(username)) {
            return AuthResult.Invalid("Usernames are 2–32 characters: letters, digits, '.', '_' or '-'.")
        }
        return withProvenKey(proof, requestHost) { der ->
            if (repository.keyInUse(der)) return@withProvenKey AuthResult.KeyTaken
            val (user, keyId) = repository.createUser(username, der, now()) ?: return@withProvenKey AuthResult.UsernameTaken
            startSession(user, keyId = keyId)
        }
    }

    suspend fun login(
        rawUsername: String,
        proof: KeyProof,
        requestHost: String?,
    ): AuthResult {
        return withProvenKey(proof, requestHost) { der ->
            val user = repository.findUser(normalize(rawUsername))
            val keyId = user?.let { repository.findKey(it.id, der) }
            if (user == null || keyId == null) AuthResult.WrongCredentials else startSession(user, keyId = keyId)
        }
    }

    /** The user a bearer token belongs to, or null if it is unknown or expired. */
    suspend fun authenticate(token: String?): User? {
        if (!accounts) return User.ANYONE
        if (token.isNullOrBlank() || token.length > 512) return null
        return repository.findSession(Secrets.hashToken(token), now())
    }

    suspend fun logout(token: String) {
        repository.deleteSession(Secrets.hashToken(token))
    }

    /**
     * A single-use ticket that opens `documentId`'s WebSocket as `user` (access is the caller's to
     * check). Without accounts, there is nobody to store it for, and [redeemTicket] asks for none.
     */
    suspend fun issueTicket(
        user: User,
        documentId: String,
    ): String {
        val ticket = Secrets.randomId(32)
        if (accounts) {
            repository.createTicket(Secrets.hashToken(ticket), user.id, documentId, now() + ticketLifetime.inWholeMilliseconds, now())
        }
        return ticket
    }

    /** Who a WebSocket ticket was issued to; it works once, for its document, for [ticketLifetime]. */
    suspend fun redeemTicket(
        ticket: String?,
        documentId: String,
    ): User? {
        if (!accounts) return User.ANYONE
        if (ticket.isNullOrBlank() || ticket.length > 128) return null
        return repository.consumeTicket(Secrets.hashToken(ticket), documentId, now())
    }

    /**
     * Deletes the account: keys, OAuth links, sessions, memberships, and the documents it owns,
     * whose rooms close. Returns those documents' ids.
     */
    suspend fun deleteAccount(user: User): List<String> {
        val deleted = repository.deleteUser(user.id)
        deleted.forEach { collab?.revoke(it, null, CollabCloseCode.NOT_FOUND, "This document was deleted.") }
        collab?.revokeUser(user.id, CollabCloseCode.UNAUTHENTICATED, "This account was deleted.")
        return deleted
    }

    suspend fun keys(user: User): List<AccountKey> = repository.listKeys(user.id)

    /** Adds another machine's public key to the caller's account. */
    suspend fun addKey(
        user: User,
        publicKey: String,
    ): AddKeyResult {
        val der = Ed25519.parsePublicKey(publicKey) ?: return AddKeyResult.Invalid("Paste an Ed25519 public key in PEM format.")
        if (repository.keyInUse(der)) return AddKeyResult.KeyTaken
        return AddKeyResult.Added(repository.addKey(user.id, der, now()))
    }

    /** Removes a key and ends the sessions created with it; never the account's last way in. */
    suspend fun removeKey(
        user: User,
        keyId: Long,
    ): RemovalResult = repository.removeKey(user.id, keyId)
}
