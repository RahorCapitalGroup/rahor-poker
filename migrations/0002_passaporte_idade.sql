-- Login pelo Passaporte Rahor e verificação de maioridade (18+) por CPF.
ALTER TABLE players ADD COLUMN passaporte_id TEXT;
ALTER TABLE players ADD COLUMN arroba TEXT;
-- CPF nunca é guardado: só um HMAC (com segredo) para impedir duas contas com o mesmo CPF, e os 2 últimos dígitos.
ALTER TABLE players ADD COLUMN cpf_hash TEXT;
ALTER TABLE players ADD COLUMN cpf_final TEXT;
-- Nome e nascimento só enquanto a verificação manual estiver pendente (apagados ao decidir).
ALTER TABLE players ADD COLUMN nome_completo TEXT;
ALTER TABLE players ADD COLUMN nascimento TEXT;
ALTER TABLE players ADD COLUMN idade_status TEXT NOT NULL DEFAULT 'declarado';
ALTER TABLE players ADD COLUMN idade_metodo TEXT;
ALTER TABLE players ADD COLUMN idade_verificada_em INTEGER;
CREATE UNIQUE INDEX players_passaporte ON players(passaporte_id) WHERE passaporte_id IS NOT NULL;
CREATE UNIQUE INDEX players_cpf ON players(cpf_hash) WHERE cpf_hash IS NOT NULL;

-- Bilhetes do Passaporte já usados (impede reuso).
CREATE TABLE passaporte_bilhetes (jti TEXT PRIMARY KEY, exp INTEGER NOT NULL);
