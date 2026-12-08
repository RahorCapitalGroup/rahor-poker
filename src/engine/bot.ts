import { fullDeck, rankOf, suitOf, type Card } from "./cards";
import { evaluateBest } from "./evaluator";
import { legalActions, totalPot, type HandState, type PlayerAction } from "./game";

/**
 * Bot das mesas. Só enxerga o que um jogador enxergaria: as próprias cartas, a mesa, as apostas
 * e o histórico de como cada adversário costuma jogar (perfil). Nunca vê cartas fechadas.
 *
 * Estratégia:
 * - pré-flop: força da mão (fórmula de Chen) ajustada pela posição e pelo número de aumentos;
 * - pós-flop: chance de vitória simulada contra o *range* provável de cada adversário
 *   (quem aumentou ou apostou forte recebe mãos melhores na simulação);
 * - apostas variadas (1/3, 1/2, 3/4, pote, overbet), blefes, semi-blefes com projetos,
 *   check-raise, slowplay e uma dose de aleatoriedade para não ser previsível;
 * - exploração: contra quem larga demais blefa mais; contra quem paga tudo aposta valor mais fino
 *   e quase não blefa; contra quem é agressivo demais paga mais leve e arma armadilhas.
 */

/* ---------------------------------------------------------------- perfis */

/** Estatísticas acumuladas de um jogador (contagens com decaimento, para acompanhar mudanças de estilo). */
export interface OpponentProfile {
  hands: number;
  /** Mãos em que pôs fichas voluntariamente no pré-flop. */
  vpip: number;
  /** Mãos em que aumentou no pré-flop. */
  pfr: number;
  /** Apostas e aumentos depois do flop. */
  aggr: number;
  /** Pagamentos depois do flop. */
  calls: number;
  /** Vezes que enfrentou aposta depois do flop. */
  faced: number;
  /** Vezes que largou diante de aposta depois do flop. */
  foldFaced: number;
}

export type Profiles = Record<string, OpponentProfile>;

/** Quanto o histórico antigo pesa a cada mão nova: estilo recente conta mais. */
const DECAY = 0.96;

const emptyProfile = (): OpponentProfile => ({ hands: 0, vpip: 0, pfr: 0, aggr: 0, calls: 0, faced: 0, foldFaced: 0 });

/** Atualiza os perfis com uma mão terminada (só lê o log de ações, que é público). */
export function updateProfiles(profiles: Profiles, h: HandState, track: (id: string) => boolean = () => true): Profiles {
  const bySeat = new Map(h.players.map((p) => [p.seat, p]));
  const seen = new Map<number, { vpip: boolean; pfr: boolean; aggr: number; calls: number; faced: number; foldFaced: number }>();
  for (const p of h.players) seen.set(p.seat, { vpip: false, pfr: false, aggr: 0, calls: 0, faced: 0, foldFaced: 0 });
  let street = "";
  let maxTo = 0;
  const bets = new Map<number, number>();
  for (const a of h.log) {
    if (a.street !== street) { street = a.street; maxTo = 0; bets.clear(); }
    const st = seen.get(a.seat);
    if (!st) continue;
    const facing = maxTo > (bets.get(a.seat) ?? 0);
    if (a.type !== "sb" && a.type !== "bb" && !a.auto) {
      if (street === "preflop") {
        if (a.type === "call" || a.type === "raise" || a.type === "bet" || a.type === "allin") st.vpip = true;
        if (a.type === "raise" || a.type === "bet" || (a.type === "allin" && a.to > maxTo)) st.pfr = true;
      } else {
        if (facing) { st.faced++; if (a.type === "fold") st.foldFaced++; }
        if (a.type === "bet" || a.type === "raise" || (a.type === "allin" && a.to > maxTo)) st.aggr++;
        if (a.type === "call" || (a.type === "allin" && a.to <= maxTo)) st.calls++;
      }
    }
    bets.set(a.seat, a.to);
    maxTo = Math.max(maxTo, a.to);
  }
  for (const [seat, st] of seen) {
    const id = bySeat.get(seat)!.id;
    if (!track(id)) continue;
    const p = profiles[id] ?? emptyProfile();
    for (const k of Object.keys(p) as (keyof OpponentProfile)[]) p[k] *= DECAY;
    p.hands += 1;
    if (st.vpip) p.vpip += 1;
    if (st.pfr) p.pfr += 1;
    p.aggr += st.aggr;
    p.calls += st.calls;
    p.faced += st.faced;
    p.foldFaced += st.foldFaced;
    for (const k of Object.keys(p) as (keyof OpponentProfile)[]) p[k] = Math.round(p[k] * 1000) / 1000;
    profiles[id] = p;
  }
  return profiles;
}

/** Leitura do perfil com valores médios como ponto de partida (poucas mãos = jogador "padrão"). */
export function readProfile(p: OpponentProfile | undefined) {
  const q = p ?? emptyProfile();
  const prior = 6;
  const vpip = (q.vpip + 0.28 * prior) / (q.hands + prior);
  const pfr = (q.pfr + 0.14 * prior) / (q.hands + prior);
  const foldToBet = (q.foldFaced + 0.45 * prior) / (q.faced + prior);
  // fator de agressão: apostas+aumentos por pagamento
  const af = (q.aggr + 1.5 * prior) / (q.calls + prior);
  return { vpip, pfr, foldToBet, af, hands: q.hands };
}

/* ------------------------------------------------------------ força pré-flop */

/** Fórmula de Chen normalizada para 0..1 (AA = 1, 72o ≈ 0). */
export function preflopStrength(hole: Card[]): number {
  const [a, b] = hole;
  const ra = rankOf(a), rb = rankOf(b);
  const hi = Math.max(ra, rb), lo = Math.min(ra, rb);
  const pts = (r: number) => (r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2);
  let s = pts(hi);
  if (ra === rb) s = Math.max(5, s * 2);
  if (suitOf(a) === suitOf(b)) s += 2;
  const gap = hi - lo - 1;
  if (ra !== rb) {
    s -= gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
    if (gap <= 1 && hi < 12) s += 1;
  }
  return Math.max(0, Math.min(1, (Math.ceil(s) + 1) / 21));
}

/* ------------------------------------------------------------ simulação */

/** Força mínima pré-flop que cada adversário provavelmente tem (0 = qualquer mão). */
export type RangeFloor = number;

/**
 * Chance de vitória por simulação. Cada adversário recebe cartas sorteadas que respeitam o seu
 * range (piso de força pré-flop); quando o sorteio não encontra mão no range, aceita a última.
 */
export function equity(
  hole: Card[], board: Card[], opponents: number | RangeFloor[], iterations = 160, rand: () => number = Math.random,
): number {
  const floors: RangeFloor[] = typeof opponents === "number" ? Array(opponents).fill(0) : opponents;
  if (floors.length < 1) return 1;
  const known = new Set([...hole, ...board]);
  const rest = fullDeck().filter((c) => !known.has(c));
  let score = 0;
  for (let it = 0; it < iterations; it++) {
    const deck = rest.slice();
    const draw = () => deck.splice(Math.floor(rand() * deck.length), 1)[0];
    const opp: Card[][] = [];
    for (const floor of floors) {
      let pair: Card[] = [];
      for (let tries = 0; tries < 12; tries++) {
        const i = Math.floor(rand() * deck.length);
        let j = Math.floor(rand() * (deck.length - 1));
        if (j >= i) j++;
        pair = [deck[i], deck[j]];
        if (floor <= 0 || preflopStrength(pair) >= floor) break;
      }
      for (const c of pair) deck.splice(deck.indexOf(c), 1);
      opp.push(pair);
    }
    const full = board.slice();
    while (full.length < 5) full.push(draw());
    const mine = evaluateBest([...hole, ...full]).score;
    let best = 0;
    let ties = 0;
    for (const o of opp) {
      const s = evaluateBest([...o, ...full]).score;
      if (s > best) { best = s; ties = 0; }
      if (s === best) ties++;
    }
    if (mine > best) score += 1;
    else if (mine === best) score += 1 / (ties + 1);
  }
  return score / iterations;
}

/** Projetos: flush draw (4 do mesmo naipe) e sequência aberta / gutshot. */
export function draws(hole: Card[], board: Card[]) {
  if (board.length >= 5) return { flush: false, straight: 0 };
  const all = [...hole, ...board];
  const suits = new Map<string, number>();
  for (const c of all) suits.set(suitOf(c), (suits.get(suitOf(c)) ?? 0) + 1);
  const flush = [...suits.entries()].some(([s, n]) => n === 4 && hole.some((c) => suitOf(c) === s));
  const ranks = new Set(all.map(rankOf));
  if (ranks.has(14)) ranks.add(1);
  let straight = 0;
  for (let lo = 1; lo <= 10; lo++) {
    const inWin = [0, 1, 2, 3, 4].filter((k) => ranks.has(lo + k)).length;
    if (inWin === 4) {
      const missing = [0, 1, 2, 3, 4].find((k) => !ranks.has(lo + k))!;
      straight = Math.max(straight, missing === 0 || missing === 4 ? 2 : 1); // 2 = aberta, 1 = gutshot
    }
  }
  return { flush, straight };
}

/* ------------------------------------------------------------ decisão */

export interface BotContext {
  /** Perfis dos jogadores por id. */
  profiles?: Profiles;
  /** Iterações da simulação (padrão 260). */
  iterations?: number;
}

export function botDecide(h: HandState, seat: number, rand: () => number = Math.random, ctx: BotContext = {}): PlayerAction {
  const legal = legalActions(h);
  const me = h.players.find((p) => p.seat === seat);
  if (!legal || !me || legal.seat !== seat) return { type: "fold" };

  const pot = totalPot(h);
  const call = legal.callAmount;
  const bb = h.bigBlind;
  const canIncrease = legal.canBet || legal.canRaise;
  const r = rand();
  const live = h.players.filter((p) => p.seat !== seat && !p.folded);
  const stats = live.map((p) => ({ p, s: readProfile(ctx.profiles?.[p.id]) }));
  const avg = (f: (s: ReturnType<typeof readProfile>) => number) => stats.reduce((a, x) => a + f(x.s), 0) / Math.max(1, stats.length);
  const foldy = avg((s) => s.foldToBet); // ~0.45 padrão
  const loose = avg((s) => s.vpip); // ~0.28 padrão
  const aggro = avg((s) => s.af); // ~1.5 padrão

  // posição: índice na ordem da mão (último = botão). Pós-flop, agir por último é vantagem.
  const order = h.players.filter((p) => !p.folded || p.seat === seat);
  const idx = order.findIndex((p) => p.seat === seat);
  const posFrac = order.length > 1 ? idx / (order.length - 1) : 1;
  const lastToAct = h.players.slice(h.players.findIndex((p) => p.seat === seat) + 1).every((p) => p.folded || p.allIn);

  const streetLog = h.log.filter((a) => a.street === h.street && a.type !== "sb" && a.type !== "bb");
  const raisesThisStreet = streetLog.filter((a) => a.type === "raise" || a.type === "bet" || a.type === "allin").length;

  const effStack = Math.min(me.stack + me.bet, Math.max(0, ...live.map((p) => p.stack + p.bet)));
  const spr = effStack / Math.max(1, pot);

  const sized = (fraction: number): PlayerAction => {
    const base = legal.canBet ? pot * fraction : legal.currentBet + (pot + call) * fraction;
    const target = Math.round(base / Math.max(1, h.smallBlind)) * Math.max(1, h.smallBlind);
    const to = Math.max(legal.minTo, Math.min(legal.maxTo, Math.max(target, legal.currentBet + bb)));
    if (to >= legal.maxTo * 0.92) return { type: "allin" };
    return { type: legal.canBet ? "bet" : "raise", amount: to };
  };
  const pick = <T>(opts: [T, number][]): T => {
    const tot = opts.reduce((a, [, w]) => a + w, 0);
    let x = rand() * tot;
    for (const [v, w] of opts) { if ((x -= w) <= 0) return v; }
    return opts[opts.length - 1][0];
  };
  const fold = (): PlayerAction => (legal.canCheck ? { type: "check" } : { type: "fold" });

  /* ------------------------------ pré-flop */
  if (h.street === "preflop") {
    const ps = preflopStrength(me.hole);
    const raisers = streetLog.filter((a) => a.seat !== seat && (a.type === "raise" || a.type === "bet" || (a.type === "allin" && a.to > bb)));
    const nRaises = raisers.length;
    // quanto mais tarde a posição, mais mãos abre; vilões que largam muito → abre ainda mais (roubo)
    const late = posFrac;
    const stealBonus = (foldy - 0.45) * 0.25 + (0.28 - loose) * 0.2;
    const openFloor = 0.5 - late * 0.17 - stealBonus - (live.length <= 2 ? 0.06 : 0);
    const mix = (r - 0.5) * 0.06; // ruído: impede leitura exata do bot

    if (nRaises === 0) {
      if (ps + mix >= openFloor) {
        if (!canIncrease) return legal.canCheck ? { type: "check" } : { type: "call" };
        const mult = pick<number>([[2.2, 3], [2.5, 4], [3, 3]]);
        // limps à frente: soma um BB por limper
        const limpers = streetLog.filter((a) => a.type === "call").length;
        const to = Math.max(legal.minTo, Math.min(legal.maxTo, Math.round(bb * (mult + limpers))));
        return to >= legal.maxTo * 0.92 ? { type: "allin" } : { type: "raise", amount: to };
      }
      // limp/check barato com mãos especulativas
      if (legal.canCheck) return { type: "check" };
      if (call <= bb / 2 && ps > 0.25) return { type: "call" };
      if (call <= bb && ps > 0.33 && r < 0.4) return { type: "call" };
      return { type: "fold" };
    }

    // enfrentando aumento: range do agressor depende do perfil (quem aumenta muito tem range largo)
    const aggressor = raisers[raisers.length - 1];
    const aggrProfile = readProfile(ctx.profiles?.[h.players.find((p) => p.seat === aggressor.seat)?.id ?? ""]);
    const raiserFloor = Math.max(0.2, 0.62 - aggrProfile.pfr * 0.9) + (nRaises - 1) * 0.12;
    const priceBB = call / bb;
    const threeBetFloor = raiserFloor + 0.2;
    const potOdds = call / (pot + call);

    if (canIncrease && (ps >= threeBetFloor + mix || (ps >= 0.86) || (nRaises === 1 && r < 0.06 + (foldy - 0.45) * 0.2 && ps > 0.3 && late > 0.5))) {
      // 3-bet de valor ou blefe ocasional com mãos de bloqueio
      const to = Math.round(legal.currentBet * pick<number>([[3, 4], [3.5, 3], [4, 1]]));
      if (ps >= 0.9 && spr < 4) return { type: "allin" };
      if (to >= legal.maxTo * 0.6) return ps >= 0.8 ? { type: "allin" } : (ps >= raiserFloor ? { type: "call" } : { type: "fold" });
      return { type: "raise", amount: Math.max(legal.minTo, Math.min(legal.maxTo, to)) };
    }
    const callFloor = raiserFloor - 0.04 - (me.seat === h.bbSeat ? 0.08 : 0) - (priceBB <= 3 ? 0.04 : 0) - late * 0.04;
    if (call >= me.stack) {
      // all-in de alguém: paga só com mão que vence o range dele com folga
      const e = equity(me.hole, h.board, live.map(() => raiserFloor), ctx.iterations ?? 220, rand);
      return e > potOdds + 0.05 ? { type: "call" } : { type: "fold" };
    }
    if (ps >= callFloor + mix || (potOdds < 0.2 && ps > 0.3)) return { type: "call" };
    return { type: "fold" };
  }

  /* ------------------------------ pós-flop */
  // range de cada adversário: quem pôs fichas voluntariamente tem mão melhor que lixo;
  // quem agrediu nesta rua (ou foi agressor pré-flop) tem range ainda mais forte.
  const floors = stats.map(({ p, s }) => {
    const acts = h.log.filter((a) => a.seat === p.seat && !a.auto);
    const pfRaised = acts.some((a) => a.street === "preflop" && (a.type === "raise" || a.type === "bet"));
    const vol = acts.some((a) => a.street === "preflop" && a.type !== "sb" && a.type !== "bb");
    const aggrNow = acts.filter((a) => a.street === h.street && (a.type === "bet" || a.type === "raise" || a.type === "allin")).length;
    let f = vol ? Math.max(0.15, 0.5 - s.vpip * 0.6) : 0.1;
    if (pfRaised) f = Math.max(f, 0.6 - s.pfr * 0.8);
    // quem agride muito (af alto) pode estar blefando: o range sobe menos
    f += aggrNow * Math.max(0.04, 0.14 - (s.af - 1.5) * 0.04);
    return Math.max(0, Math.min(0.85, f));
  });
  const used = floors.slice().sort((a, b) => b - a).slice(0, 3); // simula no máximo 3 adversários (custo)
  let e = equity(me.hole, h.board, used, ctx.iterations ?? 260, rand);
  if (live.length > 3) e = Math.pow(e, live.length / 3);
  const d = draws(me.hole, h.board);
  const drawy = d.flush || d.straight === 2;
  const potOdds = call > 0 ? call / (pot + call) : 0;
  const river = h.street === "river";
  const multiway = live.length >= 2;

  // probabilidade de blefe ajustada: sobe contra quem larga, despenca contra quem paga tudo
  const bluffFreq = Math.max(0.02, Math.min(0.55, 0.16 + (foldy - 0.45) * 0.9 - (loose - 0.28) * 0.5 - (multiway ? 0.1 : 0) + (lastToAct ? 0.05 : 0)));
  // limiar de valor: contra estações de pagamento aposta mais fino
  const valueLine = 0.62 + (foldy - 0.45) * 0.25 - (loose - 0.28) * 0.3 + (multiway ? 0.06 : 0);
  // contra agressivos, paga mais leve
  const callSlack = Math.max(-0.04, Math.min(0.12, (aggro - 1.5) * 0.05));

  if (legal.canCheck) {
    if (!canIncrease) return { type: "check" };
    // monstro: às vezes faz slowplay/armadilha (mais contra agressivos, que apostam por nós)
    if (e > 0.85 && !river && r < 0.2 + Math.min(0.25, (aggro - 1.5) * 0.12) && !lastToAct) return { type: "check" };
    if (e >= valueLine) {
      const frac = e > 0.85 ? pick<number>([[0.75, 3], [1, 2], [1.4, 1]]) : pick<number>([[0.5, 3], [0.66, 3], [0.33, 2]]);
      // contra quem paga muito, aposta maior
      return sized(frac + Math.max(0, loose - 0.35) * 0.6);
    }
    if (drawy && !river && r < 0.55) return sized(pick<number>([[0.5, 2], [0.66, 2], [0.8, 1]]));
    if (e < 0.4 && r < bluffFreq) return sized(pick<number>([[0.33, 2], [0.6, 2], [0.9, 1]]) + (river ? 0.2 : 0));
    if (e >= 0.45 && e < valueLine && lastToAct && !river && r < 0.3) return sized(0.33); // aposta de proteção/thin
    return { type: "check" };
  }

  // diante de aposta
  const facingAllIn = call >= me.stack;
  const bigBet = call > pot * 0.8;
  if (canIncrease && !facingAllIn) {
    // check-raise / raise de valor
    if (e > Math.max(0.78, valueLine + 0.12) && (raisesThisStreet <= 2 || e > 0.9)) {
      if (spr < 2.5) return { type: "allin" };
      return sized(pick<number>([[0.8, 3], [1, 2], [1.3, 1]]));
    }
    // semi-blefe com projeto forte
    if (drawy && !river && raisesThisStreet <= 1 && r < 0.18 + (foldy - 0.45) * 0.5) return sized(0.85);
    // blefe-raise raro contra quem larga muito
    if (raisesThisStreet <= 1 && e < 0.35 && r < bluffFreq * 0.35 && foldy > 0.5 && !multiway) return sized(0.9);
  }
  // pagar: chance de vitória contra o preço, com bônus para projetos (odds implícitas) e slack contra agressivos
  const implied = drawy && !river ? 0.08 : d.straight === 1 && !river ? 0.03 : 0;
  const need = potOdds + 0.02 - callSlack - implied + (bigBet ? 0.03 : 0);
  if (e >= need) return { type: "call" };
  if (call <= bb && e > 0.22) return { type: "call" };
  // hero-call ocasional contra blefadores habituais
  if (aggro > 2.2 && e > potOdds - 0.08 && r < 0.3) return { type: "call" };
  return fold();
}
