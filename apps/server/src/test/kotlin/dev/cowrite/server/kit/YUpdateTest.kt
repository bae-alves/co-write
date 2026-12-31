package dev.cowrite.server.kit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Checked against real Yjs updates (see `generate-yjs-fixtures.mjs`). */
class YUpdateTest {
    private class Fixture(
        val name: String,
        val update: ByteArray,
        val stateVector: Map<Long, Long>,
        val highWaterMarks: Map<Long, Long>,
        val deletions: Map<Long, Map<Long, Long>>,
    )

    private val fixtures =
        Json
            .parseToJsonElement(javaClass.getResource("/yjs-fixtures.json")!!.readText())
            .jsonArray
            .map { element ->
                val obj = element.jsonObject
                fun clocks(element: JsonElement) = element.jsonObject.entries.associate { (key, clock) -> key.toLong() to clock.jsonPrimitive.long }
                Fixture(
                    name = obj.getValue("name").jsonPrimitive.content,
                    update = java.util.HexFormat.of().parseHex(obj.getValue("update").jsonPrimitive.content),
                    stateVector = clocks(obj.getValue("stateVector")),
                    highWaterMarks = clocks(obj.getValue("highWaterMarks")),
                    deletions =
                        obj.getValue("deletions").jsonObject.entries.associate { (client, ranges) -> client.toLong() to clocks(ranges) },
                )
            }

    private fun fixture(name: String) = fixtures.single { it.name == name }

    @Test
    fun `computes the same state vectors, high-water marks and deletions as Yjs`() {
        assertTrue(fixtures.size >= 7)
        for (fixture in fixtures) {
            val coverage = YUpdate.coverage(fixture.update)
            assertEquals(fixture.stateVector, coverage.stateVector, "state vector of '${fixture.name}'")
            assertEquals(fixture.highWaterMarks, coverage.highWaterMarks, "high-water marks of '${fixture.name}'")
            assertEquals(fixture.deletions, coverage.deletions, "deletions of '${fixture.name}'")
        }
    }

    @Test
    fun `a full state covers its own incremental updates`() {
        val full = fixture("every content kind").update
        assertTrue(YUpdate.covers(full, listOf(fixture("a single incremental update").update)))
        assertTrue(YUpdate.covers(full, listOf(fixture("text with emoji, format, embed, delete").update)))
        assertTrue(YUpdate.covers(fixture("two clients").update, listOf(full)))
    }

    @Test
    fun `an older or partial state does not cover newer edits`() {
        val older = fixture("text with emoji, format, embed, delete").update
        assertFalse(YUpdate.covers(older, listOf(fixture("every content kind").update)))
        assertFalse(YUpdate.covers(fixture("every content kind").update, listOf(fixture("two clients").update)))
        assertFalse(YUpdate.covers(YProtocol.EMPTY_UPDATE, listOf(older)))
        // A merged update with a gap only covers up to the gap.
        val gap = fixture("merged update with a gap (Skip)").update
        assertFalse(YUpdate.covers(gap, listOf(gap)))
    }

    @Test
    fun `a state that lacks a deletion does not cover it`() {
        val before = fixture("room: ana full before deleting").update
        val after = fixture("room: ana full after deleting").update
        val deletes = listOf(fixture("room: ana deletes").update, fixture("room: ana deletes more").update)
        assertFalse(YUpdate.covers(before, deletes), "every struct is there, the deletions are not")
        assertFalse(YUpdate.covers(deletes[0], listOf(deletes[1])), "another part of the text")
        assertTrue(YUpdate.covers(after, deletes), "Yjs merges the two into one range")
        assertTrue(YUpdate.covers(after, listOf(before)))
    }

    @Test
    fun `anything covers nothing`() {
        assertTrue(YUpdate.covers(YProtocol.EMPTY_UPDATE, emptyList()))
        assertTrue(YUpdate.covers(YProtocol.EMPTY_UPDATE, listOf(YProtocol.EMPTY_UPDATE)))
    }

    @Test
    fun `malformed bytes never count as covering`() {
        val full = fixture("every content kind").update
        assertFalse(YUpdate.covers(full.copyOf(full.size / 2), listOf(fixture("a single incremental update").update)))
        assertFalse(YUpdate.covers(full, listOf(byteArrayOf(5, 1, 2))))
        assertFailsWith<YProtocol.MalformedMessage> { YUpdate.coverage(byteArrayOf(1, 1, 7, 0, 31)) }
    }

    @Test
    fun `a count that the bytes can't back takes no memory`() {
        // No structs; one client, 5, with 2^31 - 1 deleted ranges, of which none follows.
        val hollow = byteArrayOf(0, 1, 5, -1, -1, -1, -1, 7)
        assertFailsWith<YProtocol.MalformedMessage> { YUpdate.coverage(hollow) }
        assertFalse(YUpdate.covers(hollow, emptyList()))
    }

    @Test
    fun `an item can't be longer than its content`() {
        // One item of client 7 in the root type "a": 2^32 values, of which none follows.
        for (kind in listOf<Byte>(2, 8)) { // JSON, any
            val hollow = byteArrayOf(1, 1, 7, 0, kind, 1, 1, 97, -128, -128, -128, -128, 16, 0)
            assertFailsWith<YProtocol.MalformedMessage>("kind $kind") { YUpdate.coverage(hollow) }
        }
    }

    @Test
    fun `clocks go as far as JavaScript counts`() {
        fun gc(vararg lengths: Long) =
            YProtocol
                .Encoder()
                .writeVarUint(1)
                .writeVarUint(lengths.size.toLong())
                .writeVarUint(7)
                .writeVarUint(0)
                .apply { lengths.forEach { writeVarUint(0).writeVarUint(it) } }
                .writeVarUint(0)
                .toByteArray()
        val last = (1L shl 53) - 1
        assertEquals(mapOf(7L to last), YUpdate.coverage(gc(last - 1, 1)).stateVector)
        assertFailsWith<YProtocol.MalformedMessage> { YUpdate.coverage(gc(last, 1)) }
    }
}
