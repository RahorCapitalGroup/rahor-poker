import type { Env } from "./env";
import { fromB64url, timingSafeEqual, verifyToken } from "./crypto";
import { passaporteAtivo } from "./passaporte";

interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
let certCache: { team: string; at: number; keys: Jwk[] } | null = null;

async function accessKeys(team: string): Promise<Jwk[]> {
  if (certCache && certCache.team === team && Date.now() - certCache.at < 10 * 60_000) return certCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("Falha ao buscar chaves do Access");
  const body = (await res.json()) as { keys: Jwk[] };
  certCache = { team, at: Date.now(), keys: body.keys };
  return body.keys;
}

/** Valida o JWT que o Cloudflare Access injeta (Cf-Access-Jwt-Assertion). Devolve o e-mail. */
export async function verifyAccessJwt(token: string, env: Env): Promise<string | null> {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const dec = (s: string) => JSON.parse(new TextDecoder().decode(fromB64url(s)));
  let header: { kid: string; alg: string }, payload: { aud: string | string[]; exp: number; iss: string; email?: string; nbf?: number };
  try {
    header = dec(parts[0]);
    payload = dec(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== "RS256") return null;
  const jwk = (await accessKeys(env.ACCESS_TEAM_DOMAIN)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const now = Date.now() / 1000;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (payload.exp < now || (payload.nbf && payload.nbf > now + 60)) return null;
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  return payload.email ?? null;
}

export type MasterAuth = { ok: true; who: string } | { ok: false; status: number; error: string };

function cookie(req: Request, name: string): string | null {
  const m = (req.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

/**
 * Autoriza o Master Supreme.
 * 1. Cloudflare Access (padrão em produção) quando ACCESS_AUD está configurado.
 * 2. Contingência: senha do Master (sessão assinada) só se o Access ainda não foi configurado.
 * 3. DEV_MODE=1 (somente local).
 */
export async function authorizeMaster(req: Request, env: Env): Promise<MasterAuth> {
  // 0. Passaporte Rahor: jogador logado cujo Passaporte tem nível "master". Sem senha.
  const sess = cookie(req, "rp_session");
  if (sess && env.SESSION_SECRET) {
    const s = await verifyToken<{ pid: string; v: number }>(sess, env.SESSION_SECRET);
    if (s) {
      const p = await env.DB.prepare("SELECT nickname, arroba, status, master, session_version FROM players WHERE id=?").bind(s.pid)
        .first<{ nickname: string; arroba: string | null; status: string; master: number; session_version: number }>();
      if (p && p.master === 1 && p.status === "active" && p.session_version === s.v) return { ok: true, who: `@${p.arroba ?? p.nickname}` };
    }
  }
  if (env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN) {
    const jwt = req.headers.get("Cf-Access-Jwt-Assertion") ?? cookie(req, "CF_Authorization");
    if (!jwt) return { ok: false, status: 401, error: "Acesso do Master exige Cloudflare Access" };
    const email = await verifyAccessJwt(jwt, env);
    if (!email) return { ok: false, status: 403, error: "Token do Access inválido" };
    const allowed = (env.MASTER_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(email.toLowerCase())) return { ok: false, status: 403, error: "E-mail sem permissão de Master" };
    return { ok: true, who: email };
  }
  if (env.MASTER_PASSWORD || env.MASTER_PASSWORD_SHA256) {
    const tok = cookie(req, "rp_master");
    if (tok && (await verifyToken<{ m: 1 }>(tok, env.SESSION_SECRET + ":master"))) return { ok: true, who: "master" };
    return { ok: false, status: 401, error: "Entre com a senha do Master" };
  }
  if (env.DEV_MODE === "1") return { ok: true, who: "dev-master" };
  if (passaporteAtivo(env)) return { ok: false, status: 401, error: "Entre com o Passaporte Rahor de nível Master" };
  return { ok: false, status: 503, error: "Painel Master não configurado" };
}

export async function checkMasterPassword(given: string, env: Env): Promise<boolean> {
  if (env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN) return false;
  if (env.MASTER_PASSWORD) return timingSafeEqual(given, env.MASTER_PASSWORD);
  if (env.MASTER_PASSWORD_SHA256) {
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(given)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    return timingSafeEqual(h, env.MASTER_PASSWORD_SHA256.toLowerCase());
  }
  return false;
}
