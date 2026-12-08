import type { Card } from "./cards";
import { evaluateBest, type HandValue } from "./evaluator";
import { buildPots, splitPot, uncalledExcess, type Pot } from "./pots";

export type Street = "preflop" | "flop" | "turn" | "river" | "showdown" | "complete";
export type ActionType = "fold" | "check" | "call" | "bet" | "raise" | "allin";

export interface PlayerAction {
  type: ActionType;
  /** Para bet/raise: valor TOTAL apostado na rodada ("aumentar para"). */
  amount?: number;
}

export interface HandPlayer {
  seat: number;
  id: string;
  /** Fichas atrás (fora do pote). */
  stack: number;
  /** Stack no início da mão. */
  startStack: number;
  hole: Card[];
  /** Colocado nesta rodada de apostas. */
  bet: number;
  /** Colocado na mão inteira. */
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Valor da aposta corrente quando agiu por último nesta rodada (null = ainda não agiu). */
  actedAt: number | null;
}

export interface ActionLogEntry {
  seat: number;
  street: Street;
  type: ActionType | "sb" | "bb";
  /** Total da aposta do jogador na rodada após a ação. */
  to: number;
  /** Fichas efetivamente colocadas por esta ação. */
  added: number;
  auto?: boolean;
}

export interface ShowdownResult {
  seat: number;
  hand?: HandValue;
  won: number;
}

export interface HandState {
  handNo: number;
  maxSeats: number;
  button: number;
  sbSeat: number;
  bbSeat: number;
  smallBlind: number;
  bigBlind: number;
  /** Ordem dos lugares na mão, sentido horário a partir de quem senta depois do botão. */
  players: HandPlayer[];
  deck: Card[];
  board: Card[];
  street: Street;
  currentBet: number;
  /** Tamanho do último aumento completo (mínimo para o próximo aumento). */
  minRaise: number;
  /** Lugar da vez, ou null quando ninguém precisa agir. */
  toAct: number | null;
  log: ActionLogEntry[];
  /** Preenchido ao terminar. */
  results: ShowdownResult[] | null;
  /** Lugares cujas cartas são reveladas no showdown. */
  shown: number[];
  /** Fichas devolvidas (aposta não paga). */
  returned: { seat: number; amount: number } | null;
}

export interface StartHandInput {
  handNo: number;
  maxSeats: number;
  button: number;
  smallBlind: number;
  bigBlind: number;
  /** Jogadores aptos (stack > 0), em qualquer ordem. */
  seats: { seat: number; id: string; stack: number }[];
  /** Baralho já embaralhado (a ordem é a ordem de saída). */
  deck: Card[];
}

export class IllegalActionError extends Error {}

export interface LegalActions {
  seat: number;
  canFold: boolean;
  canCheck: boolean;
  /** Fichas a mais para pagar (0 se pode passar). */
  callAmount: number;
  /** Pode apostar (ninguém apostou na rodada) ou aumentar. */
  canBet: boolean;
  canRaise: boolean;
  /** Menor "aumentar para" válido (exceto all-in menor). */
  minTo: number;
  /** Maior "aumentar para" (all-in). */
  maxTo: number;
  currentBet: number;
}

/** Próximo lugar ocupado depois de `from`, sentido horário. */
export function nextSeat(from: number, occupied: number[], maxSeats: number): number {
  const set = new Set(occupied);
  for (let i = 1; i <= maxSeats; i++) {
    const s = (from + i) % maxSeats;
    if (set.has(s)) return s;
  }
  throw new Error("Nenhum lugar ocupado");
}

/** Move o botão para o próximo jogador apto. */
export function nextButton(prevButton: number | null, occupied: number[], maxSeats: number): number {
  if (occupied.length === 0) throw new Error("Mesa vazia");
  if (prevButton === null) return occupied.slice().sort((a, b) => a - b)[0];
  return nextSeat(prevButton, occupied, maxSeats);
}

export function startHand(input: StartHandInput): HandState {
  const { maxSeats, button, smallBlind, bigBlind } = input;
  const active = input.seats.filter((s) => s.stack > 0);
  if (active.length < 2) throw new Error("São necessários 2 jogadores");
  if (!(smallBlind > 0 && bigBlind >= smallBlind)) throw new Error("Blinds inválidos");
  const occupied = active.map((s) => s.seat);
  if (!occupied.includes(button)) throw new Error("Botão precisa estar num jogador ativo");
  if (new Set(input.deck).size !== 52) throw new Error("Baralho inválido");

  const headsUp = active.length === 2;
  // Mano a mano: o botão é o small blind e age primeiro no pré-flop.
  const sbSeat = headsUp ? button : nextSeat(button, occupied, maxSeats);
  const bbSeat = nextSeat(sbSeat, occupied, maxSeats);

  // Ordem a partir de quem está depois do botão.
  const order: number[] = [];
  let s = button;
  for (let i = 0; i < active.length; i++) {
    s = nextSeat(s, occupied, maxSeats);
    order.push(s);
  }
  const deck = input.deck.slice();
  const players: HandPlayer[] = order.map((seat) => {
    const src = active.find((a) => a.seat === seat)!;
    return {
      seat, id: src.id, stack: src.stack, startStack: src.stack, hole: [], bet: 0, committed: 0,
      folded: false, allIn: false, actedAt: null,
    };
  });
  // Distribui uma carta por vez, duas voltas, começando pelo SB.
  const dealOrder = rotateTo(players, sbSeat);
  for (let round = 0; round < 2; round++) for (const p of dealOrder) p.hole.push(deck.shift()!);

  const st: HandState = {
    handNo: input.handNo, maxSeats, button, sbSeat, bbSeat, smallBlind, bigBlind, players, deck,
    board: [], street: "preflop", currentBet: 0, minRaise: bigBlind, toAct: null, log: [],
    results: null, shown: [], returned: null,
  };
  postBlind(st, sbSeat, smallBlind, "sb");
  postBlind(st, bbSeat, bigBlind, "bb");
  st.currentBet = Math.max(...players.map((p) => p.bet), bigBlind);
  st.minRaise = bigBlind;
  // Primeiro a agir no pré-flop: depois do BB (no mano a mano, o botão/SB).
  st.toAct = findNextToAct(st, bbSeat);
  if (st.toAct === null) advance(st);
  return st;
}

function rotateTo(players: HandPlayer[], seat: number): HandPlayer[] {
  const i = players.findIndex((p) => p.seat === seat);
  return [...players.slice(i), ...players.slice(0, i)];
}

function player(st: HandState, seat: number): HandPlayer {
  const p = st.players.find((x) => x.seat === seat);
  if (!p) throw new IllegalActionError("Lugar não está na mão");
  return p;
}

function postBlind(st: HandState, seat: number, amount: number, type: "sb" | "bb") {
  const p = player(st, seat);
  const added = Math.min(amount, p.stack);
  p.stack -= added;
  p.bet += added;
  p.committed += added;
  if (p.stack === 0) p.allIn = true;
  st.log.push({ seat, street: "preflop", type, to: p.bet, added });
}

function canAct(p: HandPlayer) {
  return !p.folded && !p.allIn;
}

function needsToAct(st: HandState, p: HandPlayer): boolean {
  if (!canAct(p)) return false;
  if (p.actedAt === null) return true;
  return p.bet < st.currentBet;
}

/** Próximo jogador que precisa agir depois de `fromSeat` (exclusive). */
function findNextToAct(st: HandState, fromSeat: number): number | null {
  const live = st.players.filter((p) => !p.folded);
  if (live.length <= 1) return null;
  const actors = live.filter(canAct);
  // Se só um pode agir e ele já cobriu a maior aposta, não há ação.
  if (actors.length === 0) return null;
  if (actors.length === 1) {
    const only = actors[0];
    const maxOther = Math.max(0, ...live.filter((p) => p !== only).map((p) => p.bet));
    if (only.bet >= maxOther) return null;
  }
  const seats = st.players.map((p) => p.seat);
  let s = fromSeat;
  for (let i = 0; i < st.players.length; i++) {
    s = nextSeat(s, seats, st.maxSeats);
    const p = player(st, s);
    if (needsToAct(st, p)) return s;
  }
  return null;
}

export function legalActions(st: HandState): LegalActions | null {
  if (st.toAct === null) return null;
  const p = player(st, st.toAct);
  const callAmount = Math.min(st.currentBet - p.bet, p.stack);
  const maxTo = p.bet + p.stack;
  // Pode aumentar se ainda não agiu ou se houve aumento completo desde então.
  const reopened = p.actedAt === null || st.currentBet - p.actedAt >= st.minRaise;
  const othersCanRespond = st.players.some((o) => o !== p && canAct(o));
  const canIncrease = reopened && maxTo > st.currentBet && othersCanRespond;
  const minTo = Math.min(st.currentBet === 0 ? st.bigBlind : st.currentBet + st.minRaise, maxTo);
  return {
    seat: p.seat,
    canFold: true,
    canCheck: callAmount === 0,
    callAmount,
    canBet: canIncrease && st.currentBet === 0,
    canRaise: canIncrease && st.currentBet > 0,
    minTo,
    maxTo,
    currentBet: st.currentBet,
  };
}

/** Aplica uma ação. Muta e devolve o estado. Lança IllegalActionError se inválida. */
export function applyAction(st: HandState, seat: number, action: PlayerAction, auto = false): HandState {
  if (st.street === "complete" || st.street === "showdown") throw new IllegalActionError("Mão encerrada");
  if (st.toAct !== seat) throw new IllegalActionError("Não é a sua vez");
  const legal = legalActions(st)!;
  const p = player(st, seat);
  const street = st.street;

  const putTo = (to: number) => {
    const added = to - p.bet;
    p.stack -= added;
    p.bet = to;
    p.committed += added;
    if (p.stack === 0) p.allIn = true;
    return added;
  };

  let type: ActionType = action.type;
  if (type === "allin") {
    const to = legal.maxTo;
    if (to <= st.currentBet) type = "call";
    else {
      if (!legal.canBet && !legal.canRaise) {
        // Não pode aumentar: all-in só como call
        throw new IllegalActionError("Aumento não permitido agora");
      }
      return raiseTo(st, p, to, legal, "allin", auto);
    }
  }

  switch (type) {
    case "fold":
      p.folded = true;
      p.actedAt = st.currentBet;
      st.log.push({ seat, street, type: "fold", to: p.bet, added: 0, auto });
      break;
    case "check":
      if (!legal.canCheck) throw new IllegalActionError("Não pode passar: há aposta");
      p.actedAt = st.currentBet;
      st.log.push({ seat, street, type: "check", to: p.bet, added: 0, auto });
      break;
    case "call": {
      if (legal.callAmount === 0) throw new IllegalActionError("Nada a pagar: use passar");
      const added = putTo(p.bet + legal.callAmount);
      p.actedAt = st.currentBet;
      st.log.push({ seat, street, type: "call", to: p.bet, added, auto });
      break;
    }
    case "bet":
    case "raise": {
      if (type === "bet" && !legal.canBet) throw new IllegalActionError("Não pode apostar agora");
      if (type === "raise" && !legal.canRaise) throw new IllegalActionError("Não pode aumentar agora");
      const to = action.amount;
      if (typeof to !== "number" || !Number.isInteger(to)) throw new IllegalActionError("Valor inválido");
      return raiseTo(st, p, to, legal, type, auto);
    }
    default:
      throw new IllegalActionError("Ação desconhecida");
  }
  return afterAction(st, seat);
}

function raiseTo(st: HandState, p: HandPlayer, to: number, legal: LegalActions, type: ActionType, auto: boolean): HandState {
  if (to > legal.maxTo) throw new IllegalActionError("Valor maior que suas fichas");
  if (to < legal.minTo && to !== legal.maxTo) throw new IllegalActionError(`Mínimo: ${legal.minTo}`);
  if (to <= st.currentBet) throw new IllegalActionError("Precisa ser maior que a aposta atual");
  const prevBet = st.currentBet;
  const raiseSize = to - prevBet;
  const full = raiseSize >= st.minRaise;
  const added = to - p.bet;
  p.stack -= added;
  p.bet = to;
  p.committed += added;
  if (p.stack === 0) p.allIn = true;
  if (full) st.minRaise = Math.max(st.minRaise, raiseSize);
  st.currentBet = to;
  p.actedAt = to;
  const logType: ActionType = type === "allin" ? "allin" : prevBet === 0 ? "bet" : "raise";
  st.log.push({ seat: p.seat, street: st.street, type: logType, to, added, auto });
  return afterAction(st, p.seat);
}

function afterAction(st: HandState, seat: number): HandState {
  const live = st.players.filter((p) => !p.folded);
  if (live.length === 1) {
    finishByFold(st, live[0]);
    return st;
  }
  st.toAct = findNextToAct(st, seat);
  if (st.toAct === null) advance(st);
  return st;
}

/** Fecha a rodada e avança ruas até alguém precisar agir ou a mão acabar. */
function advance(st: HandState) {
  for (;;) {
    const live = st.players.filter((p) => !p.folded);
    if (live.length === 1) return finishByFold(st, live[0]);
    if (st.street === "river") return showdown(st);
    // Próxima rua
    for (const p of st.players) {
      p.bet = 0;
      p.actedAt = null;
    }
    st.currentBet = 0;
    st.minRaise = st.bigBlind;
    st.deck.shift(); // queima
    if (st.street === "preflop") {
      st.board.push(st.deck.shift()!, st.deck.shift()!, st.deck.shift()!);
      st.street = "flop";
    } else if (st.street === "flop") {
      st.board.push(st.deck.shift()!);
      st.street = "turn";
    } else {
      st.board.push(st.deck.shift()!);
      st.street = "river";
    }
    const actors = live.filter(canAct);
    if (actors.length >= 2) {
      // Pós-flop: primeiro ativo depois do botão.
      st.toAct = findNextToAct(st, st.button);
      if (st.toAct !== null) return;
    }
    // Ninguém (ou só um) pode agir: abre as próximas cartas.
    st.toAct = null;
  }
}

function returnUncalled(st: HandState) {
  const ex = uncalledExcess(st.players.map((p) => ({ seat: p.seat, committed: p.committed, folded: p.folded })));
  if (ex) {
    const p = player(st, ex.seat);
    p.committed -= ex.amount;
    p.stack += ex.amount;
    if (p.stack > 0) p.allIn = false;
    st.returned = ex;
  }
}

function finishByFold(st: HandState, winner: HandPlayer) {
  returnUncalled(st);
  const total = st.players.reduce((a, p) => a + p.committed, 0);
  winner.stack += total;
  st.results = st.players.map((p) => ({ seat: p.seat, won: p === winner ? total : 0 }));
  st.toAct = null;
  st.street = "complete";
}

function showdown(st: HandState) {
  returnUncalled(st);
  st.street = "showdown";
  st.toAct = null;
  const live = st.players.filter((p) => !p.folded);
  const values = new Map<number, HandValue>();
  for (const p of live) values.set(p.seat, evaluateBest([...p.hole, ...st.board]));
  const pots = currentPots(st);
  const won = new Map<number, number>();
  for (const pot of pots) {
    const best = Math.max(...pot.eligible.map((s) => values.get(s)!.score));
    const winners = pot.eligible.filter((s) => values.get(s)!.score === best);
    for (const [s, amt] of splitPot(pot.amount, winners, st.button, st.maxSeats)) won.set(s, (won.get(s) ?? 0) + amt);
  }
  for (const p of st.players) p.stack += won.get(p.seat) ?? 0;
  st.shown = live.map((p) => p.seat);
  st.results = st.players.map((p) => ({ seat: p.seat, hand: values.get(p.seat), won: won.get(p.seat) ?? 0 }));
  st.street = "complete";
}

/** Potes com base no que já foi colocado (para exibir durante a mão). */
export function currentPots(st: HandState): Pot[] {
  return buildPots(st.players.map((p) => ({ seat: p.seat, committed: p.committed, folded: p.folded })));
}

export function totalPot(st: HandState): number {
  return st.players.reduce((a, p) => a + p.committed, 0);
}

/** Ação automática por tempo esgotado/desconexão: passa se puder, senão desiste. */
export function autoAction(st: HandState): HandState {
  if (st.toAct === null) return st;
  const legal = legalActions(st)!;
  return applyAction(st, st.toAct, { type: legal.canCheck ? "check" : "fold" }, true);
}

/** Variação líquida de fichas por lugar ao final da mão. */
export function netResults(st: HandState): Map<number, number> {
  const out = new Map<number, number>();
  for (const p of st.players) out.set(p.seat, p.stack - p.startStack);
  return out;
}
