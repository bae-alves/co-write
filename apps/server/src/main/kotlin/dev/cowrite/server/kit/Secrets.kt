package dev.cowrite.server.kit

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** Random ids and token hashing. Pure computation, JDK only. */
object Secrets {
    private val random = SecureRandom()
    private val encoder = Base64.getUrlEncoder().withoutPadding()

    fun randomId(bytes: Int): String = encoder.encodeToString(ByteArray(bytes).also(random::nextBytes))

    /** Session tokens are stored hashed, so a database leak does not leak live sessions. */
    fun hashToken(token: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(token.encodeToByteArray())
}
