import { describe, expect, it } from "vitest";
import {
  applyAction, autoAction, IllegalActionError, legalActions, netResults, nextButton, startHand, totalPot,
  type HandState,
} from "../game";
import { shuffledDeck } from "../rng";
import { stackDeck } from "./helpers";

const seats = (...stacks: number[]) => stacks.map((stack, seat) => ({ seat, id: `p${seat}`, stack }));
const chips = (st: HandState) => st.players.reduce((a, p) => a + p.stack + p.committed, 0);
const stack = (st: HandState, seat: number) => st.players.find((p) => p.seat === seat)!.stack;

function hand(opts: { stacks: number[]; button?: number; holes?: string[][]; board?: string[]; sb?: number; bb?: number }) {
  return startHand({
    handNo: 1, maxSeats: 9, button: opts.button ?? 0, smallBlind: opts.sb ?? 5, bigBlind: opts.bb ?? 10,
    seats: seats(...opts.stacks),
    deck: opts.holes ? stackDeck(opts.holes.map((h) => h), opts.board ?? []) : shuffledDeck(),
  });
}

describe("início da mão", () => {
  it("cobra blinds e dá a vez ao UTG", () => {
    const st = hand({ stacks: [1000, 1000, 1000, 1000] });
    expect(st.sbSeat).toBe(1);
    expect(st.bbSeat).toBe(2);
    expect(stack(st, 1)).toBe(995);
    expect(stack(st, 2)).toBe(990);
    expect(st.toAct).toBe(3);
    expect(st.players.every((p) => p.hole.length === 2)).toBe(true);
    expect(totalPot(st)).toBe(15);
  });

  it("mano a mano: botão é o SB, age primeiro no pré-flop e por último depois", () => {
    const st = hand({ stacks: [1000, 1000], button: 0 });
    expect(st.sbSeat).toBe(0);
    expect(st.bbSeat).toBe(1);
    expect(st.toAct).toBe(0);
    applyAction(st, 0, { type: "call" });
    expect(st.toAct).toBe(1); // BB tem a opção
    applyAction(st, 1, { type: "check" });
    expect(st.street).toBe("flop");
    expect(st.toAct).toBe(1); // fora de posição age primeiro
    applyAction(st, 1, { type: "check" });
    expect(st.toAct).toBe(0);
  });

  it("move o botão entre os ocupados", () => {
    expect(nextButton(null, [2, 5, 7], 9)).toBe(2);
    expect(nextButton(5, [2, 5, 7], 9)).toBe(7);
    expect(nextButton(7, [2, 5, 7], 9)).toBe(2);
  });

  it("BB curto: aposta corrente continua sendo o big blind", () => {
    const st = hand({ stacks: [1000, 1000, 4] });
    expect(st.players.find((p) => p.seat === 2)!.allIn).toBe(true);
    expect(st.currentBet).toBe(10);
    expect(legalActions(st)!.callAmount).toBe(10);
  });
});

describe("apostas", () => {
  it("BB tem opção de aumentar quando todos pagam", () => {
    const st = hand({ stacks: [1000, 1000, 1000] });
    applyAction(st, 0, { type: "call" });
    applyAction(st, 1, { type: "call" });
    expect(st.toAct).toBe(2);
    const l = legalActions(st)!;
    expect(l.canCheck).toBe(true);
    expect(l.canRaise).toBe(true);
    expect(l.minTo).toBe(20);
  });

  it("aumento mínimo = último aumento completo", () => {
    const st = hand({ stacks: [1000, 1000, 1000] });
    expect(() => applyAction(st, 0, { type: "raise", amount: 15 })).toThrow(IllegalActionError);
    applyAction(st, 0, { type: "raise", amount: 30 }); // aumento de 20
    expect(legalActions(st)!.minTo).toBe(50);
    expect(() => applyAction(st, 1, { type: "raise", amount: 45 })).toThrow(IllegalActionError);
    applyAction(st, 1, { type: "raise", amount: 100 }); // aumento de 70
    expect(legalActions(st)!.minTo).toBe(170);
  });

  it("rejeita ação fora da vez, check com aposta e valor maior que o stack", () => {
    const st = hand({ stacks: [1000, 1000, 1000] });
    expect(() => applyAction(st, 1, { type: "call" })).toThrow(/vez/);
    expect(() => applyAction(st, 0, { type: "check" })).toThrow(IllegalActionError);
    expect(() => applyAction(st, 0, { type: "raise", amount: 5000 })).toThrow(IllegalActionError);
    expect(() => applyAction(st, 0, { type: "raise", amount: 25.5 })).toThrow(IllegalActionError);
  });

  it("all-in menor que o aumento mínimo não reabre a ação", () => {
    // 0: botão/UTG em 3 jogadores. Stacks: 0=1000, 1=1000, 2=140
    const st = hand({ stacks: [1000, 1000, 140] });
    applyAction(st, 0, { type: "raise", amount: 100 }); // aumento de 90
    applyAction(st, 1, { type: "call" });
    applyAction(st, 2, { type: "allin" }); // vai para 140: aumento de 40 < 90
    expect(st.currentBet).toBe(140);
    expect(st.toAct).toBe(0);
    let l = legalActions(st)!;
    expect(l.callAmount).toBe(40);
    expect(l.canRaise).toBe(false);
    expect(() => applyAction(st, 0, { type: "raise", amount: 300 })).toThrow(IllegalActionError);
    applyAction(st, 0, { type: "call" });
    l = legalActions(st)!;
    expect(l.seat).toBe(1);
    expect(l.canRaise).toBe(false);
    applyAction(st, 1, { type: "call" });
    expect(st.street).toBe("flop");
  });

  it("all-ins incompletos que somam um aumento completo reabrem a ação", () => {
    const st = hand({ stacks: [1000, 150, 200, 1000] }); // 0 botão, 1 SB, 2 BB, 3 UTG
    applyAction(st, 3, { type: "raise", amount: 100 }); // aumento 90
    applyAction(st, 0, { type: "call" });
    applyAction(st, 1, { type: "allin" }); // 150: +50 (incompleto)
    applyAction(st, 2, { type: "allin" }); // 200: +50 -> soma 100 >= 90
    expect(st.toAct).toBe(3);
    expect(legalActions(st)!.canRaise).toBe(true);
    applyAction(st, 3, { type: "call" });
    expect(st.toAct).toBe(0);
    expect(legalActions(st)!.canRaise).toBe(true);
  });

  it("all-in que reabre permite reaumentar", () => {
    const st = hand({ stacks: [1000, 1000, 1000, 1000] });
    applyAction(st, 3, { type: "raise", amount: 30 });
    applyAction(st, 0, { type: "call" });
    applyAction(st, 1, { type: "raise", amount: 100 });
    applyAction(st, 2, { type: "fold" });
    expect(st.toAct).toBe(3);
    expect(legalActions(st)!.canRaise).toBe(true);
  });
});

describe("fim da mão", () => {
  it("todos desistem: devolve aposta não paga e não revela cartas", () => {
    const st = hand({ stacks: [1000, 1000, 1000] });
    applyAction(st, 0, { type: "raise", amount: 300 });
    applyAction(st, 1, { type: "fold" });
    applyAction(st, 2, { type: "fold" });
    expect(st.street).toBe("complete");
    expect(st.shown).toEqual([]);
    expect(stack(st, 0)).toBe(1015);
    expect(st.returned).toEqual({ seat: 0, amount: 290 });
    expect([...netResults(st).values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("showdown simples: melhor mão leva", () => {
    // ordem de distribuição começa no SB (lugar 1), depois 2, depois 0
    const st = hand({
      stacks: [1000, 1000, 1000],
      holes: [["2c", "7d"], ["Ah", "Ad"], ["Kc", "Kd"]],
      board: ["3s", "8h", "9c", "Js", "4d"],
    });
    applyAction(st, 0, { type: "call" });
    applyAction(st, 1, { type: "call" });
    applyAction(st, 2, { type: "check" });
    for (const street of ["flop", "turn", "river"]) {
      expect(st.street).toBe(street);
      for (const s of [1, 2, 0]) applyAction(st, s, { type: "check" });
    }
    expect(st.street).toBe("complete");
    expect(st.shown.sort()).toEqual([0, 1, 2]);
    expect(stack(st, 2)).toBe(1020);
    expect(st.results!.find((r) => r.seat === 2)!.hand!.name).toBe("Par");
  });

  it("vários all-ins com potes paralelos e vencedores diferentes", () => {
    // lugares: 0 botão (500), 1 SB (100), 2 BB (300), 3 UTG (1000)
    // ordem de distribuição: 1,2,3,0
    const st = hand({
      stacks: [500, 100, 300, 1000],
      holes: [["Ah", "Ad"], ["Kh", "Kd"], ["Qh", "Qd"], ["Jh", "Jd"]],
      board: ["2c", "5s", "8d", "9c", "3h"],
    });
    applyAction(st, 3, { type: "allin" });
    applyAction(st, 0, { type: "allin" });
    applyAction(st, 1, { type: "allin" });
    applyAction(st, 2, { type: "allin" });
    expect(st.street).toBe("complete");
    expect(st.board).toHaveLength(5);
    // pote principal 400 -> lugar 1 (AA)
    // pote 2: (300-100)*3=600 -> lugar 2 (KK)
    // pote 3: (500-300)*2=400 -> lugar 0 (JJ vs QQ? 0 tem QQ) ; 3 recebe 500 de volta
    // pote principal 100x4=400 -> lugar 1 (AA)
    // pote 2: 200x3=600 entre 0,2,3 -> lugar 2 (KK)
    // pote 3: 200x2=400 entre 0,3 -> lugar 3 (QQ > JJ); 3 recebe 500 não pagos de volta
    expect(stack(st, 1)).toBe(400);
    expect(stack(st, 2)).toBe(600);
    expect(stack(st, 0)).toBe(0);
    expect(stack(st, 3)).toBe(900);
    expect(st.returned).toEqual({ seat: 3, amount: 500 });
    expect(st.players.reduce((a, p) => a + p.stack, 0)).toBe(1900);
  });

  it("empate divide o pote e a ficha ímpar vai para o primeiro à esquerda do botão", () => {
    // distribuição começa no SB (1), depois 2, depois 0
    const st = hand({
      stacks: [1000, 1000, 1000],
      holes: [["7h", "8h"], ["Ac", "2d"], ["Ad", "3c"]],
      board: ["Kc", "Kd", "Qs", "Qh", "Js"],
    });
    applyAction(st, 0, { type: "call" });
    applyAction(st, 1, { type: "fold" });
    applyAction(st, 2, { type: "check" });
    for (let i = 0; i < 3; i++) {
      applyAction(st, 2, { type: "check" });
      applyAction(st, 0, { type: "check" });
    }
    expect(st.street).toBe("complete");
    // pote 25: lugar 2 (primeiro à esquerda do botão entre os vencedores) leva 13
    expect(st.results!.find((r) => r.seat === 2)!.won).toBe(13);
    expect(st.results!.find((r) => r.seat === 0)!.won).toBe(12);
    expect(st.shown.sort()).toEqual([0, 2]);
  });

  it("empate com mesa jogando divide entre todos", () => {
    const st = hand({
      stacks: [1000, 1000],
      holes: [["2c", "3d"], ["4c", "5d"]],
      board: ["As", "Ks", "Qs", "Js", "Ts"],
    });
    applyAction(st, 0, { type: "allin" });
    applyAction(st, 1, { type: "call" });
    expect(stack(st, 0)).toBe(1000);
    expect(stack(st, 1)).toBe(1000);
  });

  it("all-in pré-flop abre todas as cartas sem pedir ação", () => {
    const st = hand({ stacks: [300, 1000, 1000] });
    applyAction(st, 0, { type: "allin" });
    applyAction(st, 1, { type: "call" });
    applyAction(st, 2, { type: "fold" });
    expect(st.street).toBe("complete");
    expect(st.board).toHaveLength(5);
  });

  it("ação automática: passa se puder, senão desiste", () => {
    const st = hand({ stacks: [1000, 1000, 1000] });
    autoAction(st); // UTG(0) enfrenta BB -> desiste
    expect(st.players.find((p) => p.seat === 0)!.folded).toBe(true);
    applyAction(st, 1, { type: "call" });
    autoAction(st); // BB pode passar
    expect(st.street).toBe("flop");
    expect(st.log.filter((l) => l.auto).map((l) => l.type)).toEqual(["fold", "check"]);
  });
});

describe("propriedades (mãos aleatórias)", () => {
  it("fichas sempre fecham e o resultado líquido soma zero em 3000 mãos", () => {
    let button: number | null = null;
    for (let h = 0; h < 3000; h++) {
      const n = 2 + (h % 8);
      const stacks = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 2000));
      const occupied = stacks.map((_, i) => i);
      button = nextButton(button === null || button >= n ? null : button, occupied, 9);
      const st = startHand({ handNo: h, maxSeats: 9, button, smallBlind: 5, bigBlind: 10, seats: seats(...stacks), deck: shuffledDeck() });
      const total = stacks.reduce((a, b) => a + b, 0);
      let guard = 0;
      while (st.street !== "complete") {
        expect(chips(st)).toBe(total);
        const l = legalActions(st)!;
        const r = Math.random();
        if (r < 0.15) applyAction(st, l.seat, { type: "fold" });
        else if (r < 0.5) applyAction(st, l.seat, { type: l.canCheck ? "check" : "call" });
        else if (r < 0.85 && (l.canBet || l.canRaise)) {
          const to = l.minTo + Math.floor(Math.random() * (l.maxTo - l.minTo + 1));
          applyAction(st, l.seat, { type: to === l.maxTo ? "allin" : l.canBet ? "bet" : "raise", amount: to });
        } else if (l.canBet || l.canRaise) applyAction(st, l.seat, { type: "allin" });
        else applyAction(st, l.seat, { type: l.canCheck ? "check" : "call" });
        if (++guard > 500) throw new Error("loop infinito");
      }
      expect(st.players.reduce((a, p) => a + p.stack, 0)).toBe(total);
      expect([...netResults(st).values()].reduce((a, b) => a + b, 0)).toBe(0);
      expect(st.players.every((p) => p.stack >= 0)).toBe(true);
      const cards = [...st.board, ...st.players.flatMap((p) => p.hole)];
      expect(new Set(cards).size).toBe(cards.length);
    }
  });
});
