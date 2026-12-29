package dev.cowrite.server.features.collab

import dev.cowrite.server.db.db
import dev.cowrite.server.db.transaction
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.sql.Connection
import java.sql.SQLException
import java.sql.Timestamp
import java.util.concurrent.ConcurrentLinkedQueue
import javax.sql.DataSource

/** The per-document Yjs update log. Updates are opaque bytes. */
interface CollabRepository {
    suspend fun load(documentId: String): List<StoredUpdate>

    /** Returns once the update is stored, even if the caller is cancelled meanwhile. */
    suspend fun append(
        documentId: String,
        seq: Long,
        data: ByteArray,
        now: Long,
    )

    /** Atomically replaces every update with seq ≤ `upTo` by `snapshot` (stored at seq `upTo`). */
    suspend fun compact(
        documentId: String,
        upTo: Long,
        snapshot: ByteArray,
    )
}

/** The only code in this feature that talks to PostgreSQL. */
class JdbcCollabRepository(
    private val dataSource: DataSource,
) : CollabRepository {
    override suspend fun load(documentId: String): List<StoredUpdate> =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT seq, data FROM document_updates WHERE document_id = ? ORDER BY seq").use { statement ->
                statement.setString(1, documentId)
                statement.executeQuery().use { rows ->
                    buildList { while (rows.next()) add(StoredUpdate(rows.getLong(1), rows.getBytes(2))) }
                }
            }
        }

    private class Append(
        val documentId: String,
        val seq: Long,
        val data: ByteArray,
        val now: Long,
    ) {
        val stored = CompletableDeferred<Unit>()
    }

    private val waiting = ConcurrentLinkedQueue<Append>()
    private val storing = Mutex()

    /**
     * Every commit waits for the disk, so there can't be one per keystroke: whoever gets the lock
     * stores all that is waiting, from every document. Not cancellable, as others may depend on it,
     * and the room has to know what is in its log.
     */
    override suspend fun append(
        documentId: String,
        seq: Long,
        data: ByteArray,
        now: Long,
    ) = withContext(NonCancellable) {
        val append = Append(documentId, seq, data, now)
        waiting += append
        storing.withLock {
            // Unless the one before has stored it along with its own.
            if (!append.stored.isCompleted) {
                val appends = generateSequence(waiting::poll).toList()
                try {
                    dataSource.db { connection -> store(connection, appends) }
                } catch (e: Throwable) {
                    appends.forEach { it.stored.completeExceptionally(e) }
                }
            }
        }
        append.stored.await()
    }

    private fun store(
        connection: Connection,
        appends: List<Append>,
    ) {
        try {
            connection.transaction {
                connection.prepareStatement("INSERT INTO document_updates (document_id, seq, data) VALUES (?, ?, ?)").use { statement ->
                    appends.forEach {
                        statement.setString(1, it.documentId)
                        statement.setLong(2, it.seq)
                        statement.setBytes(3, it.data)
                        statement.addBatch()
                    }
                    statement.executeBatch()
                }
                connection.prepareStatement("UPDATE documents SET updated_at = ? WHERE id = ?").use { statement ->
                    appends.forEach {
                        statement.setTimestamp(1, Timestamp(it.now))
                        statement.setString(2, it.documentId)
                        statement.addBatch()
                    }
                    statement.executeBatch()
                }
            }
            appends.forEach { it.stored.complete(Unit) }
        } catch (e: SQLException) {
            if (appends.size == 1) throw e
            // One of the documents may just have been deleted. That is no reason to fail the others.
            appends.forEach { append ->
                try {
                    store(connection, listOf(append))
                } catch (e: SQLException) {
                    append.stored.completeExceptionally(e)
                }
            }
        }
    }

    override suspend fun compact(
        documentId: String,
        upTo: Long,
        snapshot: ByteArray,
    ) {
        dataSource.db { connection ->
            connection.transaction {
                connection.prepareStatement("DELETE FROM document_updates WHERE document_id = ? AND seq <= ?").use { statement ->
                    statement.setString(1, documentId)
                    statement.setLong(2, upTo)
                    statement.executeUpdate()
                }
                connection.prepareStatement("INSERT INTO document_updates (document_id, seq, data) VALUES (?, ?, ?)").use { statement ->
                    statement.setString(1, documentId)
                    statement.setLong(2, upTo)
                    statement.setBytes(3, snapshot)
                    statement.executeUpdate()
                }
            }
        }
    }
}
