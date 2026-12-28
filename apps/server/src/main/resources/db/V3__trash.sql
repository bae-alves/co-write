-- Deleted documents wait in the trash, where their owner can restore them, until they are purged.
ALTER TABLE documents ADD COLUMN deleted_at TIMESTAMPTZ;
CREATE INDEX documents_deleted_at ON documents (deleted_at) WHERE deleted_at IS NOT NULL;
