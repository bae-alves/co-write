-- Instances without accounts (AUTH=none) create documents nobody owns.
ALTER TABLE documents ALTER COLUMN owner_id DROP NOT NULL;

-- Key-based accounts replace passwords. Nothing was deployed with passwords, so those accounts go.
DELETE FROM users;
ALTER TABLE users DROP COLUMN password_hash;

-- Ed25519 public keys (DER SubjectPublicKeyInfo), typically one per machine. A key has one owner.
CREATE TABLE account_keys (
    id         BIGSERIAL   PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    public_key BYTEA       NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX account_keys_user_id ON account_keys (user_id);

-- A session remembers the key it was created with: removing the key ends it.
ALTER TABLE sessions ADD COLUMN key_id BIGINT REFERENCES account_keys (id) ON DELETE CASCADE;

-- Single-use sign-in nonces, valid for 60 s.
CREATE TABLE login_challenges (
    nonce      TEXT        PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);

-- Sign-in through an OAuth provider: one row per linked identity. An identity has one owner.
CREATE TABLE oauth_identities (
    id         BIGSERIAL   PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider   TEXT        NOT NULL,
    subject    TEXT        NOT NULL,
    name       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, subject)
);
CREATE INDEX oauth_identities_user_id ON oauth_identities (user_id);

-- Unlinking an identity ends the sessions it started, as removing a key does.
ALTER TABLE sessions ADD COLUMN identity_id BIGINT REFERENCES oauth_identities (id) ON DELETE CASCADE;

-- A browser on its way to a provider: where to send the desktop's one-time code afterwards.
CREATE TABLE oauth_attempts (
    state          TEXT        PRIMARY KEY,
    provider       TEXT        NOT NULL,
    port           INT         NOT NULL,
    code_challenge TEXT        NOT NULL,
    expires_at     TIMESTAMPTZ NOT NULL
);

-- One-time codes handed to the desktop, redeemable with the PKCE verifier. Stored hashed.
CREATE TABLE oauth_codes (
    code_hash      BYTEA       PRIMARY KEY,
    provider       TEXT        NOT NULL,
    subject        TEXT        NOT NULL,
    name           TEXT        NOT NULL,
    code_challenge TEXT        NOT NULL,
    expires_at     TIMESTAMPTZ NOT NULL
);

-- Single-use tickets for one document's WebSocket, valid for 30 s, so session tokens stay out of
-- URLs (and proxy logs). Stored hashed.
CREATE TABLE ws_tickets (
    ticket_hash BYTEA       PRIMARY KEY,
    user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    document_id TEXT        NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL
);
