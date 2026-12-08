-- Torneios (fichas fictícias): configuração da mesa e a conta da banca do Rahor Poker.
ALTER TABLE poker_tables ADD COLUMN tournament TEXT;
INSERT OR IGNORE INTO players (id, nickname, avatar, pin_hash, pin_salt, status, created_at)
VALUES ('rahor', '🏦 Banca Rahor Poker', '🏦', '!', '!', 'removed', 0);
