package dev.cowrite.server

import dev.cowrite.server.features.auth.AddKeyRequest
import dev.cowrite.server.features.auth.AuthRequest
import dev.cowrite.server.features.auth.AuthResponse
import dev.cowrite.server.features.auth.ChallengeResponse
import dev.cowrite.server.features.auth.ErrorResponse
import dev.cowrite.server.features.auth.KeyResponse
import dev.cowrite.server.features.collab.CollabCloseCode
import dev.cowrite.server.features.collab.TicketRequest
import dev.cowrite.server.features.collab.TicketResponse
import dev.cowrite.server.features.documents.CreateDocumentRequest
import dev.cowrite.server.features.documents.DocumentResponse
import dev.cowrite.server.features.documents.DocumentsIntents
import dev.cowrite.server.features.documents.MemberRequest
import dev.cowrite.server.features.documents.Role
import dev.cowrite.server.features.instance.InstanceResponse
import dev.cowrite.server.features.oauth.IdentityResponse
import dev.cowrite.server.features.oauth.OAuthTokenRequest
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.StructureKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * `packages/shared/contract.json` says what both ends exchange. Here it has to match the server, and
 * in `contract.test.ts` the types of the desktop, `api.ts`. After a change of the server's types:
 *
 *   UPDATE_CONTRACT=1 ./gradlew test --tests '*ContractTest' && pnpm format
 */
class ContractTest {
    private val file = File("../../packages/shared/contract.json")

    /** By their names in `api.ts`. */
    private val types =
        mapOf(
            "AuthRequest" to AuthRequest.serializer(),
            "ChallengeResponse" to ChallengeResponse.serializer(),
            "AccountKey" to KeyResponse.serializer(),
            "AddKeyRequest" to AddKeyRequest.serializer(),
            "AuthResponse" to AuthResponse.serializer(),
            "InstanceInfo" to InstanceResponse.serializer(),
            "OAuthTokenRequest" to OAuthTokenRequest.serializer(),
            "LinkedIdentity" to IdentityResponse.serializer(),
            "DocumentSummary" to DocumentResponse.serializer(),
            "CreateDocumentRequest" to CreateDocumentRequest.serializer(),
            "MemberRequest" to MemberRequest.serializer(),
            "ErrorResponse" to ErrorResponse.serializer(),
            "WsTicketRequest" to TicketRequest.serializer(),
            "WsTicketResponse" to TicketResponse.serializer(),
        ).mapValues { it.value.descriptor }

    /** `api.ts` has no types for these: one field, read where it is asked for, and the health check. */
    private val unnamed = setOf("MeResponse", "HealthResponse")

    /** As a type of TypeScript. What is null or has its default is left out of the JSON, hence `?`. */
    private fun shape(type: SerialDescriptor): JsonElement =
        when (type.kind) {
            PrimitiveKind.STRING -> JsonPrimitive("string")
            PrimitiveKind.INT, PrimitiveKind.LONG -> JsonPrimitive("number")
            PrimitiveKind.BOOLEAN -> JsonPrimitive("boolean")
            StructureKind.LIST -> JsonArray(listOf(shape(type.getElementDescriptor(0))))
            StructureKind.CLASS ->
                JsonObject(
                    (0 until type.elementsCount).associate { i ->
                        val element = type.getElementDescriptor(i)
                        val optional = element.isNullable || type.isElementOptional(i)
                        type.getElementName(i) + (if (optional) "?" else "") to shape(element)
                    },
                )
            else -> error("Say what ${type.serialName} is in TypeScript")
        }

    private val contract =
        JsonObject(
            mapOf(
                "types" to JsonObject(types.mapValues { shape(it.value) }),
                "roles" to JsonArray(Role.entries.map { JsonPrimitive(it.wire) }),
                "closeCodes" to
                    JsonObject(
                        mapOf(
                            "roleChanged" to CollabCloseCode.ROLE_CHANGED,
                            "unauthenticated" to CollabCloseCode.UNAUTHENTICATED,
                            "forbidden" to CollabCloseCode.FORBIDDEN,
                            "notFound" to CollabCloseCode.NOT_FOUND,
                        ).mapValues { JsonPrimitive(it.value) },
                    ),
                "trashDays" to JsonPrimitive(DocumentsIntents.TRASH_DAYS),
            ),
        )

    @Test
    fun `the contract is what the server speaks`() {
        val json = Json { prettyPrint = true }
        if (System.getenv("UPDATE_CONTRACT") == "1") file.writeText(json.encodeToString(JsonObject.serializer(), contract) + "\n")
        val written = if (file.exists()) json.parseToJsonElement(file.readText()) else JsonObject(emptyMap())
        assertEquals<JsonElement>(contract, written, "Update packages/shared/contract.json, see above, and then api.ts")
    }

    @Test
    fun `the contract has every type of the routes`() {
        fun names(type: SerialDescriptor): List<String> =
            listOf(type.serialName.substringAfterLast('.')) + (0 until type.elementsCount).flatMap { names(type.getElementDescriptor(it)) }
        val declared =
            File("src/main/kotlin")
                .walkTopDown()
                .filter { it.name.endsWith("Route.kt") }
                .flatMap { Regex("""@Serializable\s+data class (\w+)""").findAll(it.readText()).map { match -> match.groupValues[1] } }
                .toSet()
        assertEquals(emptySet(), declared - types.values.flatMap(::names).toSet() - unnamed, "Add these to `types`")
    }
}
