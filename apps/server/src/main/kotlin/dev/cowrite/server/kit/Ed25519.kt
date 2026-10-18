package dev.cowrite.server.kit

import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/** Ed25519 public keys and signatures, with the JDK's own implementation. Pure computation. */
object Ed25519 {
    private const val MAX_PEM = 1024
    private val PEM = Regex("^-----BEGIN PUBLIC KEY-----([A-Za-z0-9+/=\\s]+)-----END PUBLIC KEY-----$")

    /** What a client signs to sign in: bound to one server and one single-use nonce. */
    fun loginMessage(
        origin: String,
        nonce: String,
    ): ByteArray = "co-write-login\n$origin\n$nonce".encodeToByteArray()

    /** The DER (SubjectPublicKeyInfo) of an Ed25519 public key given as SPKI PEM, or null. */
    fun parsePublicKey(pem: String): ByteArray? {
        if (pem.length > MAX_PEM) return null
        val body = PEM.matchEntire(pem.trim())?.groupValues?.get(1) ?: return null
        return runCatching {
            val key = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(Base64.getMimeDecoder().decode(body)))
            key.encoded
        }.getOrNull()
    }

    /** `SHA256:<base64>` of the key's DER; the desktop shows the same. */
    fun fingerprint(der: ByteArray): String =
        "SHA256:" + Base64.getEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(der))

    /** True when `signature` (base64) is `der`'s signature over `message`. */
    fun verify(
        der: ByteArray,
        message: ByteArray,
        signature: String,
    ): Boolean =
        runCatching {
            val key = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(der))
            Signature.getInstance("Ed25519").run {
                initVerify(key)
                update(message)
                verify(Base64.getDecoder().decode(signature))
            }
        }.getOrDefault(false)
}
