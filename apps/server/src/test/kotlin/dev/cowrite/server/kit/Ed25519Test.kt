package dev.cowrite.server.kit

import dev.cowrite.server.TestKey
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class Ed25519Test {
    /** Made by node:crypto, as the desktop makes them (`generate-key-fixtures.mjs`). */
    private val node =
        Json.parseToJsonElement(Ed25519Test::class.java.getResource("/key-fixtures.json")!!.readText()).jsonObject.mapValues {
            it.value.jsonPrimitive.content
        }

    @Test
    fun `verifies a login signature made by node`() {
        val der = assertNotNull(Ed25519.parsePublicKey(node.getValue("publicKey")))
        val message = Ed25519.loginMessage(node.getValue("origin"), node.getValue("nonce"))
        assertTrue(Ed25519.verify(der, message, node.getValue("signature")))
        assertEquals(node.getValue("fingerprint"), Ed25519.fingerprint(der))
    }

    @Test
    fun `refuses the signature for another server, another nonce or another key`() {
        val der = Ed25519.parsePublicKey(node.getValue("publicKey"))!!
        val signature = node.getValue("signature")
        assertFalse(Ed25519.verify(der, Ed25519.loginMessage("https://evil.example", node.getValue("nonce")), signature))
        assertFalse(Ed25519.verify(der, Ed25519.loginMessage(node.getValue("origin"), "other"), signature))
        val other = Ed25519.parsePublicKey(TestKey().publicKeyPem)!!
        assertFalse(Ed25519.verify(other, Ed25519.loginMessage(node.getValue("origin"), node.getValue("nonce")), signature))
        assertFalse(Ed25519.verify(der, Ed25519.loginMessage(node.getValue("origin"), node.getValue("nonce")), "not base64!"))
    }

    @Test
    fun `accepts only Ed25519 public keys in PEM`() {
        assertNull(Ed25519.parsePublicKey(node.getValue("rsaPublicKey")))
        assertNull(Ed25519.parsePublicKey(""))
        assertNull(Ed25519.parsePublicKey("-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----"))
        assertNull(Ed25519.parsePublicKey("-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"))
        assertNotNull(Ed25519.parsePublicKey(TestKey().publicKeyPem))
    }
}
