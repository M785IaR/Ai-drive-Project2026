CREATE TABLE IF NOT EXISTS chat_v2_rooms (
  id BIGSERIAL PRIMARY KEY,
  room_name VARCHAR(60) NOT NULL,
  password_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_v2_rooms_expires_at
  ON chat_v2_rooms (expires_at);

CREATE TABLE IF NOT EXISTS chat_v2_room_members (
  member_token VARCHAR(64) PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES chat_v2_rooms(id) ON DELETE CASCADE,
  user_name VARCHAR(80) NOT NULL,
  socket_id VARCHAR(64) NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_v2_room_members_room_expires
  ON chat_v2_room_members (room_id, expires_at);

CREATE TABLE IF NOT EXISTS chat_v2_messages (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES chat_v2_rooms(id) ON DELETE CASCADE,
  user_name VARCHAR(80) NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_v2_messages_room_id_id
  ON chat_v2_messages (room_id, id DESC);

CREATE TABLE IF NOT EXISTS chat_v2_auth_attempts (
  attempt_key VARCHAR(128) PRIMARY KEY,
  fail_count INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);