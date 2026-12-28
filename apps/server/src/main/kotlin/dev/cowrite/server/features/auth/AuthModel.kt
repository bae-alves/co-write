package dev.cowrite.server.features.auth

data class User(
    val id: Long,
    val username: String,
) {
    companion object {
        /** Whoever connects to an instance without accounts (`AUTH=none`). Not a stored user. */
        val ANYONE = User(0, "")
    }
}

/** One of an account's public keys, as its owner sees it. */
data class AccountKey(
    val id: Long,
    val fingerprint: String,
    val createdAt: Long,
)

/**
 * Proof that the caller holds a private key: its signature over [dev.cowrite.server.kit.Ed25519.loginMessage]
 * for this server's origin and a nonce from `POST /api/auth/challenge`.
 */
data class KeyProof(
    /** Ed25519, SPKI PEM. */
    val publicKey: String,
    val nonce: String,
    /** The server's origin as the client knows it, e.g. `https://write.example.org`. */
    val origin: String,
    /** Base64. */
    val signature: String,
)

/** Outcome of register / login. */
sealed interface AuthResult {
    data class SignedIn(
        val user: User,
        val token: String,
    ) : AuthResult

    data class Invalid(
        val reason: String,
    ) : AuthResult

    /** Unknown user, a key that is not theirs, or a bad signature: indistinguishable on purpose. */
    data object WrongCredentials : AuthResult

    /** The nonce is unknown, used or expired, or was signed for another server. */
    data object ChallengeFailed : AuthResult

    data object UsernameTaken : AuthResult

    data object KeyTaken : AuthResult
}

sealed interface AddKeyResult {
    data class Added(
        val key: AccountKey,
    ) : AddKeyResult

    data class Invalid(
        val reason: String,
    ) : AddKeyResult

    data object KeyTaken : AddKeyResult
}

/** Removing a key or an OAuth identity. */
enum class RemovalResult {
    REMOVED,
    NOT_FOUND,

    /** An account keeps at least one way to sign in. */
    LAST_SIGN_IN_METHOD,
}
