package dev.cowrite.server.kit

import dev.cowrite.server.FakeDatabase
import dev.cowrite.server.features.collab.CollabIntents
import dev.cowrite.server.features.collab.Peer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.HexFormat
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * The parsers read bytes that clients send, and decide what may be deleted. Real Yjs made the
 * sessions, and says what is lost (see `generate-fuzz-fixtures.mjs`); then their bytes get broken.
 *
 * Every run does the same. To look further, give another seed, more runs, or other sessions:
 *
 *   FUZZ_SEED=7 FUZZ_RUNS=2000000 FUZZ_FIXTURES=/tmp/more.json ./gradlew test --tests '*YjsFuzzTest'
 */
class YjsFuzzTest {
    private class Snapshot(
        val update: ByteArray,
        val complete: Boolean,
        val loses: Boolean,
    )

    private class Session(
        val replaced: List<ByteArray>,
        val snapshots: List<Snapshot>,
    )

    private val hex = HexFormat.of()
    private val seed = System.getenv("FUZZ_SEED")?.toInt() ?: 1
    private val runs = System.getenv("FUZZ_RUNS")?.toInt() ?: 200_000

    private val sessions =
        Json
            .parseToJsonElement(
                System.getenv("FUZZ_FIXTURES")?.let { File(it).readText() } ?: javaClass.getResource("/fuzz-fixtures.json")!!.readText(),
            ).jsonArray
            .map { it.jsonObject }
            .map { session ->
                Session(
                    replaced = session.getValue("replaced").jsonArray.map { hex.parseHex(it.jsonPrimitive.content) },
                    snapshots =
                        session.getValue("snapshots").jsonArray.map { it.jsonObject }.map {
                            Snapshot(
                                update = hex.parseHex(it.getValue("update").jsonPrimitive.content),
                                complete = it.getValue("complete").jsonPrimitive.boolean,
                                loses = it.getValue("loses").jsonPrimitive.boolean,
                            )
                        },
                )
            }
    private val updates = sessions.flatMap { session -> session.replaced + session.snapshots.map { it.update } }

    /** Bytes with one to three things wrong: cut off, changed, added, or a number that is far too large. */
    private fun Random.broken(bytes: ByteArray): ByteArray {
        var result = bytes
        repeat(nextInt(1, 4)) {
            val at = nextInt(result.size + 1)
            val rest = result.copyOfRange(at, result.size)
            val start = result.copyOf(at)
            result =
                when (nextInt(5)) {
                    0 -> start
                    1 -> start + nextBytes(nextInt(1, 9)) + rest
                    2 -> start + rest.drop(nextInt(1, 9)).toByteArray()
                    3 -> start + YProtocol.Encoder().writeVarUint(nextLong(1L shl nextInt(1, 57))).toByteArray() + rest
                    else -> result.copyOf().also { if (at < it.size) it[at] = nextInt().toByte() }
                }
        }
        return result
    }

    /** Runs `read`, which may refuse the bytes, but do nothing worse. */
    private fun reads(
        bytes: ByteArray,
        read: (ByteArray) -> Unit,
    ) = try {
        read(bytes)
    } catch (e: YProtocol.MalformedMessage) {
        Unit
    } catch (e: Throwable) {
        fail("Seed $seed: $e for ${hex.formatHex(bytes)}", e)
    }

    @Test
    fun `a snapshot that loses something covers nothing of it`() {
        assertTrue(sessions.any { session -> session.snapshots.any { it.loses } })
        for (session in sessions) {
            for (snapshot in session.snapshots) {
                val covers = YUpdate.covers(snapshot.update, session.replaced)
                val about = "${hex.formatHex(snapshot.update)} for ${session.replaced.map(hex::formatHex)}"
                if (snapshot.loses) assertEquals(false, covers, "Yjs would lose something: $about")
                if (snapshot.complete) assertEquals(true, covers, "Nothing is missing: $about")
            }
        }
    }

    @Test
    fun `an update that is cut off is malformed, wherever that is`() {
        for (update in updates) {
            for (size in update.indices) {
                assertFailsWith<YProtocol.MalformedMessage>("$size bytes of ${hex.formatHex(update)}") {
                    YUpdate.coverage(update.copyOf(size))
                }
            }
        }
    }

    @Test
    fun `broken updates are refused or make sense`() {
        val random = Random(seed)
        repeat(runs) {
            reads(random.broken(updates.random(random))) { bytes ->
                val coverage = YUpdate.coverage(bytes)
                val clocks =
                    coverage.stateVector.values + coverage.highWaterMarks.values + coverage.deletions.values.flatMap { it.keys + it.values }
                assertTrue(clocks.all { it in 0..YProtocol.MAX_SAFE_INTEGER }, "clocks $clocks")
                assertTrue(coverage.deletions.values.all { ranges -> ranges.all { (from, to) -> from <= to } })
            }
        }
    }

    @Test
    fun `broken frames are refused or make sense`() {
        val random = Random(seed)
        val presence = YProtocol.awareness(listOf(YProtocol.AwarenessEntry(300, 2, """{"user":{"name":"ana 🐺"}}""")))
        val frames = updates.flatMap { listOf(YProtocol.update(it), YProtocol.syncStep2(it)) } + presence
        repeat(runs) { reads(random.broken(if (it % 4 == 0) presence else frames.random(random))) { bytes -> YProtocol.decode(bytes) } }
    }

    @Test
    fun `a room survives whatever a client sends`() =
        runBlocking {
            val random = Random(seed)
            val db = FakeDatabase()
            val collab = CollabIntents(db.collab, compactAfter = 3)
            val sent = mutableListOf<ByteArray>()

            fun peer(id: Long) =
                object : Peer {
                    override val id = id
                    override val userId = id

                    override fun send(frame: ByteArray) {
                        if (id == 2L) sent += frame
                    }

                    override fun close(
                        code: Short,
                        reason: String,
                    ) = fail("closed: $reason")
                }
            val hostile = peer(1)
            for ((n, session) in sessions.withIndex()) {
                val doc = "doc$n"
                collab.join(doc, hostile, canWrite = true)
                collab.join(doc, peer(2), canWrite = true)
                collab.receive(doc, hostile, YProtocol.syncStep1(YProtocol.EMPTY_STATE_VECTOR))
                for (update in session.replaced) {
                    val honest = YProtocol.update(update)
                    val frame = random.broken(if (random.nextBoolean()) honest else YProtocol.syncStep2(update))
                    try {
                        collab.receive(doc, hostile, frame)
                    } catch (e: Throwable) {
                        fail("Seed $seed: $e for ${hex.formatHex(frame)}", e)
                    }
                    sent.clear()
                    collab.receive(doc, hostile, honest)
                    assertTrue(sent.any { it.contentEquals(honest) }, "The room goes on")
                }
            }
        }
}
