package dev.cowrite.server.features.documents

import dev.cowrite.server.FakeDatabase
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DocumentsIntentTest {
    private val day = 24L * 60 * 60 * 1000

    @Test
    fun `the trash keeps a document for 30 days, then purges it with its content`() =
        runBlocking {
            val db = FakeDatabase()
            var clock = 1_000L
            val intents = DocumentsIntents(db.docs, now = { clock })
            val ana = db.auth.createUser("ana", ByteArray(44) { 1 }, now = 0)!!.first
            val doc = (intents.create(ana, "Plan") as CreateResult.Created).document
            db.collab.append(doc.id, 1, byteArrayOf(1), now = 0)

            assertEquals(TrashResult.Done, intents.trash(ana, doc.id))
            clock += DocumentsIntents.TRASH_DAYS * day - 1
            assertEquals(listOf(doc.id), intents.trashed(ana).map { it.id })

            clock += 2
            assertEquals(emptyList(), intents.trashed(ana))
            assertEquals(TrashResult.NotFound, intents.restore(ana, doc.id))
            assertTrue(db.collab.load(doc.id).isEmpty(), "the update log goes too")
        }
}
