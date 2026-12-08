import { fullDeck, type Card } from "./cards";
import { evaluateBest } from "./evaluator";
import { legalActions, totalPot, type HandState, type PlayerAction } from "./game";

/**
 * Bot das mesas de treino. Só enxerga o que um jogador enxergaria: as próprias cartas, a mesa e as apostas.
 * Estima a chance de vitória por simulação (cartas desconhecidas sorteadas) e decide com um pouco de aleatoriedade.
 */
export function equity(hole: Card[], board: Card[], opponents: number, iterations = 160, rand: () => number = Math.random): number {
  if (opponents < 1) return 1;
  const known = new Set([...hole, ...board]);
  const rest = fullDeck().filter((c) => !known.has(c));
  let score = 0;
  for (let it = 0; it < iterations; it++) {
    const deck = rest.slice();
    const draw = () => deck.splice(Math.floor(rand() * deck.length), 1)[0];
    const full = board.slice();
    while (full.length < 5) full.push(draw());
    const mine = evaluateBest([...hole, ...full]).score;
    let best = 0;
    let ties = 0;
    for (let o = 0; o < opponents; o++) {
      const s = evaluateBest([draw(), draw(), ...full]).score;
      if (s > best) { best = s; ties = 0; }
      if (s === best) ties++;
    }
    if (mine > best) score += 1;
    else if (mine === best) score += 1 / (ties + 1);
  }
  return score / iterations;
}

export function botDecide(h: HandState, seat: number, rand: () => number = Math.random): PlayerAction {
  const legal = legalActions(h);
  const me = h.players.find((p) => p.seat === seat);
  if (!legal || !me || legal.seat !== seat) return { type: "fold" };
  const opponents = h.players.filter((p) => p.seat !== seat && !p.folded).length;
  const e = equity(me.hole, h.board, Math.min(opponents, 3), 100, rand);
  const pot = totalPot(h);
  const call = legal.callAmount;
  const odds = call > 0 ? call / (pot + call) : 0;
  const r = rand();

  const raiseTo = (fraction: number): PlayerAction => {
    const target = legal.currentBet + Math.max(h.bigBlind, Math.round((pot + call) * fraction));
    const to = Math.max(legal.minTo, Math.min(legal.maxTo, target));
    if (to >= legal.maxTo) return { type: "allin" };
    return { type: legal.canBet ? "bet" : "raise", amount: to };
  };
  const canIncrease = legal.canBet || legal.canRaise;

  if (legal.canCheck) {
    if (canIncrease && (e > 0.7 || (e > 0.5 && r < 0.35) || r < 0.07)) return raiseTo(e > 0.8 ? 0.8 : 0.55);
    return { type: "check" };
  }
  // Diante de aposta
  if (canIncrease && (e > 0.78 || (e > 0.62 && r < 0.25))) return raiseTo(e > 0.85 ? 1 : 0.7);
  if (e >= odds + 0.04 || (call <= h.bigBlind && e > 0.25) || r < 0.04) return { type: "call" };
  return { type: "fold" };
}
