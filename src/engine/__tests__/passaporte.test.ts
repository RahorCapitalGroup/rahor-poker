import { describe, expect, it } from "vitest";
import { cpfValido, idade, nomeConfere, consultarSerpro } from "../../worker/cpf";
import { validarBilhete } from "../../worker/passaporte";
import { b64url } from "../../worker/crypto";

describe("CPF e idade", () => {
  it("valida dígitos verificadores", () => {
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("52998224724")).toBe(false);
    expect(cpfValido("111.111.111-11")).toBe(false);
    expect(cpfValido("123")).toBe(false);
  });
  it("calcula idade completa", () => {
    const hoje = new Date(Date.UTC(2026, 11, 8));
    expect(idade("2008-12-08", hoje)).toBe(18);
    expect(idade("2008-12-09", hoje)).toBe(17);
    expect(idade("2001-02-30", hoje)).toBeNull();
    expect(idade("xx", hoje)).toBeNull();
  });
  it("confere primeiro e último nome sem acento", () => {
    expect(nomeConfere("João da Silva", "JOAO PEDRO DA SILVA")).toBe(true);
    expect(nomeConfere("Maria Souza", "JOAO SOUZA")).toBe(false);
  });
  it("consulta SERPRO: converte nascimento e situação", async () => {
    const fake = (async (url: string) => {
      if (String(url).endsWith("/token")) return new Response(JSON.stringify({ access_token: "t" }));
      return new Response(JSON.stringify({ nome: "FULANO DE TAL", nascimento: "15031990", situacao: { codigo: "0" } }));
    }) as typeof fetch;
    const r = await consultarSerpro("52998224725", { SERPRO_CONSUMER_KEY: "k", SERPRO_CONSUMER_SECRET: "s" } as any, fake);
    expect(r).toEqual({ ok: true, nascimento: "1990-03-15", nome: "FULANO DE TAL", regular: true });
  });
});

describe("bilhete do Passaporte", () => {
  async function setup() {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
    const sign = async (d: object) => {
      const parte = b64url(new TextEncoder().encode(JSON.stringify(d)));
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, new TextEncoder().encode(parte));
      return `${parte}.${b64url(sig)}`;
    };
    return { env: { PASSAPORTE_CHAVE_PUBLICA: JSON.stringify(pub) } as any, sign };
  }
  const t = () => Math.floor(Date.now() / 1000);
  it("aceita bilhete válido e recusa adulterado, vencido ou de outro app", async () => {
    const { env, sign } = await setup();
    const base = { iss: "rahorgroup.com", aud: "poker", sub: "uuid-1", u: "ramon", jti: "j1", iat: t(), exp: t() + 120 };
    const ok = await sign(base);
    expect((await validarBilhete(ok, env))?.u).toBe("ramon");
    const [p, s] = ok.split(".");
    const adulterado = b64url(new TextEncoder().encode(JSON.stringify({ ...base, u: "outro" }))) + "." + s;
    expect(await validarBilhete(adulterado, env)).toBeNull();
    expect(await validarBilhete(await sign({ ...base, exp: t() - 1 }), env)).toBeNull();
    expect(await validarBilhete(await sign({ ...base, aud: "rfm" }), env)).toBeNull();
    expect(await validarBilhete(await sign({ ...base, exp: t() + 3600 }), env)).toBeNull();
    expect(await validarBilhete(p, env)).toBeNull();
  });
  it("chave de outro emissor não valida", async () => {
    const a = await setup();
    const b = await setup();
    const tk = await a.sign({ iss: "rahorgroup.com", aud: "poker", sub: "x", u: "abc", jti: "j", iat: t(), exp: t() + 60 });
    expect(await validarBilhete(tk, b.env)).toBeNull();
  });
});
