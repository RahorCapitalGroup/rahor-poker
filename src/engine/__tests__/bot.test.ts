import { describe, expect, it } from "vitest";
import { botDecide, equity } from "../bot";
import { applyAction, legalActions, startHand } from "../game";
import { shuffledDeck } from "../rng";

describe("bot das mesas de treino", () => {
  it("estima bem a força da mão", () => {
    expect(equity(["As", "Ah"], [], 1, 400)).toBeGreaterThan(0.75);
    expect(equity(["7c", "2d"], [], 1, 400)).toBeLessThan(0.45);
    expect(equity(["As", "Ks"], ["Qs", "Js", "Ts"], 2, 50)).toBe(1);
  });

  it("joga 40 mãos só com ações válidas e conserva as fichas", () => {
    for (let n = 1; n <= 40; n++) {
      const seats = [0, 1, 2, 3].map((s) => ({ seat: s, id: `bot:${s}`, stack: 1000 }));
      const h = startHand({ handNo: n, maxSeats: 6, button: n % 4, smallBlind: 5, bigBlind: 10, seats, deck: shuffledDeck() });
      let guard = 0;
      while (h.street !== "complete" && h.toAct !== null && guard++ < 200) {
        expect(legalActions(h)).not.toBeNull();
        applyAction(h, h.toAct, botDecide(h, h.toAct));
      }
      expect(h.street).toBe("complete");
      expect(h.players.reduce((a, p) => a + p.stack, 0)).toBe(4000);
    }
  }, 60_000);
});
