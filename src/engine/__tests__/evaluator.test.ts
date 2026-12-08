import { describe, expect, it } from "vitest";
import { evaluate5, evaluateBest, HandCategory } from "../evaluator";

const cat = (cs: string) => evaluateBest(cs.split(" ")).category;
const score = (cs: string) => evaluateBest(cs.split(" ")).score;

describe("avaliador", () => {
  it("reconhece as 10 categorias", () => {
    expect(cat("As Ks Qs Js Ts 2d 3c")).toBe(HandCategory.RoyalFlush);
    expect(cat("9h 8h 7h 6h 5h Ad Ac")).toBe(HandCategory.StraightFlush);
    expect(cat("7c 7d 7h 7s Kd 2c 3c")).toBe(HandCategory.Quads);
    expect(cat("Kc Kd Kh 2s 2d 9c 8c")).toBe(HandCategory.FullHouse);
    expect(cat("Ac 9c 7c 4c 2c Kd Qh")).toBe(HandCategory.Flush);
    expect(cat("9c 8d 7h 6s 5c Ad 2h")).toBe(HandCategory.Straight);
    expect(cat("Qc Qd Qh 9s 5c 3d 2h")).toBe(HandCategory.Trips);
    expect(cat("Jc Jd 4h 4s Ac 3d 2h")).toBe(HandCategory.TwoPair);
    expect(cat("Tc Td 8h 6s 4c 3d 2h")).toBe(HandCategory.Pair);
    expect(cat("Ac Jd 8h 6s 4c 3d 2h")).toBe(HandCategory.HighCard);
  });

  it("roda A-2-3-4-5 é a menor sequência", () => {
    expect(cat("Ac 2d 3h 4s 5c Kd 9h")).toBe(HandCategory.Straight);
    expect(score("Ac 2d 3h 4s 5c Kd 9h")).toBeLessThan(score("2c 3d 4h 5s 6c Kd 9h"));
    expect(cat("Ah 2h 3h 4h 5h Kd 9c")).toBe(HandCategory.StraightFlush);
  });

  it("desempata por kicker", () => {
    expect(score("Ac Ad Kh 9s 5c 3d 2h")).toBeGreaterThan(score("Ac Ad Qh Js 5c 3d 2h"));
    expect(score("Kc Kd 5h 5s Ac 3d 2h")).toBeGreaterThan(score("Kc Kd 5h 5s Qc 3d 2h"));
    expect(score("Kc Kd Kh 2s 2d")).toBeGreaterThan(score("Qc Qd Qh As Ad"));
    expect(score("Ac 9c 7c 4c 3c")).toBeGreaterThan(score("Ac 9c 7c 4c 2c"));
  });

  it("empata mãos de mesmo valor e usa a melhor combinação de 5", () => {
    expect(score("Ac Kd Qh Js Tc 2d 3h")).toBe(score("Ad Kc Qs Jh Td 4c 5s"));
    // Mesa com sequência: kickers do jogador não contam
    expect(score("2c 3d 5h 6s 7c 8d 9h")).toBe(score("Ac Kd 5h 6s 7c 8d 9h"));
    // Dois pares com terceiro par: o melhor kicker vale
    expect(score("Ac Ad Kc Kd Qc Qd 2h")).toBeGreaterThan(score("Ac Ad Kc Kd 3c 3d Jh"));
  });

  it("devolve as 5 cartas e o nome", () => {
    const v = evaluateBest("As Ks Qs Js Ts 2d 3c".split(" "));
    expect(v.cards.sort()).toEqual(["As", "Js", "Ks", "Qs", "Ts"]);
    expect(v.name).toBe("Royal flush");
    expect(() => evaluate5(["As"])).toThrow();
    expect(() => evaluateBest(["As", "As", "Kd", "Qd", "Jd"])).toThrow();
  });
});
