package dev.cowrite.server

import dev.cowrite.server.kit.Ed25519
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64

/** An Ed25519 key pair made by the JDK, standing in for a desktop's key in tests. */
class TestKey(
    private val pair: KeyPair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair(),
) {
    val publicKeyPem: String =
        "-----BEGIN PUBLIC KEY-----\n" + Base64.getMimeEncoder().encodeToString(pair.public.encoded) + "\n-----END PUBLIC KEY-----\n"

    fun sign(message: ByteArray): String =
        Base64.getEncoder().encodeToString(
            Signature.getInstance("Ed25519").run {
                initSign(pair.private)
                update(message)
                sign()
            },
        )

    fun signLogin(
        origin: String,
        nonce: String,
    ) = sign(Ed25519.loginMessage(origin, nonce))
}
