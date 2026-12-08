import { describe, expect, it } from "vitest";
import { randomInt, shuffle, shuffledDeck } from "../rng";

describe("embaralhamento", () => {
  it("gera baralho completo sem repetição", () => {
    const d = shuffledDeck();
    expect(d).toHaveLength(52);
    expect(new Set(d).size).toBe(52);
  });

  it("rejeita valores acima do limite (sem viés de módulo)", () => {
    // n = 3: limite = 2^32 - (2^32 % 3) = 4294967295. O valor 4294967295 deve ser rejeitado.
    const seq = [4294967295, 7];
    let i = 0;
    const src = (b: Uint32Array<ArrayBuffer>) => { b[0] = seq[i++]; return b; };
    expect(randomInt(3, src)).toBe(7 % 3);
    expect(i).toBe(2);
  });

  it("distribuição aproximadamente uniforme de posições", () => {
    const counts = Array.from({ length: 5 }, () => new Array(5).fill(0));
    const N = 20000;
    for (let k = 0; k < N; k++) shuffle([0, 1, 2, 3, 4]).forEach((v, pos) => counts[v][pos]++);
    for (const row of counts) for (const c of row) expect(Math.abs(c - N / 5)).toBeLessThan(N / 5 * 0.08);
  });
});
