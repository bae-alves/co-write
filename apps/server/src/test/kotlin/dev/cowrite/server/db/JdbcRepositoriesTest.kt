package dev.cowrite.server.db

import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import dev.cowrite.server.features.auth.JdbcAuthRepository
import dev.cowrite.server.features.auth.RemovalResult
import dev.cowrite.server.features.collab.CollabIntents
import dev.cowrite.server.features.collab.JdbcCollabRepository
import dev.cowrite.server.features.collab.Peer
import dev.cowrite.server.features.documents.JdbcDocumentsRepository
import dev.cowrite.server.features.oauth.Attempt
import dev.cowrite.server.features.oauth.JdbcOAuthRepository
import dev.cowrite.server.features.oauth.PendingCode
import dev.cowrite.server.features.oauth.ProviderIdentity
import dev.cowrite.server.features.documents.Role
import dev.cowrite.server.kit.Ed25519
import dev.cowrite.server.kit.YProtocol
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Assumptions.assumeTrue
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.TestInstance
import java.sql.Connection
import java.sql.SQLException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicInteger
import javax.sql.DataSource
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Counts the connections it hands out, and lets them wait while it is closed. */
private class Gate(
    private val dataSource: DataSource,
) : DataSource by dataSource {
    @Volatile private var latch = CountDownLatch(0)
    val connections = AtomicInteger()

    fun close() {
        latch = CountDownLatch(1)
        connections.set(0)
    }

    fun open() = latch.countDown()

    override fun getConnection(): Connection {
        connections.incrementAndGet()
        latch.await()
        return dataSource.connection
    }
}

/**
 * The JDBC repositories against a real PostgreSQL. Skipped unless `TEST_DATABASE_URL` points at
 * a database the tests may wipe, e.g.
 * `TEST_DATABASE_URL=jdbc:postgresql://localhost:5432/cowrite_test ./gradlew test`.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class JdbcRepositoriesTest {
    private val url: String? = System.getenv("TEST_DATABASE_URL")
    private lateinit var dataSource: HikariDataSource

    @BeforeAll
    fun connect() {
        assumeTrue(url != null, "TEST_DATABASE_URL not set")
        dataSource =
            HikariDataSource(
                HikariConfig().apply {
                    jdbcUrl = url
                    username = System.getenv("TEST_DATABASE_USER") ?: "cowrite"
                    password = System.getenv("TEST_DATABASE_PASSWORD") ?: "cowrite"
                    maximumPoolSize = 2
                },
            )
    }

    @AfterAll
    fun disconnect() {
        if (::dataSource.isInitialized) dataSource.close()
    }

    @BeforeEach
    fun freshSchema() {
        dataSource.connection.use { connection ->
            connection.createStatement().use {
                it.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
            }
        }
        SchemaRepository(dataSource).migrate()
    }

    @Test
    fun `migrations run once`() {
        assertEquals(emptyList(), SchemaRepository(dataSource).migrate())
    }

    private fun key(n: Int) = ByteArray(44) { n.toByte() }

    @Test
    fun `users, keys and sessions`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            val (ana, anaKey) = auth.createUser("ana", key(1), now = 0)!!
            assertNull(auth.createUser("ana", key(2), now = 0), "usernames are unique")
            assertEquals(ana, auth.findUser("ana"))
            assertTrue(auth.keyInUse(key(1)))
            assertEquals(anaKey, auth.findKey(ana.id, key(1)))

            val token = byteArrayOf(1, 2, 3)
            auth.createSession(token, ana.id, anaKey, identityId = null, expiresAt = 2_000)
            assertEquals(ana, auth.findSession(token, now = 1_000))
            assertNull(auth.findSession(token, now = 3_000), "expired")
            auth.deleteSession(token)
            assertNull(auth.findSession(token, now = 1_000))

            // A second key; removing it ends the sessions made with it, but the last key stays.
            val second = auth.addKey(ana.id, key(2), now = 5)
            assertEquals(listOf(anaKey, second.id), auth.listKeys(ana.id).map { it.id })
            assertEquals(Ed25519.fingerprint(key(2)), auth.listKeys(ana.id).last().fingerprint)
            auth.createSession(token, ana.id, second.id, identityId = null, expiresAt = 2_000)
            assertEquals(RemovalResult.REMOVED, auth.removeKey(ana.id, second.id))
            assertNull(auth.findSession(token, now = 1_000))
            assertEquals(RemovalResult.LAST_SIGN_IN_METHOD, auth.removeKey(ana.id, anaKey))
            val (bo, _) = auth.createUser("bo", key(3), now = 0)!!
            assertEquals(RemovalResult.NOT_FOUND, auth.removeKey(bo.id, anaKey))
        }

    @Test
    fun `oauth attempts, codes and identities`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            val oauth = JdbcOAuthRepository(dataSource)
            oauth.createAttempt("s1", Attempt("github", 5555, "ch"), expiresAt = 2_000, now = 1_000)
            assertEquals(Attempt("github", 5555, "ch"), oauth.consumeAttempt("s1", now = 1_500))
            assertNull(oauth.consumeAttempt("s1", now = 1_500), "used")

            val pending = PendingCode("github", ProviderIdentity("42", "Ana"), "ch")
            oauth.createCode(byteArrayOf(9), pending, expiresAt = 2_000, now = 1_000)
            assertNull(oauth.consumeCode(byteArrayOf(9), now = 2_500), "expired")

            val (ana, identityId) = oauth.createUser("ana", "github", ProviderIdentity("42", "Ana"), now = 0)!!
            assertNull(oauth.createUser("ana", "github", ProviderIdentity("43", "x"), now = 0), "usernames are unique")
            assertEquals(ana to identityId, oauth.findIdentity("github", "42"))
            val (bo, _) = auth.createUser("bo", key(5), now = 0)!!
            assertNull(oauth.link(bo.id, "github", ProviderIdentity("42", "Ana"), now = 0), "one owner per identity")
            val boGitHub = oauth.link(bo.id, "github", ProviderIdentity("44", "bo"), now = 0)!!
            assertEquals(listOf("bo"), oauth.listIdentities(bo.id).map { it.name })

            // Sessions started by an identity end when it is unlinked; the last way in stays.
            val token = byteArrayOf(7)
            auth.createSession(token, bo.id, keyId = null, identityId = boGitHub, expiresAt = 2_000)
            assertEquals(RemovalResult.REMOVED, oauth.unlink(bo.id, boGitHub))
            assertNull(auth.findSession(token, now = 1_000))
            assertEquals(RemovalResult.LAST_SIGN_IN_METHOD, oauth.unlink(ana.id, identityId))
            assertEquals(RemovalResult.NOT_FOUND, oauth.unlink(bo.id, identityId))
            // An account with a key and an identity may drop either.
            val (cy, cyKey) = auth.createUser("cy", key(6), now = 0)!!
            oauth.link(cy.id, "github", ProviderIdentity("45", "cy"), now = 0)
            assertEquals(RemovalResult.REMOVED, auth.removeKey(cy.id, cyKey))
        }

    @Test
    fun `tickets, membership changes and account deletion`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            val docs = JdbcDocumentsRepository(dataSource)
            val log = JdbcCollabRepository(dataSource)
            val (ana, _) = auth.createUser("ana", key(1), now = 0)!!
            val (bo, _) = auth.createUser("bo", key(2), now = 0)!!
            docs.create("d1", "Ana's", ana.id, now = 0)
            docs.create("d2", "Bo's", bo.id, now = 0)
            log.append("d1", 1, byteArrayOf(1), now = 0)

            auth.createTicket(byteArrayOf(1), ana.id, "d1", expiresAt = 2_000, now = 1_000)
            assertNull(auth.consumeTicket(byteArrayOf(1), "d2", now = 1_500), "another document")
            auth.createTicket(byteArrayOf(2), ana.id, "d1", expiresAt = 2_000, now = 1_000)
            assertEquals(ana, auth.consumeTicket(byteArrayOf(2), "d1", now = 1_500))
            assertNull(auth.consumeTicket(byteArrayOf(2), "d1", now = 1_500), "used")

            docs.setMember("d2", ana.id, Role.EDITOR)
            assertFalse(docs.removeMember("d2", bo.id), "never the owner")
            docs.transferOwnership("d1", ana.id, bo.id)
            assertEquals(Role.OWNER, docs.roleOf("d1", bo.id))
            assertEquals(Role.EDITOR, docs.roleOf("d1", ana.id))
            docs.transferOwnership("d1", bo.id, ana.id)

            assertEquals(listOf("d1"), auth.deleteUser(ana.id))
            assertNull(auth.findUser("ana"))
            assertFalse(docs.exists("d1"))
            assertEquals(emptyList(), log.load("d1"))
            assertNull(docs.roleOf("d2", ana.id), "memberships go too")
            assertTrue(docs.exists("d2"))
        }

    @Test
    fun `challenges are single-use and expire`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            auth.createChallenge("n1", expiresAt = 2_000, now = 1_000)
            auth.createChallenge("n2", expiresAt = 2_000, now = 1_000)
            assertTrue(auth.consumeChallenge("n1", now = 1_500))
            assertFalse(auth.consumeChallenge("n1", now = 1_500), "used")
            assertFalse(auth.consumeChallenge("n2", now = 2_500), "expired")
            assertFalse(auth.consumeChallenge("nope", now = 1_500))
        }

    @Test
    fun `documents and members`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            val docs = JdbcDocumentsRepository(dataSource)
            val ana = auth.createUser("ana", key(1), now = 0)!!.first
            val bo = auth.createUser("bo", key(2), now = 0)!!.first

            val doc = docs.create("d1", "Plan", ana.id, now = 5_000)
            assertEquals("ana", doc.owner)
            assertEquals(Role.OWNER, docs.roleOf("d1", ana.id))
            assertNull(docs.roleOf("d1", bo.id))
            assertTrue(docs.exists("d1"))

            docs.setMember("d1", docs.userIdOf("bo")!!, Role.VIEWER)
            docs.setMember("d1", bo.id, Role.EDITOR)
            assertEquals(Role.EDITOR, docs.roleOf("d1", bo.id))
            assertEquals(listOf("d1"), docs.listFor(bo.id).map { it.id })
            assertEquals(5_000, docs.listFor(bo.id).single().updatedAt)

            // AUTH=none: nobody owns it, everyone edits it.
            val open = docs.create("d2", "Open", null, now = 6_000)
            assertNull(open.owner)
            assertEquals(listOf("d2" to Role.EDITOR, "d1" to Role.EDITOR), docs.listAll().map { it.id to it.role })
            assertEquals(listOf(null, "ana"), docs.listAll().map { it.owner })
        }

    @Test
    fun `trash, restore and purge`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            val docs = JdbcDocumentsRepository(dataSource)
            val collab = JdbcCollabRepository(dataSource)
            val ana = auth.createUser("ana", key(1), now = 0)!!.first
            val bo = auth.createUser("bo", key(2), now = 0)!!.first
            docs.create("d1", "Plan", ana.id, now = 1_000)
            docs.setMember("d1", bo.id, Role.EDITOR)
            collab.append("d1", 1, byteArrayOf(1), now = 1_000)

            assertFalse(docs.trash("d1", bo.id, now = 2_000), "only the owner")
            assertTrue(docs.trash("d1", ana.id, now = 2_000))
            assertFalse(docs.trash("d1", ana.id, now = 2_500), "already there")
            assertFalse(docs.exists("d1"))
            assertNull(docs.roleOf("d1", bo.id))
            assertEquals(emptyList(), docs.listFor(bo.id))
            assertEquals(listOf("d1" to 2_000L), docs.listTrash(ana.id).map { it.id to it.deletedAt })
            assertEquals(Role.OWNER, docs.listTrash(ana.id).single().role)
            assertEquals(emptyList(), docs.listTrash(bo.id))
            assertEquals(Role.EDITOR, docs.listTrash(null).single().role)

            assertFalse(docs.restore("d1", bo.id))
            assertTrue(docs.restore("d1", ana.id))
            assertEquals(Role.EDITOR, docs.roleOf("d1", bo.id))

            assertTrue(docs.trash("d1", null, now = 3_000), "AUTH=none: anyone")
            docs.purgeTrash(before = 3_000)
            assertEquals(1, docs.listTrash(null).size, "not yet")
            docs.purgeTrash(before = 3_001)
            assertEquals(emptyList(), docs.listTrash(null))
            assertTrue(collab.load("d1").isEmpty())
        }

    @Test
    fun `update log append, load and compaction`() =
        runBlocking {
            val auth = JdbcAuthRepository(dataSource)
            val docs = JdbcDocumentsRepository(dataSource)
            val log = JdbcCollabRepository(dataSource)
            val ana = auth.createUser("ana", key(1), now = 0)!!.first
            docs.create("d1", "Plan", ana.id, now = 0)

            log.append("d1", 1, byteArrayOf(1), now = 10)
            log.append("d1", 2, byteArrayOf(2), now = 20)
            log.append("d1", 3, byteArrayOf(3), now = 30)
            assertEquals(listOf(1L, 2L, 3L), log.load("d1").map { it.seq })
            assertEquals(30, docs.listFor(ana.id).single().updatedAt, "appends touch updated_at")

            log.compact("d1", upTo = 2, snapshot = byteArrayOf(1, 2))
            val after = log.load("d1")
            assertEquals(listOf(2L, 3L), after.map { it.seq })
            assertContentEquals(byteArrayOf(1, 2), after.first().data)

            // Compacting an empty prefix (seq 0) works too.
            log.compact("d1", upTo = 0, snapshot = byteArrayOf(0))
            assertEquals(listOf(0L, 2L, 3L), log.load("d1").map { it.seq })
        }

    /** Runs `edit` until it waits, so that the next one finds it waiting. */
    private fun <T> CoroutineScope.begin(edit: suspend () -> T) = async(start = CoroutineStart.UNDISPATCHED) { edit() }

    private suspend fun documents(vararg ids: String) {
        val ana = JdbcAuthRepository(dataSource).createUser("ana", key(1), now = 0)!!.first
        ids.forEach { JdbcDocumentsRepository(dataSource).create(it, it, ana.id, now = 0) }
    }

    @Test
    fun `edits that wait at the same time are stored together`() =
        runBlocking {
            val ids = List(50) { "d$it" }
            documents(*ids.toTypedArray())
            val gate = Gate(dataSource)
            val log = JdbcCollabRepository(gate)

            gate.close()
            val edits = ids.mapIndexed { i, id -> begin { log.append(id, 1, byteArrayOf(i.toByte()), now = 10L + i) } }
            assertTrue(edits.none { it.isCompleted }, "nobody is told that an edit is stored before it is")
            gate.open()
            edits.awaitAll()

            assertEquals(2, gate.connections.get(), "one for the first edit, one for all that came meanwhile")
            val updatedAt = JdbcDocumentsRepository(dataSource).listAll().associate { it.id to it.updatedAt }
            ids.forEachIndexed { i, id ->
                assertContentEquals(byteArrayOf(i.toByte()), log.load(id).single().data)
                assertEquals(10L + i, updatedAt[id])
            }
        }

    @Test
    fun `without a database, every edit that waits fails`() =
        runBlocking {
            val down =
                object : DataSource by dataSource {
                    override fun getConnection(): Connection = throw SQLException("down")
                }
            val log = JdbcCollabRepository(down)
            val edits = List(3) { begin { runCatching { log.append("d$it", 1, byteArrayOf(1), now = 10) } } }
            assertEquals(listOf(false, false, false), withTimeout(5_000) { edits.awaitAll() }.map { it.isSuccess })
        }

    @Test
    fun `an edit to a document that is gone fails alone`() =
        runBlocking {
            documents("d1", "d2", "d3")
            val gate = Gate(dataSource)
            val log = JdbcCollabRepository(gate)

            gate.close()
            val edits = listOf("d1", "d2", "gone", "d3").map { begin { runCatching { log.append(it, 1, byteArrayOf(1), now = 10) } } }
            gate.open()

            assertEquals(listOf(true, true, false, true), edits.awaitAll().map { it.isSuccess })
            assertEquals(listOf(1, 1, 0, 1), listOf("d1", "d2", "gone", "d3").map { log.load(it).size })
        }

    @Test
    fun `a connection that drops while its edit is stored does not break the room`() =
        runBlocking {
            documents("d1", "d2")
            val gate = Gate(dataSource)
            val log = JdbcCollabRepository(gate)
            val collab = CollabIntents(log)
            val (ana, bo) =
                List(2) {
                    object : Peer {
                        override val id = it.toLong()
                        override val userId = id

                        override fun send(frame: ByteArray) = Unit

                        override fun close(
                            code: Short,
                            reason: String,
                        ) = Unit
                    }
                }
            listOf("d1", "d2").forEach { id -> listOf(ana, bo).forEach { collab.join(id, it, canWrite = true) } }

            // In d1 while it is being stored, in d2 while it waits for its turn.
            gate.close()
            val dropped = listOf("d1", "d2").map { id -> launch(start = CoroutineStart.UNDISPATCHED) { collab.receive(id, ana, YProtocol.update(byteArrayOf(1))) } }
            dropped.forEach { it.cancel() }
            gate.open()
            dropped.forEach { it.join() }

            listOf("d1", "d2").forEach { id ->
                collab.receive(id, bo, YProtocol.update(byteArrayOf(2)))
                assertEquals(listOf(1L to 1, 2L to 2), log.load(id).map { it.seq to it.data.single().toInt() })
            }
        }
}
