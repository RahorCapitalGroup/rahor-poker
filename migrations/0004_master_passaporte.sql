-- Master Supreme reconhecido pelo nível "master" do Passaporte Rahor (atualizado a cada login).
ALTER TABLE players ADD COLUMN master INTEGER NOT NULL DEFAULT 0;
