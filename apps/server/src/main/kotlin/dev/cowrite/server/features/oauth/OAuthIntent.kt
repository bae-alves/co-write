package dev.cowrite.server.features.oauth

import dev.cowrite.server.OAuthProviderConfig
import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.RemovalResult
import dev.cowrite.server.features.auth.User
import dev.cowrite.server.kit.Secrets
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Base64
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds

/**
 * Sign-in through OAuth providers, for the desktop. The browser goes provider → this server's
 * callback (the client secret never leaves the server) → the desktop's loopback port with a
 * one-time code, which the desktop redeems with its PKCE verifier. Redeemed with a session, the
 * identity is linked to that account; otherwise it signs in, or creates an account on first use.
 *
 * Providers need [publicOrigin] (`PUBLIC_URL`) for their callback URL; without it none is offered.
 */
class OAuthIntents(
    private val repository: OAuthRepository,
    private val providers: OAuthProvidersRepository,
    private val auth: AuthIntents,
    configs: List<OAuthProviderConfig>,
    private val publicOrigin: String?,
    private val now: () -> Long = System::currentTimeMillis,
) {
    companion object {
        /** S256 of a verifier: 32 bytes, base64url without padding. */
        private val CHALLENGE = Regex("^[A-Za-z0-9_-]{43}$")
        private val VERIFIER = Regex("^[A-Za-z0-9._~-]{43,128}$")
        private val ATTEMPT_LIFETIME = 10.minutes
        private val CODE_LIFETIME = 60.seconds

        fun s256(verifier: String): String =
            Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
    }

    val available: List<OAuthProviderConfig> = if (publicOrigin == null) emptyList() else configs

    private fun provider(id: String?) = available.firstOrNull { it.id == id }

    private fun callbackUrl(provider: OAuthProviderConfig) = "$publicOrigin/api/oauth/${provider.id}/callback"

    private fun encode(value: String) = URLEncoder.encode(value, Charsets.UTF_8)

    /** The desktop opened the browser here: remember where to come back to, then go to the provider. */
    suspend fun start(
        providerId: String?,
        port: Int?,
        codeChallenge: String?,
    ): StartResult {
        val provider = provider(providerId) ?: return StartResult.UnknownProvider
        if (port == null || port !in 1024..65535) return StartResult.Invalid("The desktop's port is missing or invalid.")
        if (codeChallenge == null || !CHALLENGE.matches(codeChallenge)) return StartResult.Invalid("An S256 code_challenge is required.")
        val state = Secrets.randomId(32)
        val url =
            try {
                providers.authorizeUrl(provider, callbackUrl(provider), state)
            } catch (e: OAuthProviderException) {
                return StartResult.Invalid("${provider.name} cannot be reached: ${e.message}")
            }
        repository.createAttempt(state, Attempt(provider.id, port, codeChallenge), now() + ATTEMPT_LIFETIME.inWholeMilliseconds, now())
        return StartResult.Redirect(url)
    }

    /** The provider sent the browser back: hand the desktop a one-time code (or the error). */
    suspend fun callback(
        providerId: String?,
        code: String?,
        state: String?,
        error: String?,
    ): CallbackResult {
        val provider = provider(providerId) ?: return CallbackResult.Invalid("Unknown provider.")
        val attempt =
            state
                ?.takeIf { it.length <= 128 }
                ?.let { repository.consumeAttempt(it, now()) }
                ?.takeIf { it.provider == provider.id }
                ?: return CallbackResult.Invalid("This sign-in expired. Start again from co-write.")
        val desktop = "http://127.0.0.1:${attempt.port}/"
        if (code == null) return CallbackResult.Redirect("$desktop?error=${encode(error ?: "access_denied")}")
        val identity =
            try {
                providers.identity(provider, callbackUrl(provider), code)
            } catch (e: OAuthProviderException) {
                return CallbackResult.Redirect("$desktop?error=${encode(e.message ?: "failed")}")
            }
        val oneTime = Secrets.randomId(32)
        val pending = PendingCode(provider.id, identity, attempt.codeChallenge)
        repository.createCode(Secrets.hashToken(oneTime), pending, now() + CODE_LIFETIME.inWholeMilliseconds, now())
        return CallbackResult.Redirect("$desktop?code=$oneTime")
    }

    /** Redeems a one-time code. With a `caller`, links the identity to their account instead. */
    suspend fun exchange(
        code: String,
        verifier: String,
        caller: User?,
    ): ExchangeResult {
        if (code.length > 128 || !VERIFIER.matches(verifier)) return ExchangeResult.Expired
        val pending = repository.consumeCode(Secrets.hashToken(code), now()) ?: return ExchangeResult.Expired
        if (!MessageDigest.isEqual(s256(verifier).toByteArray(), pending.codeChallenge.toByteArray())) return ExchangeResult.Expired
        val known = repository.findIdentity(pending.provider, pending.identity.subject)
        if (caller != null) {
            if (known != null) return if (known.first.id == caller.id) ExchangeResult.Linked(caller) else ExchangeResult.LinkedElsewhere
            repository.link(caller.id, pending.provider, pending.identity, now()) ?: return ExchangeResult.LinkedElsewhere
            return ExchangeResult.Linked(caller)
        }
        val (user, identityId) =
            known ?: usernames(pending.identity.name).firstNotNullOf { repository.createUser(it, pending.provider, pending.identity, now()) }
        val session = auth.startSession(user, identityId = identityId)
        return ExchangeResult.SignedIn(session.user, session.token)
    }

    /** The provider's name as a username, then numbered variants, then random ones. */
    private fun usernames(name: String): Sequence<String> {
        val base =
            AuthIntents
                .normalize(name)
                .replace(Regex("[^a-z0-9_.-]+"), "-")
                .trim('-', '.')
                .take(26)
                .ifEmpty { "user" }
                .padEnd(2, '0')
        return sequenceOf(base) + (2..9).asSequence().map { "$base-$it" } + generateSequence { "$base-${Secrets.randomId(3).lowercase()}" }
    }

    suspend fun identities(user: User): List<LinkedIdentity> = repository.listIdentities(user.id)

    suspend fun unlink(
        user: User,
        identityId: Long,
    ): RemovalResult = repository.unlink(user.id, identityId)
}
