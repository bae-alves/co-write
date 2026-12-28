package dev.cowrite.server

/**
 * An OAuth provider this instance registered an app with. [issuer] is set for the generic OpenID
 * Connect provider (`oidc`), whose endpoints come from the issuer's discovery document.
 */
data class OAuthProviderConfig(
    val id: String,
    /** Shown on the sign-in button. */
    val name: String,
    val clientId: String,
    val clientSecret: String,
    val issuer: String? = null,
)

/** Process configuration, read once at startup from the environment. */
data class AppConfig(
    val port: Int,
    val version: String,
    val databaseUrl: String,
    val databaseUser: String,
    val databasePassword: String,
    val corsAllowedHosts: List<String>,
    /** Stored updates per document before the server asks a client for a compacted snapshot. */
    val compactAfter: Int,
    /**
     * `AUTH=accounts` (the default): accounts, sessions and per-document roles. `AUTH=none`: no
     * accounts, everyone who reaches the server edits every document. Private networks only.
     */
    val accounts: Boolean,
    /**
     * This server's public origin (`PUBLIC_URL`, e.g. `https://write.example.org`). Sign-in
     * signatures must name it, so they cannot be replayed against another server. Unset, the
     * origin a client signed only has to match the Host it sent the request to.
     */
    val publicOrigin: String?,
    /** Configured OAuth providers; they need [publicOrigin] for their callback URL. */
    val oauth: List<OAuthProviderConfig> = emptyList(),
    /** Behind a reverse proxy (`TRUST_PROXY`): the client's IP is the last `X-Forwarded-For` entry. */
    val trustProxy: Boolean = false,
    /** Sign-in requests per minute per client IP (`RATE_LIMIT`); WebSocket tickets get four times as many. */
    val rateLimit: Int = 30,
) {
    companion object {
        fun fromEnv(env: Map<String, String> = System.getenv()): AppConfig =
            AppConfig(
                port = env["PORT"]?.toInt() ?: 8080,
                version = env["APP_VERSION"] ?: "0.0.0-dev",
                databaseUrl = env["DATABASE_URL"] ?: "jdbc:postgresql://localhost:5432/cowrite",
                databaseUser = env["DATABASE_USER"] ?: "cowrite",
                databasePassword = env["DATABASE_PASSWORD"] ?: "cowrite",
                corsAllowedHosts =
                    (env["CORS_ALLOWED_HOSTS"] ?: "localhost:5173")
                        .split(',')
                        .map { it.trim() }
                        .filter { it.isNotEmpty() },
                compactAfter = env["COMPACT_AFTER"]?.toInt() ?: 200,
                accounts =
                    when (val value = env["AUTH"]?.trim()?.lowercase().orEmpty()) {
                        "", "accounts" -> true
                        "none" -> false
                        else -> throw IllegalArgumentException("AUTH must be 'none' or 'accounts', not '$value'")
                    },
                publicOrigin =
                    env["PUBLIC_URL"]?.trim()?.takeIf { it.isNotEmpty() }?.let { value ->
                        val url = runCatching { java.net.URI(value) }.getOrNull()
                        require(url != null && url.scheme in setOf("http", "https") && url.host != null) {
                            "PUBLIC_URL must be an http(s) URL, not '$value'"
                        }
                        val port = if (url.port == -1) "" else ":${url.port}"
                        "${url.scheme}://${url.host.lowercase()}$port"
                    },
                oauth = listOfNotNull(oauthProvider(env, "GITHUB", "github") { "GitHub" }, oidcProvider(env)),
                trustProxy = env["TRUST_PROXY"]?.trim()?.lowercase() in setOf("true", "1", "yes"),
                rateLimit = env["RATE_LIMIT"]?.trim()?.takeIf { it.isNotEmpty() }?.toInt() ?: 30,
            )

        /** Both halves of a client, or neither: half a configuration is a mistake worth stopping for. */
        private fun oauthProvider(
            env: Map<String, String>,
            prefix: String,
            id: String,
            name: () -> String,
        ): OAuthProviderConfig? {
            val clientId = env["OAUTH_${prefix}_CLIENT_ID"]?.trim().orEmpty()
            val secret = env["OAUTH_${prefix}_CLIENT_SECRET"]?.trim().orEmpty()
            require(clientId.isEmpty() == secret.isEmpty()) {
                "Set both OAUTH_${prefix}_CLIENT_ID and OAUTH_${prefix}_CLIENT_SECRET, or neither"
            }
            return if (clientId.isEmpty()) null else OAuthProviderConfig(id, name(), clientId, secret)
        }

        private fun oidcProvider(env: Map<String, String>): OAuthProviderConfig? {
            val client = oauthProvider(env, "OIDC", "oidc") { env["OAUTH_OIDC_NAME"]?.trim()?.ifEmpty { null } ?: "Single sign-on" }
            val issuer = env["OAUTH_OIDC_ISSUER"]?.trim()?.trimEnd('/').orEmpty()
            require((client == null) == issuer.isEmpty()) { "Set OAUTH_OIDC_ISSUER together with the OIDC client id and secret" }
            require(issuer.isEmpty() || issuer.startsWith("https://") || issuer.startsWith("http://")) {
                "OAUTH_OIDC_ISSUER must be an http(s) URL"
            }
            return client?.copy(issuer = issuer)
        }
    }
}
