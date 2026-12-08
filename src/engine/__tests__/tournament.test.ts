import { describe, expect, it } from "vitest";
import { blindsAt, splitPrize, validPcts } from "../tournament";

describe("torneio", () => {
  it("exemplo: 10 inscritos de 10, 60/20/10 e 10 para a banca", () => {
    const r = splitPrize(10, 10, [60, 20, 10]);
    expect(r.pool).toBe(100);
    expect(r.prizes).toEqual([60, 20, 10]);
    expect(r.house).toBe(10);
  });
  it("menos inscritos que colocações: o que sobra vai para o 1º", () => {
    const r = splitPrize(10, 2, [60, 20, 10]);
    expect(r.prizes).toEqual([14, 4]); // pote 20: 70% e 20%
    expect(r.house).toBe(2);
    expect(r.prizes.reduce((a, b) => a + b, 0) + r.house).toBe(r.pool);
  });
  it("arredondamento nunca cria nem some ficha", () => {
    for (let n = 2; n <= 9; n++) for (const buy of [7, 10, 33, 1000]) {
      const r = splitPrize(buy, n, [50, 30, 15]);
      expect(r.prizes.reduce((a, b) => a + b, 0) + r.house).toBe(r.pool);
      expect(r.house).toBeGreaterThanOrEqual(0);
    }
  });
  it("blinds sobem por nível", () => {
    expect(blindsAt(0, 5, 10)).toEqual({ smallBlind: 5, bigBlind: 10 });
    expect(blindsAt(2, 5, 10)).toEqual({ smallBlind: 10, bigBlind: 20 });
    expect(blindsAt(99, 5, 10).bigBlind).toBeGreaterThan(1000);
  });
  it("valida percentuais", () => {
    expect(validPcts([60, 20, 10])).toEqual([60, 20, 10]);
    expect(validPcts([80, 30])).toBeNull();
    expect(validPcts([])).toBeNull();
  });
});
