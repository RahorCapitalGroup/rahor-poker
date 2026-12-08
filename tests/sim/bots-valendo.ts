/**
 * Bots em mesa valendo: Master abastece a Banca dos bots, cria sala com bots permitidos
 * e "completar", um humano joga algumas mãos e a auditoria tem que fechar.
 * Uso: BASE=http://127.0.0.1:8787 node --experimental-strip-types tests/sim/bots-valendo.ts
 */
import WebSocket from "ws";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const run = Date.now().toString(36).slice(-5);
let failures = 0;
const fail = (m: string) => { failures++; console.error("❌", m); };
const ok = (m: string) => console.log("✅", m);

async function http(path: string, body?: unknown, cookie = "") {
  const res = await fetch(BASE + path, { method: body !== undefined ? "POST" : "GET", headers: { "Content-Type": "application/json", Cookie: cookie }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: (await res.json().catch(() => null)) as any, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const bank0 = (await http("/api/master/bots-bank")).data;
  const tooMuch = await http("/api/master/bots-bank", { amount: -(bank0.wallet + 1) });
  if (tooMuch.status === 400) ok("Banca não fica negativa"); else fail("retirada acima do saldo da banca aceita");
  await http("/api/master/bots-bank", { amount: 50_000 });
  const bank1 = (await http("/api/master/bots-bank")).data;
  if (bank1.wallet === bank0.wallet + 50_000) ok(`Banca abastecida: ${bank1.wallet}`); else fail("abastecer banca");

  const code = (await http("/api/master/invites", { maxUses: 1, days: 1, note: "bots" })).data.code;
  const nick = `hum${run}`;
  await http("/api/auth/register", { code, nickname: nick, pin: "1234", avatar: "🎲", maior: true });
  const p = (await http("/api/master/players")).data.players.find((x: any) => x.nickname === nick);
  if ((await http("/api/master/players")).data.players.some((x: any) => x.id === "bots")) fail("banca aparece na lista de jogadores");
  await http(`/api/master/players/${p.id}/approve`, {});
  await http("/api/master/chips", { playerId: p.id, amount: 5000, reason: "teste bots" });
  const cookie = (await http("/api/auth/login", { nickname: nick, pin: "1234" })).cookie;

  const t = await http("/api/master/tables", { name: `Bots ${run}`, smallBlind: 5, bigBlind: 10, maxSeats: 4, actionSeconds: 10, timeBankSeconds: 0, minBuyIn: 200, maxBuyIn: 1000, allowBots: true, fillBots: true });
  const tableId = t.data.id;
  const bank2 = (await http("/api/master/bots-bank")).data;
  if (bank2.atTables === bank1.atTables + 3000) ok("3 bots sentaram com 1000 cada, da banca"); else fail(`bots na mesa: ${bank2.atTables - bank1.atTables}`);

  let view: any = null;
  const errors: string[] = [];
  const ws = new WebSocket(`${BASE.replace("http", "ws")}/api/tables/${tableId}/ws`, { headers: { Cookie: cookie } });
  await new Promise((r) => ws.on("open", r));
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.t === "error") errors.push(m.message);
    if (m.t !== "state") return;
    view = m.view;
    const legal = view.you.legal;
    if (legal) setTimeout(() => ws.send(JSON.stringify({ t: "action", type: legal.canCheck ? "check" : "call" })), 30);
  });
  await wait(500);
  if (view.canManageBots) fail("jogador comum pode mexer nos bots"); else ok("Jogador comum não mexe nos bots da mesa valendo");
  ws.send(JSON.stringify({ t: "bot", op: "add" }));
  await wait(400);
  if (errors.some((e) => e.includes("Master"))) ok("Pedido de bot de jogador comum recusado"); else fail("bot add de jogador comum não foi recusado");
  ws.send(JSON.stringify({ t: "sit", seat: view.seats.findIndex((s: any) => !s), buyIn: 1000 }));
  const t0 = Date.now();
  while ((view?.handNo ?? 0) < 6 && Date.now() - t0 < 240_000) await wait(300);
  ok(`${view.handNo} mãos com bots valendo`);
  ws.send(JSON.stringify({ t: "leave" }));
  while (view.you.seat !== null && Date.now() - t0 < 300_000) await wait(300);
  await wait(1500);
  const audit = (await http("/api/master/audit")).data;
  const tc = audit.tableChecks.find((x: any) => x.id === tableId);
  if (tc?.ok) ok("Mesa: fichas dos bots batem com o extrato da banca"); else fail("auditoria da mesa: " + JSON.stringify(tc));
  if (audit.internal === 0) ok("Extrato: movimentos internos somam 0"); else fail("internal != 0");
  await http(`/api/master/tables/${tableId}/close`, {});
  await wait(2000);
  const bank3 = (await http("/api/master/bots-bank")).data;
  const me = (await http("/api/me", undefined, cookie)).data;
  const total = bank3.wallet + bank3.atTables + me.balance + (me.atTables ?? 0);
  const expected = bank1.wallet + bank1.atTables + 5000;
  if (total === expected) ok(`Fichas conservadas entre jogador e banca: ${total}`); else fail(`conservação: ${total} != ${expected}`);
  ws.close();
  console.log(failures ? `\n${failures} falha(s)` : "\nTudo verde ✅");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
