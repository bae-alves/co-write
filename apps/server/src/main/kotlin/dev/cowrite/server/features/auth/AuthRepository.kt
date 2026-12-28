package dev.cowrite.server.features.auth

import dev.cowrite.server.kit.Ed25519
import dev.cowrite.server.db.db
import dev.cowrite.server.db.deleteExpired
import dev.cowrite.server.db.transaction
import org.postgresql.util.PSQLException
import java.sql.Connection
import java.sql.Timestamp
import java.sql.Types
import javax.sql.DataSource

interface AuthRepository {
    /** Creates the user with their first key; null when the username is taken. Returns the key's id too. */
    suspend fun createUser(
        username: String,
        publicKey: ByteArray,
        now: Long,
    ): Pair<User, Long>?

    suspend fun findUser(username: String): User?

    suspend fun keyInUse(publicKey: ByteArray): Boolean

    /** The id of `userId`'s key with these bytes, or null. */
    suspend fun findKey(
        userId: Long,
        publicKey: ByteArray,
    ): Long?

    suspend fun listKeys(userId: Long): List<AccountKey>

    suspend fun addKey(
        userId: Long,
        publicKey: ByteArray,
        now: Long,
    ): AccountKey

    /** Deletes the key (and, through it, its sessions) unless it is the account's last way in: keys and OAuth identities count. */
    suspend fun removeKey(
        userId: Long,
        keyId: Long,
    ): RemovalResult

    /** Stores a nonce; expired ones are dropped on the way. */
    suspend fun createChallenge(
        nonce: String,
        expiresAt: Long,
        now: Long,
    )

    /** Deletes the nonce; true if it existed and had not expired. */
    suspend fun consumeChallenge(
        nonce: String,
        now: Long,
    ): Boolean

    /** A session remembers the key or OAuth identity it was started with; removing that ends it. */
    suspend fun createSession(
        tokenHash: ByteArray,
        userId: Long,
        keyId: Long?,
        identityId: Long?,
        expiresAt: Long,
    )

    /** The user owning an unexpired session with this token hash. */
    suspend fun findSession(
        tokenHash: ByteArray,
        now: Long,
    ): User?

    suspend fun deleteSession(tokenHash: ByteArray)

    /** Stores a WebSocket ticket for one document; expired ones are dropped on the way. */
    suspend fun createTicket(
        ticketHash: ByteArray,
        userId: Long,
        documentId: String,
        expiresAt: Long,
        now: Long,
    )

    /** Deletes the ticket; its user if it existed, was for this document and had not expired. */
    suspend fun consumeTicket(
        ticketHash: ByteArray,
        documentId: String,
        now: Long,
    ): User?

    /**
     * Deletes the account with its keys, identities, sessions and memberships, and the documents
     * it owns. Returns those documents' ids.
     */
    suspend fun deleteUser(userId: Long): List<String>
}

/** The only code in this feature that talks to PostgreSQL. */
class JdbcAuthRepository(
    private val dataSource: DataSource,
) : AuthRepository {
    private fun Connection.insertKey(
        userId: Long,
        publicKey: ByteArray,
        now: Long,
    ): Long =
        prepareStatement("INSERT INTO account_keys (user_id, public_key, created_at) VALUES (?, ?, ?) RETURNING id").use { statement ->
            statement.setLong(1, userId)
            statement.setBytes(2, publicKey)
            statement.setTimestamp(3, Timestamp(now))
            statement.executeQuery().use { rows ->
                rows.next()
                rows.getLong(1)
            }
        }

    override suspend fun createUser(
        username: String,
        publicKey: ByteArray,
        now: Long,
    ): Pair<User, Long>? =
        dataSource.db { connection ->
            try {
                connection.transaction {
                    val id = connection.insertUser(username, now)
                    User(id, username) to connection.insertKey(id, publicKey, now)
                }
            } catch (e: PSQLException) {
                if (e.serverErrorMessage?.constraint == "users_username_key") null else throw e
            }
        }

    override suspend fun findUser(username: String): User? =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT id, username FROM users WHERE username = ?").use { statement ->
                statement.setString(1, username)
                statement.executeQuery().use { rows -> if (rows.next()) User(rows.getLong(1), rows.getString(2)) else null }
            }
        }

    override suspend fun keyInUse(publicKey: ByteArray): Boolean =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT 1 FROM account_keys WHERE public_key = ?").use { statement ->
                statement.setBytes(1, publicKey)
                statement.executeQuery().use { it.next() }
            }
        }

    override suspend fun findKey(
        userId: Long,
        publicKey: ByteArray,
    ): Long? =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT id FROM account_keys WHERE user_id = ? AND public_key = ?").use { statement ->
                statement.setLong(1, userId)
                statement.setBytes(2, publicKey)
                statement.executeQuery().use { rows -> if (rows.next()) rows.getLong(1) else null }
            }
        }

    override suspend fun listKeys(userId: Long): List<AccountKey> =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT id, public_key, created_at FROM account_keys WHERE user_id = ? ORDER BY id").use { statement ->
                statement.setLong(1, userId)
                statement.executeQuery().use { rows ->
                    buildList {
                        while (rows.next()) {
                            add(AccountKey(rows.getLong(1), Ed25519.fingerprint(rows.getBytes(2)), rows.getTimestamp(3).time))
                        }
                    }
                }
            }
        }

    override suspend fun addKey(
        userId: Long,
        publicKey: ByteArray,
        now: Long,
    ): AccountKey =
        dataSource.db { connection -> AccountKey(connection.insertKey(userId, publicKey, now), Ed25519.fingerprint(publicKey), now) }

    override suspend fun removeKey(
        userId: Long,
        keyId: Long,
    ): RemovalResult = dataSource.db { connection -> connection.removeSignInMethod("account_keys", userId, keyId) }

    override suspend fun createChallenge(
        nonce: String,
        expiresAt: Long,
        now: Long,
    ) {
        dataSource.db { connection ->
            connection.deleteExpired("login_challenges", now)
            connection.prepareStatement("INSERT INTO login_challenges (nonce, expires_at) VALUES (?, ?)").use { statement ->
                statement.setString(1, nonce)
                statement.setTimestamp(2, Timestamp(expiresAt))
                statement.executeUpdate()
            }
        }
    }

    override suspend fun consumeChallenge(
        nonce: String,
        now: Long,
    ): Boolean =
        dataSource.db { connection ->
            connection.prepareStatement("DELETE FROM login_challenges WHERE nonce = ? RETURNING expires_at").use { statement ->
                statement.setString(1, nonce)
                statement.executeQuery().use { rows -> rows.next() && rows.getTimestamp(1).time > now }
            }
        }

    override suspend fun createSession(
        tokenHash: ByteArray,
        userId: Long,
        keyId: Long?,
        identityId: Long?,
        expiresAt: Long,
    ) {
        dataSource.db { connection ->
            connection
                .prepareStatement("INSERT INTO sessions (token_hash, user_id, key_id, identity_id, expires_at) VALUES (?, ?, ?, ?, ?)")
                .use { statement ->
                statement.setBytes(1, tokenHash)
                statement.setLong(2, userId)
                statement.setObject(3, keyId, Types.BIGINT)
                statement.setObject(4, identityId, Types.BIGINT)
                statement.setTimestamp(5, Timestamp(expiresAt))
                statement.executeUpdate()
            }
        }
    }

    override suspend fun findSession(
        tokenHash: ByteArray,
        now: Long,
    ): User? =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND s.expires_at > ?
                    """.trimIndent(),
                ).use { statement ->
                    statement.setBytes(1, tokenHash)
                    statement.setTimestamp(2, Timestamp(now))
                    statement.executeQuery().use { rows ->
                        if (rows.next()) User(rows.getLong(1), rows.getString(2)) else null
                    }
                }
        }

    override suspend fun deleteSession(tokenHash: ByteArray) {
        dataSource.db { connection ->
            connection.prepareStatement("DELETE FROM sessions WHERE token_hash = ?").use { statement ->
                statement.setBytes(1, tokenHash)
                statement.executeUpdate()
            }
        }
    }

    override suspend fun createTicket(
        ticketHash: ByteArray,
        userId: Long,
        documentId: String,
        expiresAt: Long,
        now: Long,
    ) {
        dataSource.db { connection ->
            connection.deleteExpired("ws_tickets", now)
            connection.prepareStatement("INSERT INTO ws_tickets (ticket_hash, user_id, document_id, expires_at) VALUES (?, ?, ?, ?)")
                .use { statement ->
                    statement.setBytes(1, ticketHash)
                    statement.setLong(2, userId)
                    statement.setString(3, documentId)
                    statement.setTimestamp(4, Timestamp(expiresAt))
                    statement.executeUpdate()
                }
        }
    }

    override suspend fun consumeTicket(
        ticketHash: ByteArray,
        documentId: String,
        now: Long,
    ): User? =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    WITH used AS (DELETE FROM ws_tickets WHERE ticket_hash = ? RETURNING user_id, document_id, expires_at)
                    SELECT u.id, u.username FROM used JOIN users u ON u.id = used.user_id
                    WHERE used.document_id = ? AND used.expires_at > ?
                    """.trimIndent(),
                ).use { statement ->
                    statement.setBytes(1, ticketHash)
                    statement.setString(2, documentId)
                    statement.setTimestamp(3, Timestamp(now))
                    statement.executeQuery().use { rows -> if (rows.next()) User(rows.getLong(1), rows.getString(2)) else null }
                }
        }

    override suspend fun deleteUser(userId: Long): List<String> =
        dataSource.db { connection ->
            connection.transaction {
                val owned =
                    connection.prepareStatement("SELECT id FROM documents WHERE owner_id = ?").use { statement ->
                        statement.setLong(1, userId)
                        statement.executeQuery().use { rows -> buildList { while (rows.next()) add(rows.getString(1)) } }
                    }
                // Everything else hangs off the user: keys, identities, sessions, tickets, memberships, owned documents.
                connection.prepareStatement("DELETE FROM users WHERE id = ?").use { statement ->
                    statement.setLong(1, userId)
                    statement.executeUpdate()
                }
                owned
            }
        }
}

/** Inserts the account row; the caller adds its first way in, in the same transaction. */
internal fun Connection.insertUser(
    username: String,
    now: Long,
): Long =
    prepareStatement("INSERT INTO users (username, created_at) VALUES (?, ?) RETURNING id").use { statement ->
        statement.setString(1, username)
        statement.setTimestamp(2, Timestamp(now))
        statement.executeQuery().use { rows ->
            rows.next()
            rows.getLong(1)
        }
    }

/** Deletes the account's key or OAuth identity `id` from `table`, unless it is the account's last way in. */
internal fun Connection.removeSignInMethod(
    table: String,
    userId: Long,
    id: Long,
): RemovalResult =
    transaction {
        // Lock all the account's sign-in methods (always in this order), so two removals cannot both pass the count.
        val methods =
            listOf("account_keys", "oauth_identities").associateWith { owned ->
                prepareStatement("SELECT id FROM $owned WHERE user_id = ? FOR UPDATE").use { statement ->
                    statement.setLong(1, userId)
                    statement.executeQuery().use { rows -> buildList { while (rows.next()) add(rows.getLong(1)) } }
                }
            }
        when {
            id !in methods.getValue(table) -> RemovalResult.NOT_FOUND
            methods.values.sumOf { it.size } == 1 -> RemovalResult.LAST_SIGN_IN_METHOD
            else -> {
                prepareStatement("DELETE FROM $table WHERE id = ?").use { statement ->
                    statement.setLong(1, id)
                    statement.executeUpdate()
                }
                RemovalResult.REMOVED
            }
        }
    }
