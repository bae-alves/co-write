package dev.cowrite.server.db

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.sql.Connection
import java.sql.Timestamp
import javax.sql.DataSource

/** Plumbing shared by the JDBC repositories. Runs `block` with a pooled connection, off the request threads. */
suspend fun <T> DataSource.db(block: (Connection) -> T): T = withContext(Dispatchers.IO) { connection.use(block) }

/** Commits what `block` did, or rolls it all back if it throws. */
inline fun <T> Connection.transaction(block: () -> T): T {
    autoCommit = false
    try {
        return block().also { commit() }
    } catch (e: Exception) {
        rollback()
        throw e
    } finally {
        autoCommit = true
    }
}

/** Drops the rows of `table` whose `expires_at` has passed. */
fun Connection.deleteExpired(
    table: String,
    now: Long,
) {
    prepareStatement("DELETE FROM $table WHERE expires_at <= ?").use { statement ->
        statement.setTimestamp(1, Timestamp(now))
        statement.executeUpdate()
    }
}
