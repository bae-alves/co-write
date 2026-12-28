package dev.cowrite.server.features.documents

import dev.cowrite.server.db.db
import dev.cowrite.server.db.transaction
import java.sql.ResultSet
import java.sql.Timestamp
import java.sql.Types
import javax.sql.DataSource

interface DocumentsRepository {
    /** Creates the document and makes `ownerId` its owner; null creates an ownerless one (`AUTH=none`). */
    suspend fun create(
        id: String,
        title: String,
        ownerId: Long?,
        now: Long,
    ): Document

    /** Documents in the trash are left out of the lists, and do not exist for [exists] and [roleOf]. */
    suspend fun listFor(userId: Long): List<Document>

    /** Every document, each with the editor role (`AUTH=none`). */
    suspend fun listAll(): List<Document>

    suspend fun exists(documentId: String): Boolean

    /** The user's role on the document, or null if they are not a member. */
    suspend fun roleOf(
        documentId: String,
        userId: Long,
    ): Role?

    /** Adds the user or changes their role. */
    suspend fun setMember(
        documentId: String,
        userId: Long,
        role: Role,
    )

    suspend fun userIdOf(username: String): Long?

    /** Removes the membership; false if there was none. */
    suspend fun removeMember(
        documentId: String,
        userId: Long,
    ): Boolean

    /** Makes `toUserId` the owner (adding them if needed); the previous owner stays as an editor. */
    suspend fun transferOwnership(
        documentId: String,
        fromUserId: Long,
        toUserId: Long,
    )

    /** Moves the document to the trash if `ownerId` owns it (null: whoever owns it); false if it did not. */
    suspend fun trash(
        documentId: String,
        ownerId: Long?,
        now: Long,
    ): Boolean

    /** Takes the document out of the trash if `ownerId` owns it (null: whoever owns it); false if it did not. */
    suspend fun restore(
        documentId: String,
        ownerId: Long?,
    ): Boolean

    /** The documents in the trash that `ownerId` owns, or all of them when null; most recently deleted first. */
    suspend fun listTrash(ownerId: Long?): List<Document>

    /** Deletes for good, with their members and update logs, the documents put in the trash before `before`. */
    suspend fun purgeTrash(before: Long)
}

/** The only code in this feature that talks to PostgreSQL. */
class JdbcDocumentsRepository(
    private val dataSource: DataSource,
) : DocumentsRepository {
    private fun ResultSet.toDocument() =
        Document(
            id = getString("id"),
            title = getString("title"),
            owner = getString("owner"),
            role = Role.fromWire(getString("role")) ?: Role.VIEWER,
            updatedAt = getTimestamp("updated_at").time,
        )

    override suspend fun create(
        id: String,
        title: String,
        ownerId: Long?,
        now: Long,
    ): Document =
        dataSource.db { connection ->
            connection.transaction {
                connection
                    .prepareStatement("INSERT INTO documents (id, title, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
                    .use { statement ->
                        statement.setString(1, id)
                        statement.setString(2, title)
                        statement.setObject(3, ownerId, Types.BIGINT)
                        statement.setTimestamp(4, Timestamp(now))
                        statement.setTimestamp(5, Timestamp(now))
                        statement.executeUpdate()
                    }
                if (ownerId == null) return@transaction Document(id, title, null, Role.EDITOR, now)
                connection.prepareStatement("INSERT INTO document_members (document_id, user_id, role) VALUES (?, ?, 'owner')").use { statement ->
                    statement.setString(1, id)
                    statement.setLong(2, ownerId)
                    statement.executeUpdate()
                }
                val owner =
                    connection.prepareStatement("SELECT username FROM users WHERE id = ?").use { statement ->
                        statement.setLong(1, ownerId)
                        statement.executeQuery().use { rows ->
                            rows.next()
                            rows.getString(1)
                        }
                    }
                Document(id, title, owner, Role.OWNER, now)
            }
        }

    override suspend fun listFor(userId: Long): List<Document> =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    SELECT d.id, d.title, o.username AS owner, m.role, d.updated_at
                    FROM document_members m
                    JOIN documents d ON d.id = m.document_id
                    LEFT JOIN users o ON o.id = d.owner_id
                    WHERE m.user_id = ? AND d.deleted_at IS NULL
                    ORDER BY d.updated_at DESC
                    """.trimIndent(),
                ).use { statement ->
                    statement.setLong(1, userId)
                    statement.executeQuery().use { rows ->
                        buildList { while (rows.next()) add(rows.toDocument()) }
                    }
                }
        }

    override suspend fun listAll(): List<Document> =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    SELECT d.id, d.title, o.username AS owner, 'editor' AS role, d.updated_at
                    FROM documents d LEFT JOIN users o ON o.id = d.owner_id
                    WHERE d.deleted_at IS NULL
                    ORDER BY d.updated_at DESC
                    """.trimIndent(),
                ).use { statement ->
                    statement.executeQuery().use { rows ->
                        buildList { while (rows.next()) add(rows.toDocument()) }
                    }
                }
        }

    override suspend fun exists(documentId: String): Boolean =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NULL").use { statement ->
                statement.setString(1, documentId)
                statement.executeQuery().use { it.next() }
            }
        }

    override suspend fun roleOf(
        documentId: String,
        userId: Long,
    ): Role? =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    SELECT m.role FROM document_members m JOIN documents d ON d.id = m.document_id
                    WHERE m.document_id = ? AND m.user_id = ? AND d.deleted_at IS NULL
                    """.trimIndent(),
                ).use { statement ->
                statement.setString(1, documentId)
                statement.setLong(2, userId)
                statement.executeQuery().use { rows -> if (rows.next()) Role.fromWire(rows.getString(1)) else null }
            }
        }

    override suspend fun setMember(
        documentId: String,
        userId: Long,
        role: Role,
    ) {
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    INSERT INTO document_members (document_id, user_id, role) VALUES (?, ?, ?)
                    ON CONFLICT (document_id, user_id) DO UPDATE SET role = EXCLUDED.role
                    """.trimIndent(),
                ).use { statement ->
                    statement.setString(1, documentId)
                    statement.setLong(2, userId)
                    statement.setString(3, role.wire)
                    statement.executeUpdate()
                }
        }
    }

    override suspend fun userIdOf(username: String): Long? =
        dataSource.db { connection ->
            connection.prepareStatement("SELECT id FROM users WHERE username = ?").use { statement ->
                statement.setString(1, username)
                statement.executeQuery().use { rows -> if (rows.next()) rows.getLong(1) else null }
            }
        }

    override suspend fun removeMember(
        documentId: String,
        userId: Long,
    ): Boolean =
        dataSource.db { connection ->
            connection.prepareStatement("DELETE FROM document_members WHERE document_id = ? AND user_id = ? AND role <> 'owner'").use { statement ->
                statement.setString(1, documentId)
                statement.setLong(2, userId)
                statement.executeUpdate() > 0
            }
        }

    override suspend fun transferOwnership(
        documentId: String,
        fromUserId: Long,
        toUserId: Long,
    ) {
        dataSource.db { connection ->
            connection.transaction {
                connection.prepareStatement("UPDATE documents SET owner_id = ? WHERE id = ?").use { statement ->
                    statement.setLong(1, toUserId)
                    statement.setString(2, documentId)
                    statement.executeUpdate()
                }
                connection.prepareStatement("UPDATE document_members SET role = 'editor' WHERE document_id = ? AND user_id = ?").use { statement ->
                    statement.setString(1, documentId)
                    statement.setLong(2, fromUserId)
                    statement.executeUpdate()
                }
                connection
                    .prepareStatement(
                        """
                        INSERT INTO document_members (document_id, user_id, role) VALUES (?, ?, 'owner')
                        ON CONFLICT (document_id, user_id) DO UPDATE SET role = 'owner'
                        """.trimIndent(),
                    ).use { statement ->
                        statement.setString(1, documentId)
                        statement.setLong(2, toUserId)
                        statement.executeUpdate()
                    }
            }
        }
    }

    override suspend fun trash(
        documentId: String,
        ownerId: Long?,
        now: Long,
    ): Boolean =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    "UPDATE documents SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL AND (?::bigint IS NULL OR owner_id = ?)",
                ).use { statement ->
                    statement.setTimestamp(1, Timestamp(now))
                    statement.setString(2, documentId)
                    statement.setObject(3, ownerId, Types.BIGINT)
                    statement.setObject(4, ownerId, Types.BIGINT)
                    statement.executeUpdate() > 0
                }
        }

    override suspend fun restore(
        documentId: String,
        ownerId: Long?,
    ): Boolean =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    "UPDATE documents SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL AND (?::bigint IS NULL OR owner_id = ?)",
                ).use { statement ->
                    statement.setString(1, documentId)
                    statement.setObject(2, ownerId, Types.BIGINT)
                    statement.setObject(3, ownerId, Types.BIGINT)
                    statement.executeUpdate() > 0
                }
        }

    override suspend fun listTrash(ownerId: Long?): List<Document> =
        dataSource.db { connection ->
            connection
                .prepareStatement(
                    """
                    SELECT d.id, d.title, o.username AS owner, CASE WHEN ?::bigint IS NULL THEN 'editor' ELSE 'owner' END AS role,
                           d.updated_at, d.deleted_at
                    FROM documents d LEFT JOIN users o ON o.id = d.owner_id
                    WHERE d.deleted_at IS NOT NULL AND (?::bigint IS NULL OR d.owner_id = ?)
                    ORDER BY d.deleted_at DESC
                    """.trimIndent(),
                ).use { statement ->
                    statement.setObject(1, ownerId, Types.BIGINT)
                    statement.setObject(2, ownerId, Types.BIGINT)
                    statement.setObject(3, ownerId, Types.BIGINT)
                    statement.executeQuery().use { rows ->
                        buildList { while (rows.next()) add(rows.toDocument().copy(deletedAt = rows.getTimestamp("deleted_at").time)) }
                    }
                }
        }

    override suspend fun purgeTrash(before: Long) {
        dataSource.db { connection ->
            // Members and the update log go with it (ON DELETE CASCADE).
            connection.prepareStatement("DELETE FROM documents WHERE deleted_at < ?").use { statement ->
                statement.setTimestamp(1, Timestamp(before))
                statement.executeUpdate()
            }
        }
    }
}
