# Passaporte Rahor → Rahor Poker: o que adicionar no `core-web`

O poker não guarda senha. Ele recebe do Passaporte (rahorgroup.com) um **bilhete curto, de uso único**, assinado com ECDSA P-256. O poker só tem a chave **pública**, então não consegue emitir bilhetes.

É o mesmo padrão já usado em `rfm-ticket` e `dominios-ticket`. São duas mudanças no `core-web`:

## 1. Liberar a origem do poker no ecossistema

```js
var ORIGENS_ECOSSISTEMA = new Set([
  "apps", "kite", "rfm", "rfm28", "sentinel", "toolkit", "ink", "mcp", "crm", "akhi", "dominios",
  "poker", // novo
].map((s) => `https://${s}.rahorgroup.com`));
```

## 2. Endpoint `GET /api/passaporte/poker-ticket`

Coloque ao lado de `dominios-ticket`. Ele reaproveita `assinarBilhete`, que já existe no `core-web`.

```js
if (path === "/api/passaporte/poker-ticket") {
  const origem = request.headers.get("Origin") || "";
  if (origem !== "https://poker.rahorgroup.com") return withHeaders(json({ error: "Origem não permitida." }, 403), { noStore: true });
  const cors = { "Access-Control-Allow-Origin": origem, "Access-Control-Allow-Credentials": "true", Vary: "Origin" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "600" } });
  if (request.method !== "GET") return withHeaders(json({ error: "Método não permitido." }, 405, cors), { noStore: true });
  if (rateLimited(`pokerticket:${client.ipHash}`, 30, 6e4)) return withHeaders(json({ error: "limite" }, 429, cors), { noStore: true });
  const auth = await loadSession(request, env);
  if (!auth.session || await sessionRevoked(env, auth.session)) return withHeaders(json({ error: "sem_sessao" }, 401, cors), { noStore: true });
  const r = await supa(env).rpc("passaporte_resumo", {}, { token: auth.session.token });
  if (!r.ok || !r.data || !r.data.arroba) return withHeaders(json({ error: "sem_arroba" }, 403, cors), { noStore: true });
  const t = Math.floor(Date.now() / 1e3);
  const ticket = await assinarBilhete(env.POKER_BILHETE_CHAVE_PRIVADA, {
    iss: "rahorgroup.com", aud: "poker", sub: auth.session.userId, u: r.data.arroba,
    jti: crypto.randomUUID(), iat: t, exp: t + 120,
  });
  return withHeaders(withCookies(json({ ticket, exp: t + 120 }, 200, cors), auth.set || []), { noStore: true });
}
```

## 3. Chaves

```bash
node scripts/gerar-chave-passaporte.mjs
```

O script imprime os dois comandos. A **privada** vai para o `core-web` (`POKER_BILHETE_CHAVE_PRIVADA`). A **pública** vai para o `rahor-poker`. Use uma destas formas:

- como segredo `PASSAPORTE_CHAVE_PUBLICA` no Worker;
- direto no D1, sem novo deploy:

```sql
INSERT OR REPLACE INTO app_config (key, value) VALUES ('PASSAPORTE_CHAVE_PUBLICA', '<JWK público>');
```

Quando a chave estiver configurada, o botão "Entrar com o Passaporte Rahor" passa a funcionar em até 5 minutos. O botão "Criar meu Passaporte grátis" já funciona: leva para `rahorgroup.com/conta/cadastro.html?next=https://poker.rahorgroup.com/?passaporte=1`.

## Contrato do bilhete (o poker confere tudo)

| Campo | Valor |
|---|---|
| `iss` | `rahorgroup.com` |
| `aud` | `poker` |
| `sub` | id da conta no Passaporte (liga a conta do poker) |
| `u` | @ do Passaporte (vira o apelido na mesa) |
| `jti` | único: o poker recusa bilhete repetido |
| `exp` | no máximo 10 min à frente (sugestão: 2 min) |

Formato: `base64url(JSON).base64url(assinatura ECDSA P-256 SHA-256)`, igual ao `assinarBilhete`.
