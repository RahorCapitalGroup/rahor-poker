import { describe, expect, it } from "vitest";
import { buildPots, splitPot, uncalledExcess } from "../pots";

describe("potes", () => {
  it("monta potes paralelos com vários all-ins", () => {
    const pots = buildPots([
      { seat: 0, committed: 100, folded: false },
      { seat: 1, committed: 300, folded: false },
      { seat: 2, committed: 500, folded: false },
      { seat: 3, committed: 500, folded: false },
      { seat: 4, committed: 200, folded: true },
    ]);
    expect(pots).toEqual([
      { amount: 500, eligible: [0, 1, 2, 3] },
      { amount: 200 * 3 + 100, eligible: [1, 2, 3] }, // 100..300 de 1,2,3 + 100..200 do 4
      { amount: 400, eligible: [2, 3] },
    ]);
    expect(pots.reduce((a, p) => a + p.amount, 0)).toBe(1600);
  });

  it("identifica aposta não paga", () => {
    expect(uncalledExcess([{ seat: 0, committed: 500, folded: false }, { seat: 1, committed: 200, folded: false }])).toEqual({ seat: 0, amount: 300 });
    expect(uncalledExcess([{ seat: 0, committed: 200, folded: false }, { seat: 1, committed: 200, folded: false }])).toBeNull();
  });

  it("divide com ficha ímpar para o primeiro à esquerda do botão", () => {
    // botão no lugar 5, mesa de 9: ordem 6,7,8,0,1...
    const r = splitPot(101, [1, 7], 5, 9);
    expect(r.get(7)).toBe(51);
    expect(r.get(1)).toBe(50);
    const r3 = splitPot(100, [0, 2, 4], 3, 9); // ordem 4,5,...,0,...,2
    expect(r3.get(4)).toBe(34);
    expect(r3.get(0)).toBe(33);
    expect(r3.get(2)).toBe(33);
  });
});
