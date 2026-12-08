// Fluxo do Passaporte contra o servidor local, assinando bilhetes com uma chave de TESTE
// (o papel do core-web). Uso: PRIV=/caminho/chave-privada-teste.json node tests/sim/passaporte-flow.mjs
import { readFileSync } from "node:fs";
const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const priv = await crypto.subtle.importKey("jwk", JSON.parse(readFileSync(process.env.PRIV, "utf8")), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
const b64 = (b) => Buffer.from(b).toString("base64url");
const t = () => Math.floor(Date.now() / 1000);
const bilhete = async (sub, u) => {
  const parte = b64(JSON.stringify({ iss: "rahorgroup.com", aud: "poker", sub, u, jti: crypto.randomUUID(), iat: t(), exp: t() + 120 }));
  return `${parte}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, new TextEncoder().encode(parte)))}`;
};
let fails = 0;
const check = (cond, m) => { console.log(cond ? "✅" : "❌", m); if (!cond) fails++; };
const call = async (path, body, cookie) => {
  const r = await fetch(BASE + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Cookie: cookie ?? "" }, body: body ? JSON.stringify(body) : undefined });
  const cookies = r.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
  return { s: r.status, d: await r.json().catch(() => null), cookie: cookies.join("; ") };
};
const run = Date.now().toString(36).slice(-5);
const sub = `uuid-${run}`;
const tk = await bilhete(sub, `ramon${run}`);
const a = await call("/api/auth/passaporte", { ticket: tk });
check(a.s === 200 && a.d.etapa === "idade" && a.cookie.includes("rp_pre"), "1º login pelo Passaporte pede verificação 18+");
const replay = await call("/api/auth/passaporte", { ticket: tk });
check(replay.s === 401, "bilhete reusado é recusado");
const me0 = await call("/api/me", null, a.cookie);
check(me0.s === 401, "antes da verificação não há sessão de jogo");
const menor = await call("/api/idade", { nome: "Ramon Teste", cpf: "529.982.247-25", nascimento: "2010-01-01", declaro: true }, a.cookie);
check(menor.s === 403, "menor de 18 é recusado");
const cpfRuim = await call("/api/idade", { nome: "Ramon Teste", cpf: "123.456.789-00", nascimento: "1990-01-01", declaro: true }, a.cookie);
check(cpfRuim.s === 400, "CPF inválido é recusado");
const cpf = `${run}`; // CPF válido por execução: gera um a partir de dígitos aleatórios
const base9 = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
const dv = (d) => { const n = d.length; let s = 0; for (let i = 0; i < n; i++) s += d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
const d10 = [...base9, dv(base9)]; const cpfOk = [...d10, dv(d10)].join("");
void cpf;
const ok = await call("/api/idade", { nome: "Ramon Teste", cpf: cpfOk, nascimento: "1990-05-20", declaro: true }, a.cookie);
check(ok.s === 200 && ok.d.etapa === "aguardando", "dados válidos ficam aguardando conferência do Master");
const pl = (await call("/api/master/players")).d.players.find((p) => p.arroba === `ramon${run}`);
check(pl && pl.idade_status === "pendente" && pl.cpf_final === cpfOk.slice(-2) && !("cpf" in pl), "Master vê nome, nascimento e só o final do CPF");
// Outro Passaporte com o mesmo CPF
const b2 = await call("/api/auth/passaporte", { ticket: await bilhete(`outro-${run}`, `amigo${run}`) });
const dup = await call("/api/idade", { nome: "Outra Pessoa", cpf: cpfOk, nascimento: "1990-05-20", declaro: true }, b2.cookie);
check(dup.s === 409, "mesmo CPF em outra conta é recusado");
await call(`/api/master/players/${pl.id}/approve`, {});
const pl2 = (await call("/api/master/players")).d.players.find((p) => p.id === pl.id);
check(pl2.idade_status === "verificado" && !pl2.nome_completo && !pl2.nascimento, "após aprovar: verificado e nome/nascimento apagados");
const b = await call("/api/auth/passaporte", { ticket: await bilhete(sub, `ramon${run}`) });
check(b.s === 200 && b.d.ok === true && b.cookie.includes("rp_session"), "próximo login entra direto");
const me = await call("/api/me", null, b.cookie);
check(me.s === 200 && me.d.nickname === `ramon${run}`.slice(0, 16), "conta ligada ao @ do Passaporte");
const pin = await call("/api/auth/login", { nickname: me.d.nickname, pin: "0000" });
check(pin.s === 401, "conta do Passaporte não entra por PIN");
console.log(fails ? `${fails} falha(s)` : "Tudo verde ✅");
process.exit(fails ? 1 : 0);
