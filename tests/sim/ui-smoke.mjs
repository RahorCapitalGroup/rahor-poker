// Teste de interface: 3 navegadores (iPhone) entram, sentam e jogam pela UI.
// Uso: BASE=http://127.0.0.1:8787 OUT=/tmp/shots node tests/sim/ui-smoke.mjs
import { createRequire } from "node:module";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const OUT = process.env.OUT ?? ".";
const run = Date.now().toString(36).slice(-4);
const j = async (p, b) => {
  const r = await fetch(BASE + p, { method: b ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined });
  return r.json();
};
const browser = await chromium.launch();
const errors = [];
const leaks = [];

// Master pela UI
const mctx = await browser.newContext({ ...devices["iPhone 14 Pro"] });
const m = await mctx.newPage();
m.on("pageerror", (e) => errors.push("master: " + e.message));
await m.goto(BASE + "/master");
await m.getByRole("button", { name: "Convites" }).click();
await m.getByLabel("Usos").fill("5");
await m.getByRole("button", { name: "Gerar convite" }).click();
const code = (await m.locator(".invite-out .code").textContent()).trim();
await m.screenshot({ path: `${OUT}/master-convite.png` });

const players = [];
for (let i = 0; i < 3; i++) {
  const ctx = await browser.newContext({ ...devices["iPhone 14 Pro"] });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`p${i}: ` + e.stack));
  const nick = `ui${run}${i}`;
  await page.goto(`${BASE}/?convite=${code}`);
  await page.getByLabel("Apelido").fill(nick);
  await page.getByLabel(/PIN/).fill("4321");
  if (i === 0) {
    await page.screenshot({ path: `${OUT}/entrada-convite.png` });
    const p2 = await ctx.newPage();
    await p2.goto(BASE + "/");
    await p2.waitForTimeout(500);
    await p2.screenshot({ path: `${OUT}/entrada.png` });
    await p2.close();
  }
  await page.getByLabel(/18 anos/).check();
  await page.getByRole("button", { name: "Pedir entrada" }).click();
  await page.getByText(/Aguarde o Master/).waitFor();
  players.push({ ctx, page, nick, frames: [] });
}
// convites de 1 uso: usa API para os outros dois se o primeiro esgotou
// (a UI criou convite com 1 uso por padrão; os demais registros acima usaram o mesmo código?)
await m.getByRole("button", { name: "Jogadores" }).click();
await m.waitForTimeout(500);
await m.screenshot({ path: `${OUT}/master-jogadores.png` });
const list = (await j("/api/master/players")).players.filter((p) => p.nickname.startsWith(`ui${run}`));
for (const p of list) {
  await j(`/api/master/players/${p.id}/approve`, {});
  await j("/api/master/chips", { playerId: p.id, amount: 3000, reason: "Teste UI" });
}
const t = await j("/api/master/tables", { name: `Mesa UI ${run}`, smallBlind: 10, bigBlind: 20, maxSeats: 6, minBuyIn: 400, maxBuyIn: 2000 });

for (const [i, p] of players.entries()) {
  if (!list.find((x) => x.nickname === p.nick)) continue;
  p.ok = true;
  p.page.on("websocket", (ws) => ws.on("framereceived", (f) => p.frames.push(String(f.payload))));
  const pinLink = p.page.getByRole("button", { name: "Tenho convite e PIN" });
  if (await pinLink.isVisible().catch(() => false)) await pinLink.click();
  await p.page.getByLabel("Apelido").fill(p.nick);
  await p.page.getByLabel(/PIN/).fill("4321");
  await p.page.locator("form button.btn.gold").click();
  await p.page.getByText("Carteira").waitFor();
  if (i === 0) await p.page.screenshot({ path: `${OUT}/lobby.png` });
  await p.page.getByText(`Mesa UI ${run}`).click();
  await p.page.locator(".felt").waitFor();
  p.page.once("dialog", (d) => d.accept("1000"));
  await p.page.locator(".sit-btn").first().click();
  await p.page.waitForTimeout(400);
}
const active = players.filter((p) => p.ok);
console.log("jogadores ativos:", active.length);
// Joga algumas mãos clicando: passa/paga sempre
const t0 = Date.now();
let shotTaken = false;
while (Date.now() - t0 < 60000) {
  for (const p of active) {
    const btn = p.page.locator(".btn.act").nth(1);
    if (await btn.isVisible().catch(() => false)) {
      if (!shotTaken && p === active[0]) {
        await p.page.screenshot({ path: `${OUT}/mesa-retrato.png` });
        shotTaken = true;
      }
      await btn.click().catch(() => {});
    }
  }
  const hand = await active[0].page.locator(".table-title small").textContent();
  if (/Mão #4/.test(hand)) break;
  await active[0].page.waitForTimeout(250);
}
await active[0].page.waitForTimeout(500);
await active[0].page.screenshot({ path: `${OUT}/mesa-retrato-2.png` });
await active[1].page.setViewportSize({ width: 844, height: 390 });
await active[1].page.waitForTimeout(600);
await active[1].page.screenshot({ path: `${OUT}/mesa-paisagem.png` });
await active[0].page.locator(".help-btn").click();
await active[0].page.waitForTimeout(400);
await active[0].page.screenshot({ path: `${OUT}/ajuda-ranking.png` });
await active[0].page.getByRole("button", { name: "Entendi" }).click();
await active[0].page.getByRole("button", { name: /Chat/ }).click();
await active[0].page.locator(".emojis button").first().click();
await active[0].page.waitForTimeout(300);
await active[0].page.screenshot({ path: `${OUT}/mesa-chat.png` });

// Verifica vazamento nos frames reais do navegador
for (const p of active) {
  for (const raw of p.frames) {
    const msg = JSON.parse(raw);
    if (msg.t !== "state") continue;
    const v = msg.view;
    for (const s of v.seats) {
      if (!s || s.seat === v.you.seat || !s.cards) continue;
      const revealed = v.street === "complete" && v.lastResults?.some((r) => r.seat === s.seat && r.handName);
      if (!revealed) leaks.push(`${p.nick} viu cartas do lugar ${s.seat} na mão ${v.handNo} (${v.street})`);
    }
  }
}
// Histórico
const h = active[0].page;
await h.goto(BASE + "/historico");
await h.locator(".table-row").first().click();
await h.locator(".step-text").waitFor();
await h.getByRole("button", { name: "⏭" }).click();
await h.screenshot({ path: `${OUT}/historico-replay.png` });
await m.getByRole("button", { name: "Auditoria" }).click();
await m.waitForTimeout(800);
await m.screenshot({ path: `${OUT}/master-auditoria.png` });

console.log("frames verificados:", active.reduce((a, p) => a + p.frames.length, 0));
console.log("erros de página:", errors.length ? errors : "nenhum");
console.log("vazamentos:", leaks.length ? leaks : "nenhum");
await browser.close();
process.exit(errors.length || leaks.length ? 1 : 0);
