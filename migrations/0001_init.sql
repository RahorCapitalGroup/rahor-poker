-- Rahor Poker: esquema inicial. Fichas sem valor monetário.

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL UNIQUE COLLATE NOCASE,
  avatar TEXT NOT NULL DEFAULT '♠',
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','removed')),
  invite_code TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE invites (
  code TEXT PRIMARY KEY,
  note TEXT,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE poker_tables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind INTEGER NOT NULL,
  max_seats INTEGER NOT NULL CHECK (max_seats BETWEEN 2 AND 9),
  action_seconds INTEGER NOT NULL DEFAULT 30,
  time_bank_seconds INTEGER NOT NULL DEFAULT 60,
  min_buyin INTEGER NOT NULL,
  max_buyin INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paused','closed')),
  created_at INTEGER NOT NULL
);

-- Extrato: somente inserções. account = 'wallet' ou 'table:<id>'.
-- kind: grant/revoke (Master), buyin/cashout (carteira <-> mesa), hand (resultado de mão).
CREATE TABLE ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players(id),
  account TEXT NOT NULL,
  delta INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('grant','revoke','buyin','cashout','hand')),
  ref TEXT,
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX ledger_player ON ledger(player_id, id);
CREATE INDEX ledger_tx ON ledger(tx_id);

CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger
BEGIN SELECT RAISE(ABORT, 'extrato é somente inserção'); END;
CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger
BEGIN SELECT RAISE(ABORT, 'extrato é somente inserção'); END;

CREATE TABLE recharge_requests (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);

CREATE TABLE hands (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL,
  hand_no INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  pot INTEGER NOT NULL,
  board TEXT NOT NULL,
  -- ações, lugares, potes e resultados (sem cartas fechadas)
  summary TEXT NOT NULL
);
CREATE INDEX hands_table ON hands(table_id, hand_no);

-- Cartas de cada jogador por mão: só o dono vê, ou todos se foram mostradas.
CREATE TABLE hand_players (
  hand_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  seat INTEGER NOT NULL,
  cards TEXT NOT NULL,
  shown INTEGER NOT NULL DEFAULT 0,
  net INTEGER NOT NULL,
  PRIMARY KEY (hand_id, player_id)
);
CREATE INDEX hand_players_player ON hand_players(player_id);
