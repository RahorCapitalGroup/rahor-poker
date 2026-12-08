import type { Env } from "./env";
import { fromB64url } from "./crypto";

export interface BilhetePoker {
  iss: string;
  aud: string;
  sub: string; // id da conta no Passaporte
  u: string; // @arroba
  nome?: string;
  foto?: string | null;
  jti: string;
  iat: number;
  exp: number;
}

export const passaporteAtivo = (env: Env) => !!env.PASSAPORTE_CHAVE_PUBLICA;
export const origemPassaporte = (env: Env) => env.PASSAPORTE_ORIGEM || "https://rahorgroup.com";

/**
 * Valida o bilhete emitido por rahorgroup.com/api/passaporte/poker-ticket.
 * Formato igual ao bilhete do ecossistema: base64url(JSON).base64url(assinatura ECDSA P-256/SHA-256).
 * O poker só tem a chave PÚBLICA: não consegue emitir bilhetes.
 */
export async function validarBilhete(bilhete: string, env: Env, agora = Date.now()): Promise<BilhetePoker | null> {
  if (!env.PASSAPORTE_CHAVE_PUBLICA || typeof bilhete !== "string" || bilhete.length > 4000) return null;
  const [parte, assinatura] = bilhete.split(".");
  if (!parte || !assinatura) return null;
  let chave: CryptoKey;
  try {
    const jwk = JSON.parse(env.PASSAPORTE_CHAVE_PUBLICA);
    delete jwk.d; // por garantia: nunca usar parte privada
    chave = await crypto.subtle.importKey("jwk", { ...jwk, key_ops: ["verify"] }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch {
    return null;
  }
  let ok = false;
  try {
    ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, chave, fromB64url(assinatura), new TextEncoder().encode(parte));
  } catch {
    return null;
  }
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
  return d;
}
