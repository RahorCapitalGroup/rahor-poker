/**
 * Torneio de ponta a ponta: 4 amigos se inscrevem com 10, recebem 1000 em fichas,
 * jogam até sobrar um e o prêmio (60/20/10, 10% da banca) cai nas carteiras.
 * Uso: BASE=http://127.0.0.1:8787 node --experimental-strip-types tests/sim/torneio.ts
 */
import WebSocket from "ws";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const run = Date.now().toString(36).slice(-5);
let failures = 0;
const fail = (m: string) => { failures++; console.error("❌", m); };
const ok = (m: string) => console.log("✅", m);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function http(path: string, body?: unknown, cookie = "") {
  const res = await fetch(BASE + path, { method: body !== undefined ? "POST" : "GET", headers: { "Content-Type": "application/json", Cookie: cookie }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: (await res.json().catch(() => null)) as any, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

interface P { nick: string; id: string; cookie: string; ws?: WebSocket; view?: any; end?: any; errors: string[] }

async function main() {
  const N = 4;
  const code = (await http("/api/master/invites", { maxUses: N, days: 1, note: "torneio" })).data.code;
  const ps: P[] = [];
  for (let i = 0; i < N; i++) {
    const nick = `tor${run}${i}`;
    await http("/api/auth/register", { code, nickname: nick, pin: "1234", avatar: "🎲", maior: true });
    const p = (await http("/api/master/players")).data.players.find((x: any) => x.nickname === nick);
    await http(`/api/master/players/${p.id}/approve`, {});
    await http("/api/master/chips", { playerId: p.id, amount: 100, reason: "torneio" });
    ps.push({ nick, id: p.id, cookie: (await http("/api/auth/login", { nickname: nick, pin: "1234" })).cookie, errors: [] });
  }
  const bad = await http("/api/master/tables", { name: "x", smallBlind: 5, bigBlind: 10, maxSeats: 6, tournament: { buyIn: 10, startingStack: 1000, pcts: [80, 30] } });
  if (bad.status === 400) ok("Premiação acima de 100% recusada"); else fail("premiação inválida aceita");
  const t = await http("/api/master/tables", { name: `Torneio ${run}`, smallBlind: 25, bigBlind: 50, maxSeats: 6, actionSeconds: 10, timeBankSeconds: 0, tournament: { buyIn: 10, startingStack: 1000, levelMinutes: 1, pcts: [60, 20, 10] } });
  const tableId = t.data.id;
  ok(`Torneio criado: ${tableId}`);

  for (const p of ps) {
    p.ws = new WebSocket(`${BASE.replace("http", "ws")}/api/tables/${tableId}/ws`, { headers: { Cookie: p.cookie } });
    await new Promise((r) => p.ws!.on("open", r));
    p.ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.t === "error") p.errors.push(m.message);
      if (m.t === "event" && m.e.k === "tournament_end") p.end = m.e;
      if (m.t !== "state") return;
      p.view = m.view;
      const legal = m.view.you.legal;
      // Todo mundo agressivo para o torneio acabar rápido.
      if (legal) setTimeout(() => p.ws!.send(JSON.stringify(Math.random() < 0.7 ? { t: "action", type: "allin" } : { t: "action", type: legal.canCheck ? "check" : "call" })), 20);
    });
  }
  await wait(500);
  ps[0].ws!.send(JSON.stringify({ t: "sit", seat: 0, buyIn: 0 }));
  await wait(500);
  if (ps[0].errors.length && !ps[0].view.seats[0]) ok("Sem ticket não senta: " + ps[0].errors[0]); else fail("sentou sem ticket");
  ps[0].errors = [];
  ps.forEach((p) => p.ws!.send(JSON.stringify({ t: "ticket", op: "buy" })));
  await wait(800);
  const w0 = (await http("/api/me", undefined, ps[0].cookie)).data.balance;
  if (w0 === 90 && ps[0].view.tournament.hasTicket) ok("Ticket de 10 $PKR comprado com a carteira"); else fail(`carteira após ticket: ${w0}`);
  ps[0].ws!.send(JSON.stringify({ t: "ticket", op: "refund" }));
  await wait(600);
  const wr = (await http("/api/me", undefined, ps[0].cookie)).data.balance;
  if (wr === 100 && !ps[0].view.tournament.hasTicket) ok("Ticket devolvido antes de começar"); else fail(`carteira após devolução: ${wr}`);
  ps[0].ws!.send(JSON.stringify({ t: "ticket", op: "buy" }));
  await wait(600);
  ps.forEach((p, i) => p.ws!.send(JSON.stringify({ t: "sit", seat: i, buyIn: 0 })));
  await wait(1500);
  const w1 = (await http("/api/me", undefined, ps[0].cookie)).data.balance;
  if (w1 === 90) ok("Inscrição de 10 saiu da carteira"); else fail(`carteira após inscrição: ${w1} ${ps[0].errors.join("; ")}`);
  const tv = ps[0].view.tournament;
  if (tv.entrants === N && ps[0].view.seats[0].stack === 1000) ok(`4 inscritos com 1000 fichas de torneio; prêmios ${tv.prizes.join("/")} e banca ${tv.house}`);
  else fail("inscrição: " + JSON.stringify(tv));
  ps[0].ws!.send(JSON.stringify({ t: "topup", amount: 100 }));
  await wait(300);
  if (ps[0].errors.some((e) => e.includes("recarga"))) ok("Sem recarga no torneio"); else fail("recarga no torneio não foi recusada");
  const st = await http(`/api/master/tables/${tableId}/start`, {});
  if (st.status === 200) ok("Master iniciou o torneio"); else fail("iniciar: " + JSON.stringify(st.data));
  const t0 = Date.now();
  while (!ps.every((p) => p.end) && Date.now() - t0 < 300_000) await wait(500);
  const end = ps[0].end;
  if (!end) { fail("torneio não terminou"); process.exit(1); }
  ok(`Campeão: ${end.places[0].nickname} · ${end.places.map((p: any) => `${p.place}º ${p.nickname} +${p.prize}`).join(" · ")}`);
  if (end.pool === 40 && end.places.map((p: any) => p.prize).join() === "24,8,4,0" && end.house === 4) ok("Divisão 60/20/10 de 40 = 24/8/4 e 4 para a banca");
  else fail("divisão: " + JSON.stringify(end));
  await wait(2000);
  for (const pl of end.places) {
    const p = ps.find((x) => x.id === pl.playerId)!;
    const bal = (await http("/api/me", undefined, p.cookie)).data.balance;
    if (bal === 90 + pl.prize) ok(`${pl.place}º ${p.nick}: carteira ${bal}`); else fail(`${p.nick} carteira ${bal}, esperado ${90 + pl.prize}`);
  }
  const bank = (await http("/api/master/bots-bank")).data;
  ok(`Banca Rahor Poker agora: ${bank.house}`);
  const audit = (await http("/api/master/audit")).data;
  const tc = audit.tableChecks.find((x: any) => x.id === tableId);
  if (audit.internal === 0 && (!tc || tc.ok)) ok("Auditoria: extrato fecha"); else fail("auditoria: " + JSON.stringify({ internal: audit.internal, tc }));
  const champ = ps.find((x) => x.id === end.places[0].playerId)!;
  const led = (await http("/api/me/ledger", undefined, champ.cookie)).data.entries;
  const net = led.filter((e: any) => e.kind === "hand").reduce((a: number, e: any) => a + e.delta, 0);
  if (net === 14) ok("Ranking/extrato: campeão +14 (24 de prêmio − 10 de inscrição)"); else fail(`resultado do campeão no extrato: ${net}`);
  for (const p of ps) p.ws!.close();
  console.log(failures ? `\n${failures} falha(s)` : "\nTudo verde ✅");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
