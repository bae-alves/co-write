package dev.cowrite.server.features.oauth

import dev.cowrite.server.features.auth.User

/** Who the provider says signed in: a stable id there, and a name to show (and suggest as username). */
data class ProviderIdentity(
    val subject: String,
    val name: String,
)

/** An identity linked to an account, as its owner sees it. */
data class LinkedIdentity(
    val id: Long,
    val provider: String,
    val name: String,
    val createdAt: Long,
)

/** A browser sent to the provider: where its one-time code goes once it comes back. */
data class Attempt(
    val provider: String,
    val port: Int,
    val codeChallenge: String,
)

/** A provider identity waiting for the desktop to redeem its one-time code. */
data class PendingCode(
    val provider: String,
    val identity: ProviderIdentity,
    val codeChallenge: String,
)

sealed interface StartResult {
    data class Redirect(
        val url: String,
    ) : StartResult

    data class Invalid(
        val reason: String,
    ) : StartResult

    data object UnknownProvider : StartResult
}

/** Where the provider's callback sends the browser: the desktop's loopback port, or nowhere. */
sealed interface CallbackResult {
    data class Redirect(
        val url: String,
    ) : CallbackResult

    data class Invalid(
        val reason: String,
    ) : CallbackResult
}

sealed interface ExchangeResult {
    data class SignedIn(
        val user: User,
        val token: String,
    ) : ExchangeResult

    /** The identity now also signs in to the caller's account. */
    data class Linked(
        val user: User,
    ) : ExchangeResult

    /** Unknown, used or expired code, or a verifier that does not match its challenge. */
    data object Expired : ExchangeResult

    /** The identity already signs in to another account. */
    data object LinkedElsewhere : ExchangeResult
}
