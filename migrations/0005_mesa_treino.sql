-- Mesas de treino: fichas de brincadeira (sem extrato) e bots para aprender.
ALTER TABLE poker_tables ADD COLUMN practice INTEGER NOT NULL DEFAULT 0;
ALTER TABLE poker_tables ADD COLUMN bots INTEGER NOT NULL DEFAULT 0;
