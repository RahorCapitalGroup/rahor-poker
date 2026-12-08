import { describe, expect, it } from "vitest";
import { describeHand } from "../../client/lib/handHelp";
import { HandCategory } from "../evaluator";

describe("ajuda: descrição da própria mão", () => {
  it("pré-flop", () => {
    expect(describeHand(["Ah", "Ad"], [])!.label).toBe("Par de Ases");
    expect(describeHand(["Kh", "7d"], [])!.label).toBe("Carta alta: Rei");
  });
  it("com a mesa", () => {
    expect(describeHand(["Ah", "Kd"], ["Ac", "Kh", "2s"])!.label).toBe("Dois pares: Ases e Reis");
    expect(describeHand(["9h", "9d"], ["9c", "Kh", "Ks"])!.category).toBe(HandCategory.FullHouse);
    expect(describeHand(["Ah", "2d"], ["3c", "4h", "5s"])!.label).toBe("Sequência até 5");
    expect(describeHand(["7h", "7d"], ["7c", "2h", "Js"])!.cards.sort()).toEqual(["7c", "7d", "7h"]);
    expect(describeHand(["Ts", "Js"], ["Qs", "Ks", "As"])!.label).toBe("Royal flush!");
  });
  it("sem cartas não descreve", () => {
    expect(describeHand(null, [])).toBeNull();
  });
});
