# Rahor Poker

Clube privado de **No-Limit Texas Hold'em** para amigos adultos (18+), jogado no celular ou no computador por convite. Dealer automático, fichas controladas pelo **Master Supreme**.

> **Fichas só de jogo.** Não há compra, saque, troca por dinheiro, prêmio ou taxa da casa (rake).

## O que tem na fase 1

- **Motor de regras** puro (`src/engine`), com testes: botão, blinds (incluindo mano a mano), pré-flop → river, showdown; fold, check, call, bet, raise, all-in; aumento mínimo; all-in incompleto não reabre a ação (e a soma de incompletos que forma um aumento completo reabre); potes paralelos; devolução de aposta não paga; empate com ficha ímpar para o primeiro à esquerda do botão; as 10 categorias de mão com desempate; Fisher-Yates com `crypto.getRandomValues` sem viés de módulo.
- **Mesa ao vivo**: um Durable Object por mesa, WebSocket com hibernação, 30 s por jogada + banco de tempo, queda de conexão (passa se puder, senão desiste; o lugar fica guardado), entrada e saída só entre mãos.
- **Master Supreme**: cria, pausa, retoma e encerra salas; define blinds, lugares (2-9), tempo e buy-in; gera convites; aprova, remove e redefine o PIN de jogadores; dá e retira fichas; aprova recargas; vê o extrato de todos e uma auditoria que confere se as fichas fecham. **Não vê cartas fechadas.**
- **Jogador**: entra com código de convite, apelido, PIN e avatar; senta, joga, pede recarga, vê o próprio extrato, o ranking e o histórico de mãos com replay passo a passo.
- **Extrato somente inserção** (triggers no D1 bloqueiam UPDATE e DELETE). Cada movimento carteira↔mesa gera um débito e um crédito com o mesmo `tx_id`; o resultado de cada mão soma zero.
- **Interface** em português, mobile first (iPhone, em pé e deitado), PWA instalável, visual Obsidian & Gold, animações, sons sintetizados (com mudo), voz do dealer via `speechSynthesis` e baralho de 4 cores opcional.

## Entrada: Passaporte Rahor + 18+

- **Passaporte Rahor** (principal): botão "Entrar com o Passaporte Rahor". O poker pede um bilhete em `rahorgroup.com/api/passaporte/poker-ticket`, valida a assinatura com a chave pública e liga a conta ao **@ do Passaporte**. Sem sessão no Passaporte, o jogador vai para `rahorgroup.com/conta/entrar.html` e volta sozinho. Para ativar, veja [`docs/core-web-poker-ticket.md`](docs/core-web-poker-ticket.md).
- **Maioridade (18+) na primeira entrada**: nome completo, CPF e data de nascimento. O poker valida os dígitos do CPF, calcula a idade e impede duas contas com o mesmo CPF.
  - Com **consulta oficial** (SERPRO "Consulta CPF", contrato pago: `SERPRO_CONSUMER_KEY`/`SERPRO_CONSUMER_SECRET`), os dados são conferidos na Receita Federal (CPF regular, nascimento e nome) e o acesso sai na hora.
  - Sem a consulta oficial, a verificação fica **pendente** e o Master Supreme confere (por exemplo, vendo um documento) e aprova no painel.
  - **Privacidade (LGPD)**: o CPF nunca é guardado, só um HMAC com segredo (`CPF_PEPPER`) e os 2 últimos dígitos. Nome e nascimento ficam só enquanto a conferência está pendente e são apagados na decisão.
- **Convite + PIN** (alternativa): continua funcionando, com declaração de 18+ no cadastro.

## Estrutura

```
src/engine/    motor de regras (sem I/O) + __tests__
src/shared/    protocolo WebSocket
src/worker/    Worker: API, sessão, Access, extrato; table.ts = Durable Object
src/client/    React + Vite (telas: entrada, lobby, mesa, master, histórico)
migrations/    esquema D1
tests/sim/     simulação multi-jogador e teste de interface (Playwright)
public/        ícones, manifest, service worker
```

## Segurança

- Servidor autoritativo: toda ação é validada no Durable Object. Cada cliente recebe **só as próprias cartas**; as dos outros só chegam se forem mostradas no showdown.
- O servidor **não grava** cartas que não foram mostradas. A tela de histórico guarda as suas próprias cartas no seu aparelho.
- PIN com PBKDF2-SHA256 (100 mil iterações) + sal; bloqueio de 15 min após 5 erros. Sessão em cookie HttpOnly assinado com HMAC; remover jogador ou redefinir o PIN derruba as sessões.
- Painel Master protegido por **Cloudflare Access**: o Worker valida o JWT (`Cf-Access-Jwt-Assertion`) contra as chaves da sua equipe. Enquanto o Access não estiver configurado, dá para usar uma senha de contingência (`MASTER_PASSWORD`), que fica desligada automaticamente quando o Access é configurado.
- Nenhum segredo no repositório: `SESSION_SECRET` e `MASTER_PASSWORD` são `wrangler secret`.

## Rodar localmente

```bash
npm install
cp .dev.vars.example .dev.vars        # DEV_MODE=1 libera o painel Master só no local
npm run db:migrate:local
npm run dev                           # http://127.0.0.1:8787  (Master em /master)
```

Testes:

```bash
npm test                              # motor de regras (inclui 3.000 mãos aleatórias)
npm run typecheck
HANDS=30 PLAYERS=6 npm run sim        # com o servidor local rodando
node tests/sim/ui-smoke.mjs           # 3 navegadores iPhone jogando pela interface
PRIV=chave-privada-de-teste.json node tests/sim/passaporte-flow.mjs   # login pelo Passaporte + 18+
```

## Publicar no Cloudflare (passo a passo)

1. **Token**: no painel do Cloudflare, *My Profile → API Tokens → Create Token* com: *Workers Scripts: Edit*, *D1: Edit*, *Account Settings: Read*, *Workers Routes: Edit* e *Zone: Read* na zona `rahorgroup.com`. Depois `export CLOUDFLARE_API_TOKEN=...`.
2. **Banco D1**: já existe um banco `rahor-poker` (id em `wrangler.jsonc`). Em outra conta, crie com `npx wrangler d1 create rahor-poker` e troque o `database_id`.
3. **Segredos**:
   ```bash
   openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
   npx wrangler secret put MASTER_PASSWORD     # contingência até configurar o Access
   openssl rand -base64 32 | npx wrangler secret put CPF_PEPPER
   # Passaporte: depois de aplicar docs/core-web-poker-ticket.md no core-web
   node scripts/gerar-chave-passaporte.mjs     # imprime os comandos das duas chaves
   # Opcional, consulta oficial na Receita:
   # npx wrangler secret put SERPRO_CONSUMER_KEY && npx wrangler secret put SERPRO_CONSUMER_SECRET
   ```
4. **Publicar** (aplica as migrações e faz o deploy):
   ```bash
   npm run deploy
   ```
5. **Domínio** `poker.rahorgroup.com`: em *Workers & Pages → rahor-poker → Settings → Domains & Routes → Add → Custom domain*. Ou adicione ao `wrangler.jsonc`:
   ```jsonc
   "routes": [{ "pattern": "poker.rahorgroup.com", "custom_domain": true }]
   ```
6. **Cloudflare Access** (recomendado para o Master):
   - *Zero Trust → Access → Applications → Add → Self-hosted*.
   - Domínio `poker.rahorgroup.com`, caminhos `master` e `api/master/*`. **Exceção:** deixe `api/master/whoami` e `api/master/login` fora, ou crie uma política *Bypass* para eles.
   - Política: *Allow* apenas para o seu e-mail.
   - Copie o *Application Audience (AUD) Tag* e configure:
     ```bash
     npx wrangler secret put ACCESS_AUD
     npx wrangler secret put ACCESS_TEAM_DOMAIN   # ex.: rahor.cloudflareaccess.com
     npx wrangler secret put MASTER_EMAILS        # ex.: voce@exemplo.com
     ```
   - Com o Access configurado, a senha de contingência para de funcionar.
7. **Primeiro uso**: abra `/master`, crie uma sala, gere um convite e mande o link `https://poker.rahorgroup.com/?convite=CODIGO`. Quando a pessoa se cadastrar, aprove e dê as fichas. Para o Master jogar, ele também se cadastra como jogador comum: sem nenhuma vantagem.

## Fora da fase 1 (o motor já está preparado)

IA generativa (dealer narrador, bots, resumo da noite, treinador), torneio Sit & Go e Omaha. O motor recebe o baralho e os lugares por parâmetro e não tem I/O, então bots e outras modalidades entram como novos módulos sem mexer nas regras atuais.

## Publicar sem token (deploy automático pelo GitHub)

O banco D1 de produção já está criado e migrado, e os segredos (`SESSION_SECRET`, `CPF_PEPPER` e o hash da senha do Master) ficam na tabela `app_config`. Um `wrangler secret` com o mesmo nome tem prioridade sobre ela.

1. No painel do Cloudflare, abra **Workers e Pages → Criar → Importar um repositório** e escolha `RahorCapitalGroup/rahor-poker`.
2. Preencha:
   - **Comando de build:** `npm run build`
   - **Comando de deploy:** `npm run deploy:ci`
3. Salve. Cada push na `main` publica em `https://poker.rahorgroup.com`, e o domínio é criado sozinho.
