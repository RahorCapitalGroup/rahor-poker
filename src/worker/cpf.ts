import type { Env } from "./env";

export function soDigitos(s: string): string {
  return String(s ?? "").replace(/\D/g, "");
}

/** Valida os dígitos verificadores do CPF (não prova identidade nem idade). */
export function cpfValido(cpf: string): boolean {
  const d = soDigitos(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** Idade completa em anos na data `hoje` (nascimento em AAAA-MM-DD). */
export function idade(nascimento: string, hoje = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nascimento);
  if (!m) return null;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, da));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== da) return null;
  let a = hoje.getUTCFullYear() - y;
  if (hoje.getUTCMonth() + 1 < mo || (hoje.getUTCMonth() + 1 === mo && hoje.getUTCDate() < da)) a--;
  return a >= 0 && a < 130 ? a : null;
}

export async function cpfHash(cpf: string, env: Env): Promise<string> {
  const pepper = env.CPF_PEPPER || env.SESSION_SECRET;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pepper + ":cpf"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(soDigitos(cpf)));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export const consultaOficialAtiva = (env: Env) => !!(env.SERPRO_CONSUMER_KEY && env.SERPRO_CONSUMER_SECRET);

export type Consulta =
  | { ok: true; nascimento: string; nome: string; regular: boolean }
  | { ok: false; erro: string };

/**
 * Consulta oficial na Receita Federal via SERPRO (API "Consulta CPF", contrato pago).
 * Devolve nascimento e situação do CPF para conferir com o que o jogador informou.
 */
export async function consultarSerpro(cpf: string, env: Env, buscar: typeof fetch = fetch): Promise<Consulta> {
  const base = env.SERPRO_BASE_URL || "https://gateway.apiserpro.serpro.gov.br";
  try {
    const tok = await buscar(`${base}/token`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${env.SERPRO_CONSUMER_KEY}:${env.SERPRO_CONSUMER_SECRET}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (!tok.ok) return { ok: false, erro: "Falha ao autenticar na consulta oficial" };
    const { access_token } = (await tok.json()) as { access_token: string };
    const r = await buscar(`${base}/consulta-cpf-df/v1/cpf/${soDigitos(cpf)}`, { headers: { Authorization: `Bearer ${access_token}`, Accept: "application/json" } });
    if (r.status === 404) return { ok: false, erro: "CPF não encontrado na Receita" };
    if (!r.ok) return { ok: false, erro: "Consulta oficial indisponível" };
    const d = (await r.json()) as { nome?: string; nascimento?: string; situacao?: { codigo?: string } };
    const n = String(d.nascimento ?? ""); // DDMMAAAA
    if (!/^\d{8}$/.test(n)) return { ok: false, erro: "Resposta sem data de nascimento" };
    return { ok: true, nascimento: `${n.slice(4)}-${n.slice(2, 4)}-${n.slice(0, 2)}`, nome: d.nome ?? "", regular: d.situacao?.codigo === "0" };
  } catch {
    return { ok: false, erro: "Consulta oficial indisponível" };
  }
}

export function nomeConfere(informado: string, oficial: string): boolean {
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z ]/g, "").split(/\s+/).filter(Boolean);
  const a = norm(informado);
  const b = norm(oficial);
  return a.length > 0 && b.length > 0 && a[0] === b[0] && a[a.length - 1] === b[b.length - 1];
}
