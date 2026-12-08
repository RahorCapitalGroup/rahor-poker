-- Mesas de treino criadas por jogadores e opção de completar a mesa com bots.
ALTER TABLE poker_tables ADD COLUMN owner_id TEXT;
ALTER TABLE poker_tables ADD COLUMN fill_bots INTEGER NOT NULL DEFAULT 0;
