import type { Env } from "./env";

// Segredos podem vir de `wrangler secret` (preferido) ou da tabela app_config do D1,
// preenchida na instalação. Assim o deploy pelo Git (Workers Builds) funciona sem passos manuais.
let cache: { at: number; values: Record<string, string> } | null = null;

export async function withConfig(env: Env): Promise<Env> {
  if (!cache || Date.now() - cache.at > 5 * 60_000) {
    try {
      const rows = await env.DB.prepare("SELECT key, value FROM app_config").all<{ key: string; value: string }>();
      cache = { at: Date.now(), values: Object.fromEntries(rows.results.map((r) => [r.key, r.value])) };
    } catch {
      cache = { at: Date.now(), values: {} };
    }
  }
  const v = cache.values;
  return {
    ...env,
    SESSION_SECRET: env.SESSION_SECRET || v.SESSION_SECRET,
    CPF_PEPPER: env.CPF_PEPPER || v.CPF_PEPPER,
    MASTER_PASSWORD_SHA256: env.MASTER_PASSWORD_SHA256 || v.MASTER_PASSWORD_SHA256,
    PASSAPORTE_CHAVE_PUBLICA: env.PASSAPORTE_CHAVE_PUBLICA || v.PASSAPORTE_CHAVE_PUBLICA,
    PASSAPORTE_TICKET_SEGREDO: env.PASSAPORTE_TICKET_SEGREDO || v.PASSAPORTE_TICKET_SEGREDO,
  } as Env;
}
