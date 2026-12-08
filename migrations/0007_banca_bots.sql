-- Bots em mesas valendo: a "Banca dos bots" é uma conta do extrato abastecida pelo Master.
-- Não é jogador de verdade: não faz login (status removed) e não aparece em listas.
INSERT OR IGNORE INTO players (id, nickname, avatar, pin_hash, pin_salt, status, created_at)
VALUES ('bots', '🤖 Banca dos bots', '🤖', '!', '!', 'removed', 0);
ALTER TABLE poker_tables ADD COLUMN allow_bots INTEGER NOT NULL DEFAULT 0;
