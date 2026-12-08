import type { Env } from "./env";
import { fromB64url } from "./crypto";

export interface BilhetePoker {
  iss: string;
  aud: string;
  sub: string; // id da conta no Passaporte
  u: string; // @arroba
  nivel?: string; // "master" = Master Supreme do ecossistema
  nome?: string;
  foto?: string | null;
  jti: string;
  iat: number;
  exp: number;
}

export const passaporteAtivo = (env: Env) => !!(env.PASSAPORTE_CHAVE_PUBLICA || env.PASSAPORTE_TICKET_SEGREDO);

const enc = new TextEncoder();

/** Assinatura HMAC no mesmo formato dos tickets do rFM e do Domínios: base64url(JSON).base64url(HMAC(segredo, parte)). */
async function hmacConfere(parte: string, assinatura: string, segredo: string): Promise<boolean> {
  const chave = await crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  try {
    return await crypto.subtle.verify("HMAC", chave, fromB64url(assinatura), enc.encode(parte));
  } catch {
    return false;
  }
}

async function ecdsaConfere(parte: string, assinatura: string, publica: string): Promise<boolean> {
  try {
    const jwk = JSON.parse(publica);
    delete jwk.d; // por garantia: nunca usar parte privada
    const chave = await crypto.subtle.importKey("jwk", { ...jwk, key_ops: ["verify"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, chave, fromB64url(assinatura), enc.encode(parte));
  } catch {
    return false;
  }
}
export const origemPassaporte = (env: Env) => env.PASSAPORTE_ORIGEM || "https://rahorgroup.com";

/**
 * Valida o bilhete emitido por rahorgroup.com/api/passaporte/poker-ticket.
 * Formato: base64url(JSON).base64url(assinatura). Aceita HMAC-SHA256 (segredo derivado, como o rFM)
 * ou ECDSA P-256 (chave pública).
 */
export async function validarBilhete(bilhete: string, env: Env, agora = Date.now()): Promise<BilhetePoker | null> {
  if (!passaporteAtivo(env) || typeof bilhete !== "string" || bilhete.length > 4000) return null;
  const [parte, assinatura, sobra] = bilhete.split(".");
  if (!parte || !assinatura || sobra !== undefined) return null;
  let ok = false;
  if (env.PASSAPORTE_TICKET_SEGREDO) ok = await hmacConfere(parte, assinatura, env.PASSAPORTE_TICKET_SEGREDO);
  if (!ok && env.PASSAPORTE_CHAVE_PUBLICA) ok = await ecdsaConfere(parte, assinatura, env.PASSAPORTE_CHAVE_PUBLICA);
  if (!ok) return null;
  let d: BilhetePoker;
  try {
    d = JSON.parse(new TextDecoder().decode(fromB64url(parte)));
  } catch {
    return null;
  }
  const t = Math.floor(agora / 1000);
  if (d.iss !== "rahorgroup.com" || d.aud !== "poker") return null;
  if (typeof d.exp !== "number" || d.exp < t || d.exp - t > 600) return null;
  if (typeof d.sub !== "string" || !d.sub || typeof d.jti !== "string" || !d.jti) return null;
  if (typeof d.u !== "string" || !/^[a-z0-9][a-z0-9_.]{2,23}$/.test(d.u)) return null;
  if (d.nivel !== undefined && typeof d.nivel !== "string") return null;
  return d;
}
