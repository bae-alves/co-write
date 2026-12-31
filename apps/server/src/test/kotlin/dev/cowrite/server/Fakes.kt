package dev.cowrite.server

import dev.cowrite.server.features.auth.AuthIntents
import dev.cowrite.server.features.auth.AuthRepository
import dev.cowrite.server.features.auth.AccountKey
import dev.cowrite.server.features.auth.RemovalResult
import dev.cowrite.server.features.auth.User
import dev.cowrite.server.features.collab.CollabIntents
import dev.cowrite.server.features.collab.CollabRepository
import dev.cowrite.server.features.collab.StoredUpdate
import dev.cowrite.server.features.documents.Document
import dev.cowrite.server.features.documents.DocumentsIntents
import dev.cowrite.server.features.documents.DocumentsRepository
import dev.cowrite.server.features.documents.Role
import dev.cowrite.server.features.health.HealthIntents
import dev.cowrite.server.features.health.HealthRepository
import dev.cowrite.server.features.instance.InstanceResponse
import dev.cowrite.server.features.oauth.Attempt
import dev.cowrite.server.features.oauth.LinkedIdentity
import dev.cowrite.server.features.oauth.OAuthRepository
import dev.cowrite.server.features.oauth.PendingCode
import dev.cowrite.server.features.oauth.ProviderIdentity
import dev.cowrite.server.kit.Ed25519
import java.util.concurrent.ConcurrentHashMap

/** In-memory stand-ins for the JDBC repositories, sharing one fake "database". */
class FakeDatabase {
    val users = ConcurrentHashMap<String, User>()
    val keys = ConcurrentHashMap<Long, Triple<Long, List<Byte>, Long>>() // id → (userId, DER, createdAt)
    val challenges = ConcurrentHashMap<String, Long>() // nonce → expiresAt
    val sessions = ConcurrentHashMap<String, Session>() // hex(tokenHash) → session
    val identities = ConcurrentHashMap<Long, Triple<Long, Pair<String, String>, String>>() // id → (userId, provider to subject, name)
    val attempts = ConcurrentHashMap<String, Pair<Attempt, Long>>() // state → (attempt, expiresAt)
    val codes = ConcurrentHashMap<String, Pair<PendingCode, Long>>() // hex(codeHash) → (pending, expiresAt)
    val tickets = ConcurrentHashMap<String, Triple<Long, String, Long>>() // hex(ticketHash) → (userId, documentId, expiresAt)

    data class Session(
        val userId: Long,
        val keyId: Long?,
        val identityId: Long?,
        val expiresAt: Long,
    )
    val documents = ConcurrentHashMap<String, Triple<String, Long?, Long>>() // id → (title, ownerId, updatedAt)
    val members = ConcurrentHashMap<Pair<String, Long>, Role>()
    val trashed = ConcurrentHashMap<String, Long>() // id → deletedAt
    val updates = ConcurrentHashMap<String, MutableList<StoredUpdate>>()
    private var nextUserId = 1L
    private var nextKeyId = 1L
    private var nextIdentityId = 1L

    private fun signInMethods(userId: Long) = keys.values.count { it.first == userId } + identities.values.count { it.first == userId }

    private fun newUser(username: String): User? =
        synchronized(users) {
            if (users.containsKey(username)) return null
            User(nextUserId++, username).also { users[username] = it }
        }

    fun userById(id: Long) = users.values.first { it.id == id }

    private fun hex(bytes: ByteArray) = java.util.HexFormat.of().formatHex(bytes)

    val auth =
        object : AuthRepository {
            override suspend fun createUser(
                username: String,
                publicKey: ByteArray,
                now: Long,
            ): Pair<User, Long>? {
                val user = newUser(username) ?: return null
                return user to addKeySync(user.id, publicKey, now).id
            }

            override suspend fun findUser(username: String) = users[username]

            override suspend fun keyInUse(publicKey: ByteArray) = keys.values.any { it.second == publicKey.toList() }

            override suspend fun findKey(
                userId: Long,
                publicKey: ByteArray,
            ) = keys.entries.firstOrNull { it.value.first == userId && it.value.second == publicKey.toList() }?.key

            override suspend fun listKeys(userId: Long) =
                keys.entries
                    .filter { it.value.first == userId }
                    .sortedBy { it.key }
                    .map { AccountKey(it.key, Ed25519.fingerprint(it.value.second.toByteArray()), it.value.third) }

            private fun addKeySync(
                userId: Long,
                publicKey: ByteArray,
                now: Long,
            ): AccountKey =
                synchronized(keys) {
                    val id = nextKeyId++
                    keys[id] = Triple(userId, publicKey.toList(), now)
                    AccountKey(id, Ed25519.fingerprint(publicKey), now)
                }

            override suspend fun addKey(
                userId: Long,
                publicKey: ByteArray,
                now: Long,
            ) = addKeySync(userId, publicKey, now)

            override suspend fun removeKey(
                userId: Long,
                keyId: Long,
            ): RemovalResult =
                synchronized(keys) {
                    val mine = keys.filterValues { it.first == userId }.keys
                    when {
                        keyId !in mine -> RemovalResult.NOT_FOUND
                        signInMethods(userId) == 1 -> RemovalResult.LAST_SIGN_IN_METHOD
                        else -> {
                            keys.remove(keyId)
                            sessions.values.removeIf { it.keyId == keyId }
                            RemovalResult.REMOVED
                        }
                    }
                }

            override suspend fun createChallenge(
                nonce: String,
                expiresAt: Long,
                now: Long,
            ) {
                challenges.values.removeIf { it <= now }
                challenges[nonce] = expiresAt
            }

            override suspend fun consumeChallenge(
                nonce: String,
                now: Long,
            ) = (challenges.remove(nonce) ?: 0) > now

            override suspend fun createSession(
                tokenHash: ByteArray,
                userId: Long,
                keyId: Long?,
                identityId: Long?,
                expiresAt: Long,
            ) {
                sessions[hex(tokenHash)] = Session(userId, keyId, identityId, expiresAt)
            }

            override suspend fun findSession(
                tokenHash: ByteArray,
                now: Long,
            ): User? {
                val session = sessions[hex(tokenHash)] ?: return null
                return if (session.expiresAt > now) userById(session.userId) else null
            }

            override suspend fun deleteSession(tokenHash: ByteArray) {
                sessions.remove(hex(tokenHash))
            }

            override suspend fun createTicket(
                ticketHash: ByteArray,
                userId: Long,
                documentId: String,
                expiresAt: Long,
                now: Long,
            ) {
                check(users.values.any { it.id == userId }) { "ws_tickets refers to users" }
                tickets[hex(ticketHash)] = Triple(userId, documentId, expiresAt)
            }

            override suspend fun consumeTicket(
                ticketHash: ByteArray,
                documentId: String,
                now: Long,
            ): User? {
                val (userId, forDocument, expiresAt) = tickets.remove(hex(ticketHash)) ?: return null
                return if (forDocument == documentId && expiresAt > now) users.values.firstOrNull { it.id == userId } else null
            }

            override suspend fun deleteUser(userId: Long): List<String> {
                val owned = documents.filterValues { it.second == userId }.keys.toList()
                owned.forEach { id ->
                    documents.remove(id)
                    trashed.remove(id)
                    updates.remove(id)
                    members.keys.removeIf { it.first == id }
                }
                members.keys.removeIf { it.second == userId }
                keys.values.removeIf { it.first == userId }
                identities.values.removeIf { it.first == userId }
                sessions.values.removeIf { it.userId == userId }
                tickets.values.removeIf { it.first == userId }
                users.values.removeIf { it.id == userId }
                return owned
            }
        }

    val oauth =
        object : OAuthRepository {
            override suspend fun createAttempt(
                state: String,
                attempt: Attempt,
                expiresAt: Long,
                now: Long,
            ) {
                attempts[state] = attempt to expiresAt
            }

            override suspend fun consumeAttempt(
                state: String,
                now: Long,
            ) = attempts.remove(state)?.takeIf { it.second > now }?.first

            override suspend fun createCode(
                codeHash: ByteArray,
                pending: PendingCode,
                expiresAt: Long,
                now: Long,
            ) {
                codes[hex(codeHash)] = pending to expiresAt
            }

            override suspend fun consumeCode(
                codeHash: ByteArray,
                now: Long,
            ) = codes.remove(hex(codeHash))?.takeIf { it.second > now }?.first

            override suspend fun findIdentity(
                provider: String,
                subject: String,
            ) = identities.entries.firstOrNull { it.value.second == provider to subject }?.let { userById(it.value.first) to it.key }

            private fun linkSync(
                userId: Long,
                provider: String,
                identity: ProviderIdentity,
            ): Long? =
                synchronized(identities) {
                    if (identities.values.any { it.second == provider to identity.subject }) return null
                    val id = nextIdentityId++
                    identities[id] = Triple(userId, provider to identity.subject, identity.name)
                    id
                }

            override suspend fun createUser(
                username: String,
                provider: String,
                identity: ProviderIdentity,
                now: Long,
            ): Pair<User, Long>? {
                val user = newUser(username) ?: return null
                return user to linkSync(user.id, provider, identity)!!
            }

            override suspend fun link(
                userId: Long,
                provider: String,
                identity: ProviderIdentity,
                now: Long,
            ) = linkSync(userId, provider, identity)

            override suspend fun listIdentities(userId: Long) =
                identities.entries
                    .filter { it.value.first == userId }
                    .sortedBy { it.key }
                    .map { LinkedIdentity(it.key, it.value.second.first, it.value.third, 0) }

            override suspend fun unlink(
                userId: Long,
                identityId: Long,
            ): RemovalResult =
                synchronized(keys) {
                    when {
                        identities[identityId]?.first != userId -> RemovalResult.NOT_FOUND
                        signInMethods(userId) == 1 -> RemovalResult.LAST_SIGN_IN_METHOD
                        else -> {
                            identities.remove(identityId)
                            sessions.values.removeIf { it.identityId == identityId }
                            RemovalResult.REMOVED
                        }
                    }
                }
        }

    val docs =
        object : DocumentsRepository {
            override suspend fun create(
                id: String,
                title: String,
                ownerId: Long?,
                now: Long,
            ): Document {
                documents[id] = Triple(title, ownerId, now)
                if (ownerId == null) return Document(id, title, null, Role.EDITOR, now)
                members[id to ownerId] = Role.OWNER
                return Document(id, title, userById(ownerId).username, Role.OWNER, now)
            }

            override suspend fun listFor(userId: Long) =
                members.entries
                    .filter { it.key.second == userId && !trashed.containsKey(it.key.first) }
                    .map { (key, role) ->
                        val (title, ownerId, updatedAt) = documents.getValue(key.first)
                        Document(key.first, title, ownerId?.let { userById(it).username }, role, updatedAt)
                    }.sortedByDescending { it.updatedAt }

            override suspend fun listAll() =
                documents
                    .filterKeys { !trashed.containsKey(it) }
                    .map { (id, doc) -> Document(id, doc.first, doc.second?.let { userById(it).username }, Role.EDITOR, doc.third) }
                    .sortedByDescending { it.updatedAt }

            override suspend fun exists(documentId: String) = documents.containsKey(documentId) && !trashed.containsKey(documentId)

            override suspend fun roleOf(
                documentId: String,
                userId: Long,
            ) = members[documentId to userId]?.takeIf { !trashed.containsKey(documentId) }

            override suspend fun setMember(
                documentId: String,
                userId: Long,
                role: Role,
            ) {
                members[documentId to userId] = role
            }

            override suspend fun userIdOf(username: String) = users[username]?.id

            override suspend fun removeMember(
                documentId: String,
                userId: Long,
            ): Boolean {
                if (members[documentId to userId] == Role.OWNER) return false
                return members.remove(documentId to userId) != null
            }

            override suspend fun transferOwnership(
                documentId: String,
                fromUserId: Long,
                toUserId: Long,
            ) {
                val (title, _, updatedAt) = documents.getValue(documentId)
                documents[documentId] = Triple(title, toUserId, updatedAt)
                members[documentId to fromUserId] = Role.EDITOR
                members[documentId to toUserId] = Role.OWNER
            }

            private fun owns(
                documentId: String,
                ownerId: Long?,
            ) = documents[documentId] != null && (ownerId == null || documents.getValue(documentId).second == ownerId)

            override suspend fun trash(
                documentId: String,
                ownerId: Long?,
                now: Long,
            ) = owns(documentId, ownerId) && trashed.putIfAbsent(documentId, now) == null

            override suspend fun restore(
                documentId: String,
                ownerId: Long?,
            ) = owns(documentId, ownerId) && trashed.remove(documentId) != null

            override suspend fun listTrash(ownerId: Long?) =
                trashed.entries
                    .filter { owns(it.key, ownerId) }
                    .map { (id, deletedAt) ->
                        val (title, owner, updatedAt) = documents.getValue(id)
                        val role = if (ownerId == null) Role.EDITOR else Role.OWNER
                        Document(id, title, owner?.let { userById(it).username }, role, updatedAt, deletedAt)
                    }.sortedByDescending { it.deletedAt }

            override suspend fun purgeTrash(before: Long) {
                trashed.filterValues { it < before }.keys.forEach { id ->
                    trashed.remove(id)
                    documents.remove(id)
                    members.keys.removeIf { it.first == id }
                    updates.remove(id)
                }
            }
        }

    val collab =
        object : CollabRepository {
            override suspend fun load(documentId: String) =
                synchronized(updates) { updates[documentId].orEmpty().sortedBy { it.seq } }

            override suspend fun append(
                documentId: String,
                seq: Long,
                data: ByteArray,
                now: Long,
            ) {
                synchronized(updates) {
                    val log = updates.getOrPut(documentId) { mutableListOf() }
                    check(log.none { it.seq == seq }) { "duplicate seq $seq" }
                    log += StoredUpdate(seq, data)
                }
            }

            override suspend fun compact(
                documentId: String,
                upTo: Long,
                snapshot: ByteArray,
            ) {
                synchronized(updates) {
                    val log = updates.getOrPut(documentId) { mutableListOf() }
                    log.removeAll { it.seq <= upTo }
                    log += StoredUpdate(upTo, snapshot)
                }
            }
        }
}


fun testDependencies(
    db: FakeDatabase = FakeDatabase(),
    compactAfter: Int = 200,
    accounts: Boolean = true,
    collab: CollabIntents = CollabIntents(db.collab, compactAfter = compactAfter),
) = Dependencies(
    instance = InstanceResponse(if (accounts) "accounts" else "none", emptyList()),
    health =
        HealthIntents(
            object : HealthRepository {
                override suspend fun pingDatabase() {}
            },
            "test",
        ),
    auth = AuthIntents(db.auth, accounts = accounts, collab = collab),
    documents = DocumentsIntents(db.docs, accounts = accounts, collab = collab),
    collab = collab,
)

/** Tests sign in far more often than people do; the rate limit itself has its own test. */
val testConfig = AppConfig.fromEnv(emptyMap()).copy(rateLimit = 10_000)
