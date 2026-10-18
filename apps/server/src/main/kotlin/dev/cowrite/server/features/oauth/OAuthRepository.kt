package dev.cowrite.server.features.oauth

import dev.cowrite.server.features.auth.RemovalResult
import dev.cowrite.server.features.auth.User
import dev.cowrite.server.features.auth.insertUser
import dev.cowrite.server.features.auth.removeSignInMethod
import dev.cowrite.server.db.db
import dev.cowrite.server.db.deleteExpired
import dev.cowrite.server.db.transaction
import org.postgresql.util.PSQLException
import java.sql.Connection
import java.sql.Timestamp
import javax.sql.DataSource

/** OAuth's state in the database: attempts in flight, one-time codes, linked identities. */
interface OAuthRepository {
    /** Stores an attempt; expired ones are dropped on the way. */
    suspend fun createAttempt(
        state: String,
        attempt: Attempt,
        expiresAt: Long,
        now: Long,
    )

    /** Deletes and returns the attempt, if it existed and had not expired. */
    suspend fun consumeAttempt(
        state: String,
        now: Long,
    ): Attempt?

    suspend fun createCode(
        codeHash: ByteArray,
        pending: PendingCode,
        expiresAt: Long,
        now: Long,
    )

    /** Deletes and returns the pending code, if it existed and had not expired. */
    suspend fun consumeCode(
        codeHash: ByteArray,
        now: Long,
    ): PendingCode?

    /** The account this identity signs in to, and the identity's id. */
    suspend fun findIdentity(
        provider: String,
        subject: String,
    ): Pair<User, Long>?

    /** Creates an account that signs in with this identity; null when the username is taken. */
    suspend fun createUser(
        username: String,
        provider: String,
        identity: ProviderIdentity,
        now: Long,
    ): Pair<User, Long>?

    /** Links the identity to the account; null when it already belongs to one. */
    suspend fun link(
        userId: Long,
        provider: String,
        identity: ProviderIdentity,
        now: Long,
    ): Long?

    suspend fun listIdentities(userId: Long): List<LinkedIdentity>

    /** Unlinks (ending the sessions it started), unless it is the account's last way in. */
    suspend fun unlink(
        userId: Long,
        identityId: Long,
    ): RemovalResult
}

/** The only code in this feature that talks to PostgreSQL. */
class JdbcOAuthRepository(
    private val dataSource: DataSource,
) : OAuthRepository {
    private fun Connection.insertIdentity(
        userId: Long,
        provider: String,
        identity: ProviderIdentity,
        now: Long,
    ): Long =
        prepareStatement("INSERT INTO oauth_identities (user_id, provider, subject, name, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
            .use { statement ->
                statement.setLong(1, userId)
                statement.setString(2, provider)
                statement.setString(3, identity.subject)
                statement.setString(4, identity.name)
                statement.setTimestamp(5, Timestamp(now))
                statement.executeQuery().use { rows ->
                    rows.next()
                    rows.getLong(1)
                }
            }

    private fun PSQLException.violates(constraint: String) = serverErrorMessage?.constraint == constraint

    override suspend fun createAttempt(
        state: String,
        attempt: Attempt,
        expiresAt: Long,
        now: Long,
    ) {
        dataSource.db { connection ->
            connection.deleteExpired("oauth_attempts", now)
            connection.prepareStatement("INSERT INTO oauth_attempts (state, provider, port, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?)")
                .use { statement ->
                    statement.setString(1, state)
                    statement.setString(2, attempt.provider)
                    statement.setInt(3, attempt.port)
                    statement.setString(4, attempt.codeChallenge)
                    statement.setTimestamp(5, Timestamp(expiresAt))
                    statement.executeUpdate()
                }
        }
    }

    override suspend fun consumeAttempt(
        state: String,
        now: Long,
    ): Attempt? =
        dataSource.db { connection ->
            connection.prepareStatement("DELETE FROM oauth_attempts WHERE state = ? RETURNING provider, port, code_challenge, expires_at")
                .use { statement ->
                    statement.setString(1, state)
                    statement.executeQuery().use { rows ->
                        if (rows.next() && rows.getTimestamp(4).time > now) {
                            Attempt(rows.getString(1), rows.getInt(2), rows.getString(3))
                        } else {
                            null
                        }
                    }
                }
        }

    override suspend fun createCode(
        codeHash: ByteArray,
        pending: PendingCode,
        expiresAt: Long,
        now: Long,
    ) {
        dataSource.db { connection ->
            connection.deleteExpired("oauth_codes", now)
            connection
                .prepareStatement(
                    "INSERT INTO oauth_codes (code_hash, provider, subject, name, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
                ).use { statement ->
                    statement.setBytes(1, codeHash)
                    statement.setString(2, pending.provider)
                    statement.setString(3, pending.identity.subject)
                    statement.setString(4, pending.identity.name)
                    statement.setString(5, pending.codeChallenge)
                    statement.setTimestamp(6, Timestamp(expiresAt))
                    statement.executeUpdate()
                }
        }
    }

    override suspend fun consumeCode(
        codeHash: ByteArray,
        now: Long,
    ): PendingCode? =
        dataSource.db { connection ->
            connection
                .prepareStatement("DELETE FROM oauth_codes WHERE code_hash = ? RETURNING provider, subject, name, code_challenge, expires_at")
                .use { statement ->
                    statement.setBytes(1, codeHash)
                    statement.executeQuery().use { rows ->
                        if (rows.next() && rows.getTimestamp(5).time > now) {
                            PendingCode(rows.getString(1), ProviderIdentity(rows.getString(2), rows.getString(3)), rows.getString(4))
                        } else {
                            null
                        }
                    }
                }
        }

    override suspend fun findIdentity(
        provider: String,
        subject: String,
    ): Pair<User, Long>? =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    SELECT u.id, u.username, i.id FROM oauth_identities i JOIN users u ON u.id = i.user_id
                    WHERE i.provider = ? AND i.subject = ?
                    """.trimIndent(),
                ).use { statement ->
                    statement.setString(1, provider)
                    statement.setString(2, subject)
                    statement.executeQuery().use { rows ->
                        if (rows.next()) User(rows.getLong(1), rows.getString(2)) to rows.getLong(3) else null
                    }
                }
        }

    override suspend fun createUser(
        username: String,
        provider: String,
        identity: ProviderIdentity,
        now: Long,
    ): Pair<User, Long>? =
        dataSource.db { connection ->
            try {
                connection.transaction {
                    val id = connection.insertUser(username, now)
                    User(id, username) to connection.insertIdentity(id, provider, identity, now)
                }
            } catch (e: PSQLException) {
                if (e.violates("users_username_key")) null else throw e
            }
        }

    override suspend fun link(
        userId: Long,
        provider: String,
        identity: ProviderIdentity,
        now: Long,
    ): Long? =
        dataSource.db { connection ->
            try {
                connection.insertIdentity(userId, provider, identity, now)
            } catch (e: PSQLException) {
                if (e.violates("oauth_identities_provider_subject_key")) null else throw e
            }
        }

    override suspend fun listIdentities(userId: Long): List<LinkedIdentity> =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT id, provider, name, created_at FROM oauth_identities WHERE user_id = ? ORDER BY id")
                .use { statement ->
                    statement.setLong(1, userId)
                    statement.executeQuery().use { rows ->
                        buildList {
                            while (rows.next()) {
                                add(LinkedIdentity(rows.getLong(1), rows.getString(2), rows.getString(3), rows.getTimestamp(4).time))
                            }
                        }
                    }
                }
        }

    override suspend fun unlink(
        userId: Long,
        identityId: Long,
    ): RemovalResult = dataSource.db { connection -> connection.removeSignInMethod("oauth_identities", userId, identityId) }
}
