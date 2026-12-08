/**
 * Simulação de mesa: N jogadores via WebSocket jogando mãos completas contra
 * um servidor rodando (wrangler dev). Verifica:
 *  - nenhuma mensagem leva cartas fechadas de outro jogador antes do showdown;
 *  - cartas de quem não foi ao showdown nunca aparecem para os outros;
 *  - queda de conexão (auto check/fold) e volta ao lugar;
 *  - entrada/saída entre mãos;
 *  - o extrato fecha (auditoria) e o total de fichas se conserva.
 *
 * Uso: BASE=http://127.0.0.1:8787 HANDS=25 node --experimental-strip-types tests/sim/simulate.ts
 */
import WebSocket from "ws";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const HANDS = Number(process.env.HANDS ?? 25);
const N = Number(process.env.PLAYERS ?? 6);
const MASTER_COOKIE = process.env.MASTER_COOKIE ?? "";
const run = Date.now().toString(36).slice(-5);

let failures = 0;
const fail = (m: string) => { failures++; console.error("❌", m); };
const ok = (m: string) => console.log("✅", m);

async function http(path: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", Cookie: [opts.cookie, MASTER_COOKIE].filter(Boolean).join("; ") },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data: any = await res.json().catch(() => null);
  return { status: res.status, data, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}

interface Bot {
  name: string;
  id: string;
  cookie: string;
  ws?: WebSocket;
  seat: number;
  view?: any;
  msgs: { raw: string; handNo: number; street: string | null; at: number }[];
  ownCards: Map<number, string[]>;
  paused: boolean;
  topping?: boolean;
}

const bots: Bot[] = [];

function connect(b: Bot): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace("http", "ws")}/api/tables/${tableId}/ws`, { headers: { Cookie: b.cookie } });
    b.ws = ws;
    ws.on("open", () => resolve());
    ws.on("error", reject);
    ws.on("message", (raw) => {
      const s = raw.toString();
      const m = JSON.parse(s);
      if (m.t === "state") {
        b.view = m.view;
        b.msgs.push({ raw: s, handNo: m.view.handNo, street: m.view.street, at: Date.now() });
        const mine = m.view.you.seat !== null ? m.view.seats[m.view.you.seat] : null;
        if (mine?.cards) b.ownCards.set(m.view.handNo, mine.cards);
        // Sem fichas na mesa: recarrega da carteira (aplicado entre mãos).
        if (mine && mine.stack === 0 && !mine.inHand && !m.view.you.pendingTopup && !b.paused && !b.topping) {
          b.topping = true;
          b.ws?.send(JSON.stringify({ t: "topup", amount: 600 }));
          setTimeout(() => (b.topping = false), 3000);
        }
        const legal = m.view.you.legal;
        if (legal && !b.paused) setTimeout(() => decide(b, legal, m.view), 15 + Math.random() * 40);
      } else {
        b.msgs.push({ raw: s, handNo: b.view?.handNo ?? 0, street: b.view?.street ?? null, at: Date.now() });
      }
    });
  });
}

function decide(b: Bot, legal: any, view: any) {
  if (b.view?.you.legal?.seat !== legal.seat || b.view.handNo !== view.handNo) return;
  const r = Math.random();
  let msg: any;
  if (r < 0.12) msg = { t: "action", type: legal.canCheck ? "check" : "fold" };
  else if (r < 0.6) msg = { t: "action", type: legal.canCheck ? "check" : "call" };
  else if (r < 0.92 && (legal.canBet || legal.canRaise)) {
    const to = Math.min(legal.maxTo, legal.minTo + Math.floor(Math.random() * legal.minTo));
    msg = { t: "action", type: to >= legal.maxTo ? "allin" : legal.canBet ? "bet" : "raise", amount: to };
  } else if (r < 0.95 && (legal.canBet || legal.canRaise)) msg = { t: "action", type: "allin" };
  else msg = { t: "action", type: legal.canCheck ? "check" : "call" };
  b.ws?.send(JSON.stringify(msg));
}

let tableId = "";

async function waitFor(cond: () => boolean, ms: number, label: string) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`Tempo esgotado: ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function main() {
  console.log(`Servidor: ${BASE} · ${N} jogadores · ${HANDS} mãos`);
  // 1. Master cria convite, aprova e dá fichas
  const inv = await http("/api/master/invites", { body: { maxUses: N + 1, days: 1, note: "sim" } });
  if (inv.status !== 200) throw new Error("Master indisponível: " + JSON.stringify(inv.data));
  const code = inv.data.code;
  for (let i = 0; i < N; i++) {
    const name = `bot${run}${i}`;
    const reg = await http("/api/auth/register", { body: { code, nickname: name, pin: "1234", avatar: "🎲", maior: true } });
    if (reg.status !== 200) throw new Error("registro: " + JSON.stringify(reg.data));
    const pending = await http("/api/auth/login", { body: { nickname: name, pin: "1234" } });
    if (pending.status !== 403) fail("login antes da aprovação deveria ser negado");
    bots.push({ name, id: "", cookie: "", seat: i, msgs: [], ownCards: new Map(), paused: false });
  }
  const players = (await http("/api/master/players")).data.players;
  for (const b of bots) {
    const p = players.find((x: any) => x.nickname === b.name);
    b.id = p.id;
    await http(`/api/master/players/${p.id}/approve`, { body: {} });
    await http("/api/master/chips", { body: { playerId: p.id, amount: 20000, reason: "Simulação" } });
    const login = await http("/api/auth/login", { body: { nickname: b.name, pin: "1234" } });
    if (login.status !== 200 || !login.cookie) throw new Error("login falhou");
    b.cookie = login.cookie;
  }
  // PIN errado + bloqueio
  for (let k = 0; k < 5; k++) await http("/api/auth/login", { body: { nickname: bots[0].name, pin: "9999" } });
  const locked = await http("/api/auth/login", { body: { nickname: bots[0].name, pin: "1234" } });
  if (locked.status === 429) ok("PIN: bloqueio após 5 tentativas erradas");
  else fail(`PIN: esperado 429 após 5 erros, veio ${locked.status}`);
  // jogador comum não acessa o painel Master? (em dev o master é liberado; testamos o inverso: retirar mais que o saldo)
  const over = await http("/api/master/chips", { body: { playerId: bots[1].id, amount: -999999, reason: "teste" } });
  if (over.status === 400) ok("Master não consegue deixar carteira negativa");
  else fail("retirada maior que o saldo foi aceita");

  // 2. Cria mesa
  const t = await http("/api/master/tables", {
    body: { name: `Sim ${run}`, smallBlind: 5, bigBlind: 10, maxSeats: Math.max(N, 2), actionSeconds: 10, timeBankSeconds: 5, minBuyIn: 200, maxBuyIn: 2000 },
  });
  tableId = t.data.id;
  ok(`Mesa criada: ${tableId}`);

  // 3. Conecta e senta
  for (const b of bots) await connect(b);
  await waitFor(() => bots.every((b) => b.view), 5000, "estado inicial");
  // sentar com saldo insuficiente
  bots[0].ws!.send(JSON.stringify({ t: "sit", seat: 0, buyIn: 999999 }));
  for (const b of bots) b.ws!.send(JSON.stringify({ t: "sit", seat: b.seat, buyIn: 1000 }));
  await waitFor(() => bots.every((b) => b.view?.you.seat === b.seat), 8000, "todos sentados");
  ok("Todos sentados");

  // Ação fora da vez deve ser rejeitada
  await waitFor(() => bots[0].view?.toAct !== null && bots[0].view?.toAct !== undefined, 10000, "primeira mão");
  const notTurn = bots.find((b) => b.view.toAct !== b.seat)!;
  const before = notTurn.msgs.length;
  notTurn.ws!.send(JSON.stringify({ t: "action", type: "fold" }));
  await waitFor(() => notTurn.msgs.slice(before).some((m) => m.raw.includes('"t":"error"')), 3000, "erro fora da vez");
  ok("Ação fora da vez rejeitada pelo servidor");

  // 4. Joga mãos; no meio, um cai e volta, outro sai e volta.
  let disconnected = false;
  let left = false;
  const t0 = Date.now();
  while ((bots[2].view?.handNo ?? 0) < HANDS) {
    const h = bots[2].view?.handNo ?? 0;
    if (!disconnected && h >= Math.floor(HANDS / 3)) {
      disconnected = true;
      const b = bots[1];
      b.paused = true;
      b.ws!.close();
      console.log(`… ${b.name} caiu na mão ${h}`);
      await waitFor(() => (bots[2].view?.handNo ?? 0) >= h + 2, 90000, "mãos com jogador desconectado");
      b.paused = false;
      await connect(b);
      await waitFor(() => b.view?.you.seat === b.seat, 5000, "reconexão");
      ok(`${b.name} reconectou e o lugar foi mantido`);
    }
    if (!left && h >= Math.floor((2 * HANDS) / 3)) {
      left = true;
      const b = bots[Math.min(3, bots.length - 1)];
      b.ws!.send(JSON.stringify({ t: "leave" }));
      await waitFor(() => b.view?.you.seat === null, 60000, "saída entre mãos");
      ok(`${b.name} saiu entre mãos`);
      const sit = b.view.seats.findIndex((s: any) => s === null);
      b.seat = sit;
      b.ws!.send(JSON.stringify({ t: "sit", seat: sit, buyIn: 200 }));
      await waitFor(() => b.view?.you.seat === sit, 5000, "voltar a sentar");
      ok(`${b.name} voltou no lugar ${sit}`);
    }
    if (Date.now() - t0 > 15 * 60_000) throw new Error("simulação lenta demais");
    await new Promise((r) => setTimeout(r, 200));
  }
  ok(`${bots[2].view.handNo} mãos jogadas`);

  // 4b. Chat (com quem mandou), áudio e histórico do chat ao reconectar
  {
    const [a, b] = [bots[0], bots[1]];
    const got = () => b.msgs.filter((m) => m.raw.includes('"t":"chat"')).map((m) => JSON.parse(m.raw));
    a.ws!.send(JSON.stringify({ t: "chat", text: "oi mesa" }));
    await waitFor(() => got().some((m) => m.text === "oi mesa" && m.playerId === a.id && m.id), 5000, "chat com playerId");
    const tiny = "data:audio/webm;codecs=opus;base64," + Buffer.from("x".repeat(300)).toString("base64");
    await new Promise((r) => setTimeout(r, 900));
    a.ws!.send(JSON.stringify({ t: "voice", data: tiny, ms: 1200 }));
    await waitFor(() => got().some((m) => m.voice === tiny && m.playerId === a.id), 5000, "áudio no chat");
    a.ws!.send(JSON.stringify({ t: "voice", data: "data:text/html;base64,PHNjcmlwdD4=", ms: 1000 }));
    await waitFor(() => a.msgs.some((m) => m.raw.includes('"t":"error"') && m.raw.includes("udio")), 5000, "áudio inválido recusado");
    ok("Chat com remetente, áudio entregue e áudio inválido recusado");
  }

  // 4c. Guardar fichas na carteira sem sair da mesa
  {
    const b = bots[3];
    b.paused = false;
    const before = (await http("/api/me", { cookie: b.cookie })).data.balance;
    await waitFor(() => (b.view?.seats[b.view.you.seat]?.stack ?? 0) > 1 && !b.view.you.pendingCashout, 60000, "ter fichas");
    const stack0 = b.view.seats[b.view.you.seat].stack;
    const amount = Math.floor(stack0 / 2) || 1;
    b.ws!.send(JSON.stringify({ t: "cashout", amount: stack0 + 999999 }));
    await waitFor(() => b.msgs.some((m) => m.raw.includes("disponíveis na mesa")), 5000, "cashout acima do saldo recusado");
    b.ws!.send(JSON.stringify({ t: "cashout", amount }));
    // Confere no extrato: a carteira dele recebe exatamente o valor guardado (outros movimentos não atrapalham).
    let entry: any = null;
    for (let t = 0; t < 240 && !entry; t++) {
      await new Promise((r) => setTimeout(r, 500));
      const led = (await http("/api/me/ledger", { cookie: b.cookie })).data.entries;
      entry = led.find((e: any) => e.kind === "cashout" && e.account === "wallet" && e.delta === amount && String(e.reason).startsWith("Fichas guardadas"));
    }
    if (b.view.you.seat === null) fail("cashout parcial tirou o jogador da mesa");
    if (entry) ok(`${b.name} guardou ${amount} fichas na carteira (antes ${before}) e continua sentado`);
    else fail(`cashout parcial não apareceu no extrato (esperado +${amount})`);
  }

  // 5. Todos saem
  for (const b of bots) b.paused = true;
  // deixa a mão atual terminar por tempo/auto
  for (const b of bots) b.ws!.send(JSON.stringify({ t: "leave" }));
  await waitFor(() => bots.every((b) => b.view?.you.seat === null), 120000, "todos saíram");
  ok("Todos saíram da mesa");

  // 6. Vazamento de cartas
  const handsSeen = new Set<number>();
  for (const b of bots) for (const h of b.ownCards.keys()) handsSeen.add(h);
  let checked = 0;
  for (const p of bots) {
    for (const q of bots) {
      if (p === q) continue;
      for (const [h, cards] of q.ownCards) {
        for (const m of p.msgs) {
          if (m.handNo !== h) continue;
          const shownToAll = (m.street === "complete" && wasShown(m.raw, q.id, q.seat)) || shownInResults(m.raw, q.seat) || (m.street === "showdown" && inShowdown(m.raw, q.id));
          for (const c of cards) {
            if (m.raw.includes(`"${c}"`) && !shownToAll && !onBoard(m.raw, c)) {
              fail(`VAZAMENTO: ${p.name} viu ${c} de ${q.name} na mão ${h} (rua ${m.street})`);
            }
          }
          checked++;
        }
      }
    }
  }
  ok(`Sem vazamento de cartas (${checked} combinações mensagem×jogador×mão verificadas em ${handsSeen.size} mãos)`);

  // 7. Histórico sem cartas não mostradas
  const hist = await http(`/api/hands?table=${tableId}`, { cookie: bots[0].cookie });
  const one = await http(`/api/hands/${hist.data.hands[0].id}`, { cookie: bots[0].cookie });
  const foreign = one.data.cards.filter((c: any) => !c.mine && c.cards.length && !one.data.summary.showdown);
  if (foreign.length) fail("histórico mostra cartas de outros sem showdown");
  else ok(`Histórico: ${hist.data.hands.length} mãos, sem cartas ocultas de outros`);

  // 8. Auditoria e conservação
  await new Promise((r) => setTimeout(r, 1500));
  const audit = (await http("/api/master/audit")).data;
  const all = (await http("/api/master/players")).data.players.filter((p: any) => bots.some((b) => b.id === p.id));
  const total = all.reduce((a: number, p: any) => a + p.wallet + p.at_tables, 0);
  if (total === N * 20000) ok(`Fichas conservadas: ${total} = ${N} × 20000`);
  else fail(`Fichas não fecham: ${total} != ${N * 20000}`);
  if (audit.ok && audit.internal === 0) ok("Auditoria do extrato: OK (movimentos internos somam 0)");
  else fail("Auditoria falhou: " + JSON.stringify(audit));

  // 9. Extrato somente inserção
  console.log(failures ? `\n${failures} falha(s)` : "\nTudo verde ✅");
  for (const b of bots) b.ws?.close();
  process.exit(failures ? 1 : 0);
}

/** Revelação do showdown: só quem continuou na mão (não desistiu) aparece com as cartas. */
function inShowdown(raw: string, playerId: string): boolean {
  try {
    const m = JSON.parse(raw);
    if (m.t !== "state" || m.view.street !== "showdown") return false;
    const seat = m.view.seats.find((s: any) => s?.playerId === playerId);
    if (m.view.seats.some((s: any) => s?.folded && s.cards && s.playerId !== m.view.you.playerId)) return false;
    return !!seat && seat.inHand && !seat.folded;
  } catch {
    return false;
  }
}

/** Evento de resultado: as cartas só podem vir de quem mostrou no showdown. */
function shownInResults(raw: string, seat: number): boolean {
  try {
    const m = JSON.parse(raw);
    if (m.t !== "event" || m.e.k !== "results") return false;
    if (m.e.results.some((r: any) => r.cards && !r.handName)) return false;
    return !!m.e.results.find((r: any) => r.seat === seat && r.cards && r.handName);
  } catch {
    return false;
  }
}

function wasShown(raw: string, playerId: string, fallbackSeat?: number): boolean {
  try {
    const m = JSON.parse(raw);
    if (m.t !== "state") return false;
    const seat = m.view.seats.find((s: any) => s?.playerId === playerId)?.seat ?? fallbackSeat;
    return seat !== undefined && !!m.view.lastResults?.find((r: any) => r.seat === seat && r.handName);
  } catch {
    return false;
  }
}

function onBoard(raw: string, c: string): boolean {
  try {
    const m = JSON.parse(raw);
    return (m.view?.board ?? m.e?.board ?? []).includes(c) || (m.e?.results ?? m.view?.lastResults ?? []).some((r: any) => r.bestCards?.includes(c));
  } catch {
    return false;
  }
}

main().catch((e) => {
  console.error("💥", e);
  process.exit(1);
});
