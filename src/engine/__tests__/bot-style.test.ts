import { describe, expect, it } from "vitest";
import { botDecide, preflopStrength, readProfile, updateProfiles, type Profiles } from "../bot";
import { applyAction, legalActions, startHand, type HandState, type PlayerAction } from "../game";
import { shuffledDeck } from "../rng";

type Style = (h: HandState) => PlayerAction;
const station: Style = (h) => { const l = legalActions(h)!; return l.canCheck ? { type: "check" } : { type: "call" }; };
const nit: Style = (h) => {
  const l = legalActions(h)!;
  const me = h.players.find((p) => p.seat === l.seat)!;
  if (l.canCheck) return { type: "check" };
  return preflopStrength(me.hole) > 0.6 ? { type: "call" } : { type: "fold" };
};
const maniac: Style = (h) => {
  const l = legalActions(h)!;
  if (l.canRaise || l.canBet) return { type: l.canBet ? "bet" : "raise", amount: Math.min(l.maxTo, Math.max(l.minTo, l.currentBet * 2 + h.bigBlind * 2)) };
  return l.canCheck ? { type: "check" } : { type: "call" };
};

/** Heads-up: bot (lugar 0) contra um estilo fixo (lugar 1); stacks recarregados a cada mão. Retorna saldo do bot. */
function match(style: Style, hands: number): number {
  const profiles: Profiles = {};
  let net = 0;
  for (let n = 1; n <= hands; n++) {
    const seats = [{ seat: 0, id: "bot:a", stack: 1000 }, { seat: 1, id: "human", stack: 1000 }];
    const h = startHand({ handNo: n, maxSeats: 2, button: n % 2, smallBlind: 5, bigBlind: 10, seats, deck: shuffledDeck() });
    let guard = 0;
    while (h.street !== "complete" && h.toAct !== null && guard++ < 300) {
      const a = h.toAct === 0 ? botDecide(h, 0, Math.random, { profiles, iterations: 120 }) : style(h);
      applyAction(h, h.toAct, a);
    }
    updateProfiles(profiles, h, (id) => id === "human");
    net += h.players.find((p) => p.seat === 0)!.stack - 1000;
  }
  return net;
}

describe("bot adaptativo", () => {
  it("perfil reconhece estilos", () => {
    const profiles: Profiles = {};
    for (let n = 1; n <= 30; n++) {
      const seats = [{ seat: 0, id: "bot:a", stack: 1000 }, { seat: 1, id: "human", stack: 1000 }];
      const h = startHand({ handNo: n, maxSeats: 2, button: n % 2, smallBlind: 5, bigBlind: 10, seats, deck: shuffledDeck() });
      while (h.street !== "complete" && h.toAct !== null) applyAction(h, h.toAct, h.toAct === 0 ? botDecide(h, 0, Math.random, { profiles, iterations: 60 }) : station(h));
      updateProfiles(profiles, h, (id) => id === "human");
    }
    const p = readProfile(profiles.human);
    expect(p.vpip).toBeGreaterThan(0.4);
    expect(p.pfr).toBeLessThan(0.1);
    expect(p.foldToBet).toBeLessThan(0.2);
    expect(profiles["bot:a"]).toBeUndefined();
  });

  it.each([["pagador", station], ["medroso", nit], ["maníaco", maniac]] as const)("vence o estilo fixo %s", (_n, style) => {
    expect(match(style, 150)).toBeGreaterThan(0);
  }, 120_000);
});
