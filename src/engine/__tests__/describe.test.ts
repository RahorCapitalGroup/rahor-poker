import { describe, expect, it } from "vitest";
import { evaluateBest, kickerDecisivo } from "../evaluator";

describe("descrição das mãos e desempate", () => {
  it("mãos reais da mesa Três Irmãos", () => {
    // Mão 8: mesa 3d 5s Ac As 5c — Rei de kicker vence o 6
    const board8 = ["3d", "5s", "Ac", "As", "5c"];
    const duro = evaluateBest(["Kd", "2h", ...board8]);
    const gab = evaluateBest(["6d", "2c", ...board8]);
    expect(duro.detail).toBe("Dois pares: Ases e Cincos");
    expect(duro.score).toBeGreaterThan(gab.score);
    expect(kickerDecisivo(duro, gab)).toBe("Rei");
    // Mão 7: Damas e Cincos vence Damas e Três (não é kicker)
    const board7 = ["Js", "3c", "Qc", "Qh", "Kh"];
    const mas = evaluateBest(["5s", "5h", ...board7]);
    const gab7 = evaluateBest(["3d", "2s", ...board7]);
    expect(mas.score).toBeGreaterThan(gab7.score);
    expect(kickerDecisivo(mas, gab7)).toBeNull();
    // Mão 6: todos jogam a mesa → empate
    const board6 = ["Ad", "Ah", "Qc", "Qh", "Kc"];
    expect(evaluateBest(["2c", "3d", ...board6]).score).toBe(evaluateBest(["4s", "7h", ...board6]).score);
  });
  it("textos", () => {
    expect(evaluateBest(["9c", "Tc", "Qd", "Js", "Kc", "2h", "3h"]).detail).toBe("Sequência até Rei");
    expect(evaluateBest(["5c", "5d", "5h", "8s", "8c", "2h", "3h"]).detail).toBe("Full house: Cincos com Oitos");
    expect(evaluateBest(["7c", "7d", "Ah", "8s", "2c", "Kh", "3h"]).detail).toBe("Par de Setes");
  });
});
