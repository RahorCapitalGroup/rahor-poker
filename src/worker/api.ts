import type { Env } from "./env";
import { validPcts } from "../engine/tournament";
import { hashPin, inviteCode, randomId, signToken, timingSafeEqual, verifyToken } from "./crypto";
import { authorizeMaster, checkMasterPassword } from "./access";
import { HttpError, body, cookie, int, json, setCookie, str } from "./http";
import { balance, grant } from "./ledger";
import { origemPassaporte, passaporteAtivo, validarBilhete } from "./passaporte";
import { consultaOficialAtiva, consultarSerpro, cpfHash, cpfValido, idade, nomeConfere, soDigitos } from "./cpf";

const SESSION_DAYS = 30;
const MAX_PIN_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const AVATARS = ["♠", "♥", "♦", "♣", "🦁", "🐺", "🦅", "🐉", "👑", "🎩", "🃏", "🍀", "🔥", "⭐", "🎲", "🥃"];

export interface PlayerRow {
  master?: number;
  id: string;
  nickname: string;
  avatar: string;
  status: string;
  pin_hash: string;
  pin_salt: string;
  failed_attempts: number;
  locked_until: number;
  session_version: number;
}

interface Session { pid: string; v: number; exp: number }

const isSecure = (req: Request) => new URL(req.url).protocol === "https:";

async function issueSession(req: Request, env: Env, p: PlayerRow): Promise<string> {
  const token = await signToken({ pid: p.id, v: p.session_version, exp: Date.now() + SESSION_DAYS * 86400_000 }, env.SESSION_SECRET);
  return setCookie("rp_session", token, SESSION_DAYS * 86400, isSecure(req));
}

export async function currentPlayer(req: Request, env: Env): Promise<PlayerRow | null> {
  const tok = cookie(req, "rp_session");
  if (!tok) return null;
  const s = await verifyToken<Session>(tok, env.SESSION_SECRET);
  if (!s) return null;
  const p = await env.DB.prepare("SELECT * FROM players WHERE id=?").bind(s.pid).first<PlayerRow>();
  if (!p || p.status !== "active" || p.session_version !== s.v) return null;
  return p;
}

async function requirePlayer(req: Request, env: Env): Promise<PlayerRow> {
  const p = await currentPlayer(req, env);
  if (!p) throw new HttpError(401, "Faça login");
  return p;
}

function validPin(pin: unknown): string {
  if (typeof pin !== "string" || !/^\d{4,6}$/.test(pin)) throw new HttpError(400, "PIN deve ter de 4 a 6 números");
  return pin;
}

function validNick(n: unknown): string {
  const s = str(n, "Apelido", 2, 16);
  if (!/^[\p{L}\p{N}_ .-]+$/u.test(s)) throw new HttpError(400, "Apelido com caracteres inválidos");
  return s;
}

export function tableStub(env: Env, id: string) {
  return env.TABLES.get(env.TABLES.idFromName(id));
}

export async function tableCall<T = unknown>(env: Env, id: string, path: string, data?: unknown): Promise<T> {
  const res = await tableStub(env, id).fetch(`https://table/${path}`, {
    method: data === undefined ? "GET" : "POST",
    body: data === undefined ? undefined : JSON.stringify(data),
    headers: { "Content-Type": "application/json" },
  });
  const out = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new HttpError(res.status, out.error ?? "Erro na mesa");
  return out;
}

type Handler = (req: Request, env: Env, params: string[]) => Promise<Response>;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, pattern: string, h: Handler) =>
  routes.push([method, new RegExp("^" + pattern.replace(/:\w+/g, "([^/]+)") + "$"), h]);

// ---------- Entrada ----------

route("POST", "/api/auth/register", async (req, env) => {
  const b = await body(req);
  const code = str(b.code, "Convite", 4, 32).toUpperCase();
  const nickname = validNick(b.nickname);
  const pin = validPin(b.pin);
  const avatar = AVATARS.includes(b.avatar as string) ? (b.avatar as string) : AVATARS[0];
  if (b.maior !== true) throw new HttpError(400, "O Rahor Poker é só para maiores de 18 anos");
  const now = Date.now();
  const inv = await env.DB.prepare("SELECT * FROM invites WHERE code=?").bind(code).first<{ uses: number; max_uses: number; expires_at: number; revoked: number }>();
  if (!inv || inv.revoked || inv.expires_at < now || inv.uses >= inv.max_uses) throw new HttpError(400, "Convite inválido ou expirado");
  const exists = await env.DB.prepare("SELECT 1 FROM players WHERE nickname=?").bind(nickname).first();
  if (exists) throw new HttpError(409, "Apelido já em uso");
  const { hash, salt } = await hashPin(pin);
  const id = randomId();
  const use = await env.DB.prepare("UPDATE invites SET uses=uses+1 WHERE code=? AND uses<max_uses AND revoked=0 AND expires_at>=?").bind(code, now).run();
  if ((use.meta.changes ?? 0) !== 1) throw new HttpError(400, "Convite esgotado");
  try {
    await env.DB.prepare(
      "INSERT INTO players (id,nickname,avatar,pin_hash,pin_salt,status,invite_code,created_at) VALUES (?,?,?,?,?,'pending',?,?)",
    ).bind(id, nickname, avatar, hash, salt, code, now).run();
  } catch {
    await env.DB.prepare("UPDATE invites SET uses=uses-1 WHERE code=? AND uses>0").bind(code).run();
    throw new HttpError(409, "Apelido já em uso");
  }
  return json({ ok: true, status: "pending", message: "Cadastro enviado. Aguarde o Master Supreme aprovar." });
});

route("POST", "/api/auth/login", async (req, env) => {
  const b = await body(req);
  const nickname = validNick(b.nickname);
  const pin = validPin(b.pin);
  const p = await env.DB.prepare("SELECT * FROM players WHERE nickname=?").bind(nickname).first<PlayerRow>();
  const now = Date.now();
  if (!p) {
    await hashPin(pin); // tempo constante aproximado
    throw new HttpError(401, "Apelido ou PIN incorretos");
  }
  if (p.locked_until > now) {
    const min = Math.ceil((p.locked_until - now) / 60000);
    throw new HttpError(429, `Muitas tentativas. Tente de novo em ${min} min.`);
  }
  const { hash } = await hashPin(pin, p.pin_salt);
  if (!timingSafeEqual(hash, p.pin_hash)) {
    const fails = p.failed_attempts + 1;
    const lock = fails >= MAX_PIN_ATTEMPTS ? now + LOCK_MINUTES * 60000 : 0;
    await env.DB.prepare("UPDATE players SET failed_attempts=?, locked_until=? WHERE id=?").bind(lock ? 0 : fails, lock, p.id).run();
    throw new HttpError(401, lock ? `PIN incorreto. Conta bloqueada por ${LOCK_MINUTES} min.` : `Apelido ou PIN incorretos (${MAX_PIN_ATTEMPTS - fails} tentativas restantes)`);
  }
  await env.DB.prepare("UPDATE players SET failed_attempts=0, locked_until=0 WHERE id=?").bind(p.id).run();
  if (p.status === "pending") throw new HttpError(403, "Seu cadastro ainda não foi aprovado pelo Master Supreme");
  if (p.status !== "active") throw new HttpError(403, "Acesso removido");
  return json({ ok: true }, 200, { "Set-Cookie": await issueSession(req, env, p) });
});

route("POST", "/api/auth/logout", async (req) => json({ ok: true }, 200, { "Set-Cookie": setCookie("rp_session", "", 0, isSecure(req)) }));

route("GET", "/api/avatars", async () => json({ avatars: AVATARS }));

// ---------- Passaporte Rahor + maioridade ----------

const PRE_SECRET = (env: Env) => env.SESSION_SECRET + ":pre";

route("GET", "/api/auth/config", async (_req, env) =>
  json({ passaporte: passaporteAtivo(env), origem: origemPassaporte(env), consultaOficial: consultaOficialAtiva(env) }),
);

async function preSession(req: Request, env: Env): Promise<PlayerRow & Record<string, unknown>> {
  const tok = cookie(req, "rp_pre");
  const s = tok ? await verifyToken<{ pid: string }>(tok, PRE_SECRET(env)) : null;
  if (!s) throw new HttpError(401, "Entre com o Passaporte de novo");
  const p = await env.DB.prepare("SELECT * FROM players WHERE id=?").bind(s.pid).first<PlayerRow & Record<string, unknown>>();
  if (!p || p.status === "removed") throw new HttpError(403, "Acesso removido");
  return p;
}

async function finishLogin(req: Request, env: Env, p: PlayerRow & Record<string, unknown>): Promise<Response> {
  if (p.status === "active" && (p.idade_status === "verificado" || p.idade_status === "declarado")) {
    return new Response(JSON.stringify({ ok: true }), {
      headers: [["Content-Type", "application/json"], ["Set-Cookie", await issueSession(req, env, p)], ["Set-Cookie", setCookie("rp_pre", "", 0, isSecure(req))]],
    });
  }
  const pre = await signToken({ pid: p.id, exp: Date.now() + 30 * 60_000 }, PRE_SECRET(env));
  return json({ ok: false, etapa: "idade", idade: p.idade_status, arroba: p.arroba }, 200, { "Set-Cookie": setCookie("rp_pre", pre, 1800, isSecure(req)) });
}

route("POST", "/api/auth/passaporte", async (req, env) => {
  if (!passaporteAtivo(env)) throw new HttpError(503, "Login pelo Passaporte ainda não configurado");
  const b = await body(req);
  const t = await validarBilhete(String(b.ticket ?? ""), env);
  if (!t) throw new HttpError(401, "Bilhete do Passaporte inválido ou vencido");
  // Bilhete de uso único
  await env.DB.prepare("DELETE FROM passaporte_bilhetes WHERE exp < ?").bind(Math.floor(Date.now() / 1000)).run();
  const used = await env.DB.prepare("INSERT OR IGNORE INTO passaporte_bilhetes (jti, exp) VALUES (?,?)").bind(t.jti, t.exp).run();
  if ((used.meta.changes ?? 0) !== 1) throw new HttpError(401, "Bilhete já usado");
  let p = await env.DB.prepare("SELECT * FROM players WHERE passaporte_id=?").bind(t.sub).first<PlayerRow & Record<string, unknown>>();
  if (p && p.status === "removed") throw new HttpError(403, "Acesso removido pelo Master Supreme");
  if (!p) {
    // Apelido = @ do Passaporte (com sufixo se já existir alguém com esse apelido por convite).
    let nick = t.u.slice(0, 16);
    for (let i = 2; await env.DB.prepare("SELECT 1 FROM players WHERE nickname=?").bind(nick).first(); i++) nick = `${t.u.slice(0, 13)}${i}`;
    const id = randomId();
    await env.DB.prepare(
      "INSERT INTO players (id,nickname,avatar,pin_hash,pin_salt,status,passaporte_id,arroba,idade_status,created_at) VALUES (?,?,?,'','', 'pending',?,?,'nao_verificado',?)",
    ).bind(id, nick, "♠", t.sub, t.u, Date.now()).run();
    p = (await env.DB.prepare("SELECT * FROM players WHERE id=?").bind(id).first<PlayerRow & Record<string, unknown>>())!;
  } else if (p.arroba !== t.u) {
    await env.DB.prepare("UPDATE players SET arroba=? WHERE id=?").bind(t.u, p.id).run(); // @ trocado no Passaporte
  }
  // Master Supreme: o nível vem do Passaporte e é reconferido a cada login (perde o poder se o nível mudar).
  const master = t.nivel === "master" ? 1 : 0;
  if (master) {
    await env.DB.prepare(
      "UPDATE players SET master=1, status='active', idade_status=CASE WHEN idade_status='verificado' THEN idade_status ELSE 'verificado' END, idade_metodo=COALESCE(idade_metodo,'master_passaporte'), idade_verificada_em=COALESCE(idade_verificada_em,?) WHERE id=?",
    ).bind(Date.now(), p.id).run();
  } else if (p.master) {
    await env.DB.prepare("UPDATE players SET master=0 WHERE id=?").bind(p.id).run();
  }
  if (master || p.master) p = (await env.DB.prepare("SELECT * FROM players WHERE id=?").bind(p.id).first<PlayerRow & Record<string, unknown>>())!;
  return finishLogin(req, env, p);
});

route("GET", "/api/idade", async (req, env) => {
  const p = await preSession(req, env);
  return json({ arroba: p.arroba, idade: p.idade_status, consultaOficial: consultaOficialAtiva(env) });
});

route("POST", "/api/idade", async (req, env) => {
  const p = await preSession(req, env);
  if (p.idade_status === "verificado") return finishLogin(req, env, p);
  if (p.idade_status === "recusado") throw new HttpError(403, "Verificação recusada. Fale com o Master Supreme.");
  const b = await body(req);
  if (b.declaro !== true) throw new HttpError(400, "Confirme a declaração");
  const nome = str(b.nome, "Nome completo", 5, 120);
  const cpf = soDigitos(String(b.cpf ?? ""));
  if (!cpfValido(cpf)) throw new HttpError(400, "CPF inválido");
  const nasc = String(b.nascimento ?? "");
  const anos = idade(nasc);
  if (anos === null) throw new HttpError(400, "Data de nascimento inválida");
  if (anos < 18) throw new HttpError(403, "O Rahor Poker é só para maiores de 18 anos");
  const hash = await cpfHash(cpf, env);
  const dono = await env.DB.prepare("SELECT id FROM players WHERE cpf_hash=? AND id!=?").bind(hash, p.id).first();
  if (dono) throw new HttpError(409, "Este CPF já está ligado a outra conta");

  if (consultaOficialAtiva(env)) {
    const c = await consultarSerpro(cpf, env);
    if (!c.ok) throw new HttpError(503, c.erro + ". Tente de novo em instantes.");
    const confere = c.regular && c.nascimento === nasc && nomeConfere(nome, c.nome) && (idade(c.nascimento) ?? 0) >= 18;
    if (!confere) throw new HttpError(403, "Os dados não conferem com a Receita Federal");
    await env.DB.prepare(
      "UPDATE players SET cpf_hash=?, cpf_final=?, idade_status='verificado', idade_metodo='receita', idade_verificada_em=?, status='active', nome_completo=NULL, nascimento=NULL WHERE id=?",
    ).bind(hash, cpf.slice(-2), Date.now(), p.id).run();
    const fresh = (await env.DB.prepare("SELECT * FROM players WHERE id=?").bind(p.id).first<PlayerRow & Record<string, unknown>>())!;
    return finishLogin(req, env, fresh);
  }
  // Sem consulta oficial: o Master confere (ex.: vendo um documento) e aprova no painel.
  await env.DB.prepare(
    "UPDATE players SET cpf_hash=?, cpf_final=?, nome_completo=?, nascimento=?, idade_status='pendente', status='pending' WHERE id=?",
  ).bind(hash, cpf.slice(-2), nome, nasc, p.id).run();
  return json({ ok: false, etapa: "aguardando", message: "Dados enviados. O Master Supreme confere e libera o seu acesso." });
});

// ---------- Jogador ----------

route("GET", "/api/me", async (req, env) => {
  const p = await requirePlayer(req, env);
  const naMesa = await env.DB.prepare("SELECT COALESCE(SUM(delta),0) AS s FROM ledger WHERE player_id=? AND account LIKE 'table:%'").bind(p.id).first<{ s: number }>();
  return json({ id: p.id, nickname: p.nickname, avatar: p.avatar, master: !!p.master, balance: await balance(env.DB, p.id, "wallet"), atTables: naMesa?.s ?? 0 });
});

route("GET", "/api/me/ledger", async (req, env) => {
  const p = await requirePlayer(req, env);
  const rows = await env.DB.prepare(
    "SELECT id, account, delta, kind, ref, reason, created_at FROM ledger WHERE player_id=? ORDER BY id DESC LIMIT 300",
  ).bind(p.id).all();
  return json({ balance: await balance(env.DB, p.id, "wallet"), entries: rows.results });
});

route("POST", "/api/me/recharge", async (req, env) => {
  const p = await requirePlayer(req, env);
  const b = await body(req);
  const amount = int(b.amount, "Valor", 1, 1_000_000);
  const note = typeof b.note === "string" ? b.note.slice(0, 140) : null;
  const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM recharge_requests WHERE player_id=? AND status='pending'").bind(p.id).first<{ n: number }>();
  if ((pending?.n ?? 0) >= 3) throw new HttpError(429, "Você já tem pedidos aguardando");
  await env.DB.prepare("INSERT INTO recharge_requests (id, player_id, amount, note, created_at) VALUES (?,?,?,?,?)").bind(randomId(), p.id, amount, note, Date.now()).run();
  return json({ ok: true });
});

route("GET", "/api/me/recharges", async (req, env) => {
  const p = await requirePlayer(req, env);
  const rows = await env.DB.prepare("SELECT id, amount, note, status, created_at, decided_at FROM recharge_requests WHERE player_id=? ORDER BY created_at DESC LIMIT 20").bind(p.id).all();
  return json({ requests: rows.results });
});

route("GET", "/api/tables", async (req, env) => {
  await requirePlayer(req, env);
  const rows = await env.DB.prepare("SELECT * FROM poker_tables WHERE status!='closed' ORDER BY created_at").all<Record<string, unknown>>();
  const tables = await Promise.all(
    rows.results.map(async (t) => {
      const s = await tableCall<{ seated: number; handNo: number; tour?: unknown }>(env, t.id as string, "summary").catch(() => ({ seated: 0, handNo: 0, tour: null }));
      return { ...t, seated: s.seated, tour: s.tour ?? null };
    }),
  );
  return json({ tables });
});

route("GET", "/api/ranking", async (req, env) => {
  await requirePlayer(req, env);
  const rows = await env.DB.prepare(
    `SELECT p.id, p.nickname, p.avatar,
       COALESCE((SELECT SUM(delta) FROM ledger l WHERE l.player_id=p.id AND l.kind='hand'),0) AS net,
       (SELECT COUNT(*) FROM hand_players hp WHERE hp.player_id=p.id) AS hands
     FROM players p WHERE p.status='active' ORDER BY net DESC, hands DESC LIMIT 50`,
  ).all();
  return json({ ranking: rows.results });
});

route("GET", "/api/hands", async (req, env) => {
  const p = await requirePlayer(req, env);
  const url = new URL(req.url);
  const table = url.searchParams.get("table");
  const rows = table
    ? await env.DB.prepare(
        `SELECT h.id, h.table_id, h.hand_no, h.ended_at, h.pot, h.board, t.name AS table_name,
           (SELECT net FROM hand_players hp WHERE hp.hand_id=h.id AND hp.player_id=?1) AS my_net,
           (SELECT cards FROM hand_players hp WHERE hp.hand_id=h.id AND hp.player_id=?1) AS my_cards
         FROM hands h LEFT JOIN poker_tables t ON t.id=h.table_id WHERE h.table_id=?2 ORDER BY h.ended_at DESC LIMIT 50`,
      ).bind(p.id, table).all()
    : await env.DB.prepare(
        `SELECT h.id, h.table_id, h.hand_no, h.ended_at, h.pot, h.board, t.name AS table_name, hp.net AS my_net, hp.cards AS my_cards
         FROM hand_players hp JOIN hands h ON h.id=hp.hand_id LEFT JOIN poker_tables t ON t.id=h.table_id
         WHERE hp.player_id=? ORDER BY h.ended_at DESC LIMIT 100`,
      ).bind(p.id).all();
  return json({ hands: rows.results });
});

route("GET", "/api/hands/:id", async (req, env, [id]) => {
  const p = await requirePlayer(req, env);
  const h = await env.DB.prepare("SELECT * FROM hands WHERE id=?").bind(id).first<{ summary: string; board: string }>();
  if (!h) throw new HttpError(404, "Mão não encontrada");
  // Cartas: só as próprias ou as mostradas no showdown.
  const cards = await env.DB.prepare("SELECT seat, cards, shown, player_id FROM hand_players WHERE hand_id=?").bind(id).all<{ seat: number; cards: string; shown: number; player_id: string }>();
  const visible = cards.results
    .filter((c) => c.shown || c.player_id === p.id)
    .map((c) => ({ seat: c.seat, cards: JSON.parse(c.cards) as string[], mine: c.player_id === p.id }));
  return json({ ...h, summary: JSON.parse(h.summary), board: JSON.parse(h.board), cards: visible });
});

// WebSocket da mesa: autentica e repassa ao Durable Object com identidade confiável.
route("GET", "/api/tables/:id/ws", async (req, env, [id]) => {
  if (req.headers.get("Upgrade") !== "websocket") throw new HttpError(426, "Esperado WebSocket");
  const p = await currentPlayer(req, env);
  if (!p) throw new HttpError(401, "Faça login");
  const t = await env.DB.prepare("SELECT status FROM poker_tables WHERE id=?").bind(id).first<{ status: string }>();
  if (!t || t.status === "closed") throw new HttpError(404, "Mesa não encontrada");
  const headers = new Headers({ Upgrade: "websocket" });
  headers.set("X-Player-Id", p.id);
  headers.set("X-Nickname", encodeURIComponent(p.nickname));
  headers.set("X-Avatar", encodeURIComponent(p.avatar));
  if ((p as unknown as { master?: number }).master === 1) headers.set("X-Master", "1");
  return tableStub(env, id).fetch("https://table/ws", { headers });
});

// ---------- Master Supreme ----------

async function requireMaster(req: Request, env: Env): Promise<string> {
  const a = await authorizeMaster(req, env);
  if (!a.ok) throw new HttpError(a.status, a.error);
  return a.who;
}

route("POST", "/api/master/login", async (req, env) => {
  const b = await body(req);
  if (typeof b.password !== "string" || !(await checkMasterPassword(b.password, env))) {
    await new Promise((r) => setTimeout(r, 800));
    throw new HttpError(401, "Senha incorreta");
  }
  const tok = await signToken({ m: 1, exp: Date.now() + 7 * 86400_000 }, env.SESSION_SECRET + ":master");
  return json({ ok: true }, 200, { "Set-Cookie": setCookie("rp_master", tok, 7 * 86400, isSecure(req)) });
});

route("GET", "/api/master/whoami", async (req, env) => {
  const a = await authorizeMaster(req, env);
  return json({ ok: a.ok, who: a.ok ? a.who : null, passaporte: passaporteAtivo(env), mode: env.ACCESS_AUD ? "access" : env.MASTER_PASSWORD || env.MASTER_PASSWORD_SHA256 ? "password" : env.DEV_MODE === "1" ? "dev" : "none" });
});

route("GET", "/api/master/players", async (req, env) => {
  await requireMaster(req, env);
  const rows = await env.DB.prepare(
    `SELECT p.id, p.nickname, p.avatar, p.status, p.invite_code, p.created_at, p.arroba, p.idade_status, p.idade_metodo,
       p.cpf_final, p.nome_completo, p.nascimento,
       COALESCE((SELECT SUM(delta) FROM ledger l WHERE l.player_id=p.id AND l.account='wallet'),0) AS wallet,
       COALESCE((SELECT SUM(delta) FROM ledger l WHERE l.player_id=p.id AND l.account LIKE 'table:%'),0) AS at_tables
     FROM players p WHERE p.id NOT IN ('bots','rahor') ORDER BY p.created_at, p.id`, // ordem fixa: aprovar não muda a posição dos cards
  ).all();
  return json({ players: rows.results });
});

route("POST", "/api/master/players/:id/approve", async (req, env, [id]) => {
  await requireMaster(req, env);
  const r = await env.DB.prepare(
    `UPDATE players SET status='active',
       idade_status=CASE WHEN idade_status='pendente' THEN 'verificado' ELSE idade_status END,
       idade_metodo=CASE WHEN idade_status='pendente' THEN 'master' ELSE idade_metodo END,
       idade_verificada_em=CASE WHEN idade_status='pendente' THEN ? ELSE idade_verificada_em END,
       nome_completo=NULL, nascimento=NULL
     WHERE id=? AND status!='active'`,
  ).bind(Date.now(), id).run();
  return json({ ok: (r.meta.changes ?? 0) > 0 });
});

route("POST", "/api/master/players/:id/reject-age", async (req, env, [id]) => {
  await requireMaster(req, env);
  await env.DB.prepare("UPDATE players SET idade_status='recusado', nome_completo=NULL, nascimento=NULL WHERE id=?").bind(id).run();
  return json({ ok: true });
});

route("POST", "/api/master/players/:id/remove", async (req, env, [id]) => {
  await requireMaster(req, env);
  await env.DB.prepare("UPDATE players SET status='removed', session_version=session_version+1 WHERE id=?").bind(id).run();
  const tables = await env.DB.prepare("SELECT id FROM poker_tables WHERE status!='closed'").all<{ id: string }>();
  await Promise.all(tables.results.map((t) => tableCall(env, t.id, "kick", { playerId: id }).catch(() => null)));
  return json({ ok: true });
});

route("POST", "/api/master/players/:id/reset-pin", async (req, env, [id]) => {
  await requireMaster(req, env);
  const pin = validPin((await body(req)).pin);
  const { hash, salt } = await hashPin(pin);
  await env.DB.prepare("UPDATE players SET pin_hash=?, pin_salt=?, failed_attempts=0, locked_until=0, session_version=session_version+1 WHERE id=?").bind(hash, salt, id).run();
  return json({ ok: true });
});

route("GET", "/api/master/invites", async (req, env) => {
  await requireMaster(req, env);
  const rows = await env.DB.prepare("SELECT * FROM invites ORDER BY created_at DESC LIMIT 100").all();
  return json({ invites: rows.results });
});

route("POST", "/api/master/invites", async (req, env) => {
  await requireMaster(req, env);
  const b = await body(req);
  const maxUses = int(b.maxUses ?? 1, "Usos", 1, 50);
  const days = int(b.days ?? 7, "Dias", 1, 90);
  const note = typeof b.note === "string" ? b.note.slice(0, 80) : null;
  const code = inviteCode();
  await env.DB.prepare("INSERT INTO invites (code, note, max_uses, expires_at, created_at) VALUES (?,?,?,?,?)").bind(code, note, maxUses, Date.now() + days * 86400_000, Date.now()).run();
  return json({ code });
});

route("POST", "/api/master/invites/:code/revoke", async (req, env, [code]) => {
  await requireMaster(req, env);
  await env.DB.prepare("UPDATE invites SET revoked=1 WHERE code=?").bind(code).run();
  return json({ ok: true });
});

route("POST", "/api/master/chips", async (req, env) => {
  const who = await requireMaster(req, env);
  const b = await body(req);
  const playerId = str(b.playerId, "Jogador", 1, 64);
  const amount = int(b.amount, "Valor", -10_000_000, 10_000_000);
  if (amount === 0) throw new HttpError(400, "Valor inválido");
  const reason = str(b.reason ?? (amount > 0 ? "Fichas do Master" : "Retirada do Master"), "Motivo", 1, 140);
  const p = await env.DB.prepare("SELECT id, nickname, status FROM players WHERE id=?").bind(playerId).first<{ id: string; nickname: string; status: string }>();
  if (!p) throw new HttpError(404, "Jogador não encontrado");
  // O painel manda o apelido que a pessoa confirmou: se não bater, nada é lançado.
  if (b.nickname !== undefined && b.nickname !== p.nickname) throw new HttpError(409, "O jogador mudou na tela. Recarregue e confira antes de lançar.");
  if (p.status !== "active") throw new HttpError(400, "Aprove o jogador antes de dar fichas");
  if (!(await grant(env.DB, playerId, amount, reason, who))) throw new HttpError(400, "Saldo da carteira insuficiente para retirar");
  return json({ ok: true, nickname: p.nickname, balance: await balance(env.DB, playerId, "wallet") });
});

route("GET", "/api/master/ledger", async (req, env) => {
  await requireMaster(req, env);
  const pid = new URL(req.url).searchParams.get("player");
  const q = pid
    ? env.DB.prepare("SELECT l.*, p.nickname FROM ledger l JOIN players p ON p.id=l.player_id WHERE l.player_id=? ORDER BY l.id DESC LIMIT 500").bind(pid)
    : env.DB.prepare("SELECT l.*, p.nickname FROM ledger l JOIN players p ON p.id=l.player_id ORDER BY l.id DESC LIMIT 500");
  return json({ entries: (await q.all()).results });
});

route("GET", "/api/master/recharges", async (req, env) => {
  await requireMaster(req, env);
  const rows = await env.DB.prepare(
    "SELECT r.*, p.nickname FROM recharge_requests r JOIN players p ON p.id=r.player_id ORDER BY r.status='pending' DESC, r.created_at DESC LIMIT 100",
  ).all();
  return json({ requests: rows.results });
});

route("POST", "/api/master/recharges/:id/:decision", async (req, env, [id, decision]) => {
  const who = await requireMaster(req, env);
  if (decision !== "approve" && decision !== "deny") throw new HttpError(404, "Rota");
  const r = await env.DB.prepare("SELECT * FROM recharge_requests WHERE id=? AND status='pending'").bind(id).first<{ player_id: string; amount: number }>();
  if (!r) throw new HttpError(404, "Pedido não encontrado ou já decidido");
  const upd = await env.DB.prepare("UPDATE recharge_requests SET status=?, decided_at=? WHERE id=? AND status='pending'").bind(decision === "approve" ? "approved" : "denied", Date.now(), id).run();
  if ((upd.meta.changes ?? 0) !== 1) throw new HttpError(409, "Pedido já decidido");
  let toTable = 0;
  if (decision === "approve") {
    await grant(env.DB, r.player_id, r.amount, "Recarga aprovada", who);
    // Se estiver sentado, as fichas caem na mesa entre mãos.
    const tables = await env.DB.prepare("SELECT id FROM poker_tables WHERE status!='closed'").all<{ id: string }>();
    for (const t of tables.results) {
      const res = await tableCall<{ queued: number }>(env, t.id, "topup", { playerId: r.player_id, amount: r.amount }).catch(() => ({ queued: 0 }));
      if (res.queued > 0) {
        toTable = res.queued;
        break;
      }
    }
  }
  return json({ ok: true, toTable });
});

route("GET", "/api/master/tables", async (req, env) => {
  await requireMaster(req, env);
  const rows = await env.DB.prepare("SELECT * FROM poker_tables ORDER BY status='closed', created_at DESC").all<Record<string, unknown>>();
  const tables = await Promise.all(
    rows.results.map(async (t) =>
      t.status === "closed" ? { ...t, seated: 0 } : { ...t, ...(await tableCall<object>(env, t.id as string, "summary").catch(() => ({}))) },
    ),
  );
  return json({ tables });
});

route("POST", "/api/master/tables", async (req, env) => {
  await requireMaster(req, env);
  const b = await body(req);
  const name = str(b.name, "Nome", 2, 40);
  const smallBlind = int(b.smallBlind, "Small blind", 1, 1_000_000);
  const bigBlind = int(b.bigBlind, "Big blind", smallBlind, 2_000_000);
  const maxSeats = int(b.maxSeats ?? 9, "Lugares", 2, 9);
  const actionSeconds = int(b.actionSeconds ?? 30, "Tempo", 10, 120);
  const timeBankSeconds = int(b.timeBankSeconds ?? 60, "Banco de tempo", 0, 600);
  const minBuyIn = int(b.minBuyIn ?? bigBlind * 20, "Buy-in mínimo", bigBlind, 100_000_000);
  const maxBuyIn = int(b.maxBuyIn ?? bigBlind * 100, "Buy-in máximo", minBuyIn, 100_000_000);
  // Bots só em mesa de treino: as fichas de brincadeira nunca se misturam com as da carteira.
  const practice = b.practice === true;
  const bots = practice ? int(b.bots ?? 0, "Bots", 0, maxSeats - 1) : 0;
  // Mesa valendo com bots: só se o Master permitir; as fichas deles vêm da Banca dos bots.
  // Torneio: inscrição (fichas da carteira), fichas iniciais, subida de blinds e divisão do prêmio.
  let tournament: { buyIn: number; startingStack: number; levelMinutes: number; baseSmall: number; baseBig: number; pcts: number[] } | null = null;
  if (b.tournament && typeof b.tournament === "object" && !practice) {
    const t = b.tournament as Record<string, unknown>;
    const pcts = validPcts(t.pcts);
    if (!pcts) throw new HttpError(400, "Premiação inválida: percentuais inteiros somando no máximo 100");
    tournament = {
      buyIn: int(t.buyIn, "Inscrição", 1, 100_000_000),
      startingStack: int(t.startingStack, "Fichas iniciais", bigBlind * 10, 100_000_000),
      levelMinutes: int(t.levelMinutes ?? 5, "Minutos por nível", 1, 60),
      baseSmall: smallBlind, baseBig: bigBlind, pcts,
    };
  }
  const allowBots = !practice && !tournament && b.allowBots === true;
  const fillBots = (practice || allowBots) && b.fillBots === true;
  const id = await createTable(env, { name, smallBlind, bigBlind, maxSeats, actionSeconds, timeBankSeconds, minBuyIn, maxBuyIn, practice, bots, fillBots, allowBots, ownerId: null, tournament });
  return json({ ok: true, id });
});

async function createTable(env: Env, t: {
  name: string; smallBlind: number; bigBlind: number; maxSeats: number; actionSeconds: number; timeBankSeconds: number;
  minBuyIn: number; maxBuyIn: number; practice: boolean; bots: number; fillBots: boolean; allowBots?: boolean; ownerId: string | null;
  tournament?: unknown;
}): Promise<string> {
  const id = randomId(9);
  await env.DB.prepare(
    "INSERT INTO poker_tables (id,name,small_blind,big_blind,max_seats,action_seconds,time_bank_seconds,min_buyin,max_buyin,status,created_at,practice,bots,fill_bots,owner_id,allow_bots,tournament) VALUES (?,?,?,?,?,?,?,?,?,'open',?,?,?,?,?,?,?)",
  ).bind(id, t.name, t.smallBlind, t.bigBlind, t.maxSeats, t.actionSeconds, t.timeBankSeconds, t.minBuyIn, t.maxBuyIn, Date.now(), t.practice ? 1 : 0, t.bots, t.fillBots ? 1 : 0, t.ownerId, t.allowBots ? 1 : 0, t.tournament ? JSON.stringify(t.tournament) : null).run();
  await tableCall(env, id, "init", { id, ...t, allowBots: !!t.allowBots });
  return id;
}

// Ticket de torneio (comprado do lobby ou da mesa): o valor sai da carteira e fica na mesa até a premiação.
route("POST", "/api/tables/:id/ticket", async (req, env, [id]) => {
  const p = await requirePlayer(req, env);
  const b = await body(req);
  await tableCall(env, id, "ticket", { playerId: p.id, nickname: p.nickname, avatar: p.avatar, op: b.op === "refund" ? "refund" : "buy" });
  return json({ ok: true });
});

// Qualquer jogador pode abrir a própria mesa de treino: fichas de brincadeira, nada sai da carteira.
route("POST", "/api/tables/practice", async (req, env) => {
  const p = await requirePlayer(req, env);
  const b = await body(req);
  const blinds: Record<string, [number, number]> = { baixo: [5, 10], medio: [25, 50], alto: [100, 200] };
  const [smallBlind, bigBlind] = blinds[String(b.level ?? "baixo")] ?? blinds.baixo;
  const maxSeats = int(b.maxSeats ?? 6, "Lugares", 2, 9);
  const bots = int(b.bots ?? Math.min(3, maxSeats - 1), "Bots", 0, maxSeats - 1);
  const fillBots = b.fillBots === true;
  // Uma mesa de treino aberta por jogador: a anterior é encerrada.
  const old = await env.DB.prepare("SELECT id FROM poker_tables WHERE owner_id=? AND practice=1 AND status!='closed'").bind(p.id).all<{ id: string }>();
  for (const t of old.results) {
    await tableCall(env, t.id, "close", {}).catch(() => {});
    await env.DB.prepare("UPDATE poker_tables SET status='closed' WHERE id=?").bind(t.id).run();
  }
  const id = await createTable(env, {
    name: `Treino de ${p.nickname}`.slice(0, 40), smallBlind, bigBlind, maxSeats, actionSeconds: 30, timeBankSeconds: 60,
    minBuyIn: bigBlind * 20, maxBuyIn: bigBlind * 100, practice: true, bots, fillBots, ownerId: p.id,
  });
  return json({ ok: true, id });
});

route("GET", "/api/master/tables/:id/debug", async (req, env, [id]) => {
  await requireMaster(req, env);
  return json(await tableCall(env, id, "debug"));
});

route("POST", "/api/master/tables/:id/:op", async (req, env, [id, op]) => {
  await requireMaster(req, env);
  if (op === "start") {
    await tableCall(env, id, "tour_start", {});
    return json({ ok: true });
  }
  if (!["pause", "resume", "close"].includes(op)) throw new HttpError(404, "Rota");
  const status = op === "pause" ? "paused" : op === "resume" ? "open" : "closed";
  await tableCall(env, id, op, {});
  await env.DB.prepare("UPDATE poker_tables SET status=? WHERE id=?").bind(status, id).run();
  return json({ ok: true });
});

// Banca dos bots: saldo e abastecimento (grant/revoke no extrato, como qualquer carteira).
route("GET", "/api/master/bots-bank", async (req, env) => {
  await requireMaster(req, env);
  const r = await env.DB.prepare(
    "SELECT COALESCE(SUM(CASE WHEN account='wallet' THEN delta END),0) AS wallet, COALESCE(SUM(CASE WHEN account LIKE 'table:%' THEN delta END),0) AS tables FROM ledger WHERE player_id='bots'",
  ).first<{ wallet: number; tables: number }>();
  const house = await env.DB.prepare("SELECT COALESCE(SUM(delta),0) AS b FROM ledger WHERE player_id='rahor' AND account='wallet'").first<{ b: number }>();
  return json({ wallet: r?.wallet ?? 0, atTables: r?.tables ?? 0, house: house?.b ?? 0 });
});

route("POST", "/api/master/bots-bank", async (req, env) => {
  const who = await requireMaster(req, env);
  const b = await body(req);
  const amount = int(b.amount, "Valor", -100_000_000, 100_000_000);
  if (amount === 0) throw new HttpError(400, "Valor inválido");
  const kind = amount > 0 ? "grant" : "revoke";
  const by = who || "master";
  const res = await env.DB.prepare(
    `INSERT INTO ledger (tx_id, player_id, account, delta, kind, ref, reason, created_by, created_at)
     SELECT ?, 'bots', 'wallet', ?, ?, NULL, ?, ?, ?
     WHERE ? > 0 OR (SELECT COALESCE(SUM(delta),0) FROM ledger WHERE player_id='bots' AND account='wallet') >= ?`,
  ).bind(randomId(), amount, kind, amount > 0 ? "Master abasteceu a Banca dos bots" : "Master retirou da Banca dos bots", by, Date.now(), amount, -amount).run();
  if (!res.meta.changes) throw new HttpError(400, "A banca não tem esse saldo para retirar");
  return json({ ok: true });
});

route("GET", "/api/master/audit", async (req, env) => {
  await requireMaster(req, env);
  const tot = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN kind='grant' THEN delta END),0) AS granted,
       COALESCE(SUM(CASE WHEN kind='revoke' THEN delta END),0) AS revoked,
       COALESCE(SUM(CASE WHEN kind NOT IN ('grant','revoke') THEN delta END),0) AS internal,
       COALESCE(SUM(CASE WHEN account='wallet' THEN delta END),0) AS wallets,
       COALESCE(SUM(CASE WHEN account LIKE 'table:%' THEN delta END),0) AS tables
     FROM ledger`,
  ).first<{ granted: number; revoked: number; internal: number; wallets: number; tables: number }>();
  const open = await env.DB.prepare("SELECT id, name FROM poker_tables WHERE status!='closed'").all<{ id: string; name: string }>();
  const tableChecks = await Promise.all(
    open.results.map(async (t) => {
      const live = await tableCall<{ stacks: Record<string, number> }>(env, t.id, "stacks").catch(() => ({ stacks: {} as Record<string, number> }));
      const led = await env.DB.prepare("SELECT player_id, SUM(delta) AS b FROM ledger WHERE account=? GROUP BY player_id HAVING b!=0").bind(`table:${t.id}`).all<{ player_id: string; b: number }>();
      const ledger = Object.fromEntries(led.results.map((r) => [r.player_id, r.b]));
      const ids = new Set([...Object.keys(ledger), ...Object.keys(live.stacks)]);
      const mismatches = [...ids].filter((i) => (ledger[i] ?? 0) !== (live.stacks[i] ?? 0));
      return { id: t.id, name: t.name, ok: mismatches.length === 0, mismatches };
    }),
  );
  const t = tot!;
  const ok = t.internal === 0 && t.wallets + t.tables === t.granted + t.revoked && tableChecks.every((c) => c.ok);
  return json({ ok, ...t, tableChecks });
});

export async function handleApi(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  try {
    for (const [method, re, h] of routes) {
      if (method !== req.method) continue;
      const m = url.pathname.match(re);
      if (m) return await h(req, env, m.slice(1).map(decodeURIComponent));
    }
    return json({ error: "Não encontrado" }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Erro interno" }, 500);
  }
}
