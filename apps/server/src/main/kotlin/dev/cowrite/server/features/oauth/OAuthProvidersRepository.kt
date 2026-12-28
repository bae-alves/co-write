package dev.cowrite.server.features.oauth

import dev.cowrite.server.OAuthProviderConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.ConcurrentHashMap

class OAuthProviderException(
    message: String,
) : Exception(message)

/** The providers' side of OAuth: where to send the browser, and who came back. */
interface OAuthProvidersRepository {
    suspend fun authorizeUrl(
        provider: OAuthProviderConfig,
        redirectUri: String,
        state: String,
    ): String

    /** Redeems the provider's code with the client secret; throws [OAuthProviderException]. */
    suspend fun identity(
        provider: OAuthProviderConfig,
        redirectUri: String,
        code: String,
    ): ProviderIdentity
}

/** Where a provider authorizes, redeems codes, and says who signed in. */
data class OAuthEndpoints(
    val authorize: String,
    val token: String,
    val user: String,
)

/**
 * The only code that talks to OAuth providers, and the server's only outbound traffic. GitHub
 * has fixed endpoints; OpenID Connect providers are found through their discovery document, and
 * the user is read from the userinfo endpoint (over TLS, with the access token just obtained).
 */
class HttpOAuthProvidersRepository(
    /** GitHub's endpoints; tests point them at a fake. */
    private val github: OAuthEndpoints =
        OAuthEndpoints(
            "https://github.com/login/oauth/authorize",
            "https://github.com/login/oauth/access_token",
            "https://api.github.com/user",
        ),
    private val http: HttpClient =
        HttpClient
            .newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build(),
) : OAuthProvidersRepository {
    private val discovered = ConcurrentHashMap<String, OAuthEndpoints>()

    private fun query(params: Map<String, String>) =
        params.entries.joinToString("&") { (key, value) ->
            "${URLEncoder.encode(key, Charsets.UTF_8)}=${URLEncoder.encode(value, Charsets.UTF_8)}"
        }

    private suspend fun send(request: HttpRequest.Builder): JsonObject {
        val response =
            withContext(Dispatchers.IO) {
                http.send(
                    request.timeout(Duration.ofSeconds(15)).header("Accept", "application/json").header("User-Agent", "co-write").build(),
                    HttpResponse.BodyHandlers.ofString(),
                )
            }
        if (response.statusCode() !in 200..299) throw OAuthProviderException("The provider answered ${response.statusCode()}.")
        return runCatching { Json.parseToJsonElement(response.body()).jsonObject }
            .getOrElse { throw OAuthProviderException("The provider sent something unexpected.") }
    }

    private fun JsonObject.text(key: String): String? = this[key]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }

    private suspend fun endpoints(provider: OAuthProviderConfig): OAuthEndpoints {
        val issuer = provider.issuer ?: return github
        discovered[issuer]?.let { return it }
        val document = send(HttpRequest.newBuilder(URI("$issuer/.well-known/openid-configuration")))
        val endpoints =
            OAuthEndpoints(
                document.text("authorization_endpoint") ?: throw OAuthProviderException("No authorization_endpoint in discovery."),
                document.text("token_endpoint") ?: throw OAuthProviderException("No token_endpoint in discovery."),
                document.text("userinfo_endpoint") ?: throw OAuthProviderException("No userinfo_endpoint in discovery."),
            )
        return endpoints.also { discovered[issuer] = it }
    }

    override suspend fun authorizeUrl(
        provider: OAuthProviderConfig,
        redirectUri: String,
        state: String,
    ): String {
        val params = mutableMapOf("client_id" to provider.clientId, "redirect_uri" to redirectUri, "state" to state)
        if (provider.issuer != null) {
            params["response_type"] = "code"
            params["scope"] = "openid profile email"
        }
        return "${endpoints(provider).authorize}?${query(params)}"
    }

    override suspend fun identity(
        provider: OAuthProviderConfig,
        redirectUri: String,
        code: String,
    ): ProviderIdentity {
        val endpoints = endpoints(provider)
        val form =
            query(
                mapOf(
                    "grant_type" to "authorization_code",
                    "code" to code,
                    "redirect_uri" to redirectUri,
                    "client_id" to provider.clientId,
                    "client_secret" to provider.clientSecret,
                ),
            )
        val token =
            send(
                HttpRequest
                    .newBuilder(URI(endpoints.token))
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .POST(HttpRequest.BodyPublishers.ofString(form)),
            )
        val accessToken =
            token.text("access_token") ?: throw OAuthProviderException(token.text("error_description") ?: "The provider refused the sign-in.")
        val user = send(HttpRequest.newBuilder(URI(endpoints.user)).header("Authorization", "Bearer $accessToken"))
        return if (provider.issuer == null) {
            ProviderIdentity(
                subject = user.text("id") ?: throw OAuthProviderException("GitHub sent no user id."),
                name = user.text("login") ?: "github-user",
            )
        } else {
            ProviderIdentity(
                subject = user.text("sub") ?: throw OAuthProviderException("The provider sent no subject."),
                name = user.text("preferred_username") ?: user.text("email")?.substringBefore('@') ?: user.text("name") ?: "user",
            )
        }
    }
}
