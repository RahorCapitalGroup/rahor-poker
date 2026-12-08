import { rankOf, suitOf, type Card } from "./cards";

export enum HandCategory {
  HighCard = 0,
  Pair = 1,
  TwoPair = 2,
  Trips = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  Quads = 7,
  StraightFlush = 8,
  RoyalFlush = 9,
}

export const CATEGORY_NAMES_PT: Record<HandCategory, string> = {
  [HandCategory.HighCard]: "Carta alta",
  [HandCategory.Pair]: "Par",
  [HandCategory.TwoPair]: "Dois pares",
  [HandCategory.Trips]: "Trinca",
  [HandCategory.Straight]: "Sequência",
  [HandCategory.Flush]: "Flush",
  [HandCategory.FullHouse]: "Full house",
  [HandCategory.Quads]: "Quadra",
  [HandCategory.StraightFlush]: "Straight flush",
  [HandCategory.RoyalFlush]: "Royal flush",
};

export interface HandValue {
  /** Valor comparável: maior é melhor; iguais empatam. */
  score: number;
  category: HandCategory;
  name: string;
  /** As 5 cartas que formam a mão. */
  cards: Card[];
  /** Descrição completa, ex.: "Dois pares: Damas e Cincos, kicker Rei". */
  detail: string;
}

// Como se fala na mesa: figuras por nome (Ases, Reis, Damas, Valetes), números como número ("Par de 3").
const NOME_POSTO: Record<number, [string, string]> = {
  2: ["2", "2"], 3: ["3", "3"], 4: ["4", "4"], 5: ["5", "5"], 6: ["6", "6"], 7: ["7", "7"], 8: ["8", "8"],
  9: ["9", "9"], 10: ["10", "10"], 11: ["Valete", "Valetes"], 12: ["Dama", "Damas"], 13: ["Rei", "Reis"], 14: ["Ás", "Ases"],
};
const um = (r: number) => NOME_POSTO[r][0];
const varios = (r: number) => NOME_POSTO[r][1];

export function describeValue(category: HandCategory, k: number[]): string {
  switch (category) {
    case HandCategory.RoyalFlush: return "Royal flush";
    case HandCategory.StraightFlush: return `Straight flush até ${um(k[0])}`;
    case HandCategory.Quads: return `Quadra de ${varios(k[0])}, kicker ${um(k[1])}`;
    case HandCategory.FullHouse: return `Full house: ${varios(k[0])} com ${varios(k[1])}`;
    case HandCategory.Flush: return `Flush com ${um(k[0])} alto`;
    case HandCategory.Straight: return `Sequência até ${um(k[0])}`;
    case HandCategory.Trips: return `Trinca de ${varios(k[0])}`;
    case HandCategory.TwoPair: return `Dois pares: ${varios(k[0])} e ${varios(k[1])}`;
    case HandCategory.Pair: return `Par de ${varios(k[0])}`;
    default: return `Carta alta: ${um(k[0])}`;
  }
}

/** Postos que decidem a mão, na ordem de desempate (ex.: dois pares → [par alto, par baixo, kicker]). */
export function tiebreakRanks(v: HandValue): number[] {
  const out: number[] = [];
  let s = v.score;
  for (let i = 0; i < 5; i++) { out.unshift(s % 16); s = Math.floor(s / 16); }
  return out.filter((x) => x > 0);
}

/** Por que a mão "a" venceu "b" (mesma categoria): devolve o kicker que decidiu, se foi kicker. */
export function kickerDecisivo(a: HandValue, b: HandValue): string | null {
  if (a.category !== b.category || a.score <= b.score) return null;
  const ka = tiebreakRanks(a), kb = tiebreakRanks(b);
  const principais: Record<number, number> = { 0: 0, 1: 1, 2: 2, 3: 1, 4: 1, 5: 0, 6: 2, 7: 1, 8: 1, 9: 1 };
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return i >= principais[a.category] ? um(ka[i]) : null;
  }
  return null;
}

function pack(category: number, kickers: number[]): number {
  let s = category;
  for (let i = 0; i < 5; i++) s = s * 16 + (kickers[i] ?? 0);
  return s;
}

/** Avalia exatamente 5 cartas. */
export function evaluate5(cards: Card[]): HandValue {
  if (cards.length !== 5) throw new Error("evaluate5 precisa de 5 cartas");
  const ranks = cards.map(rankOf).sort((a, b) => b - a);
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));

  const unique = [...new Set(ranks)];
  let straightHigh = 0;
  if (unique.length === 5) {
    if (ranks[0] - ranks[4] === 4) straightHigh = ranks[0];
    else if (ranks[0] === 14 && ranks[1] === 5) straightHigh = 5; // roda: A-2-3-4-5
  }

  // Agrupa por posto: ordena por (quantidade desc, posto desc)
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const byGroup = groups.map((g) => g[0]);

  let category: HandCategory;
  let kickers: number[];
  if (straightHigh && flush) {
    category = straightHigh === 14 ? HandCategory.RoyalFlush : HandCategory.StraightFlush;
    kickers = [straightHigh];
  } else if (groups[0][1] === 4) {
    category = HandCategory.Quads;
    kickers = byGroup;
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = HandCategory.FullHouse;
    kickers = byGroup;
  } else if (flush) {
    category = HandCategory.Flush;
    kickers = ranks;
  } else if (straightHigh) {
    category = HandCategory.Straight;
    kickers = [straightHigh];
  } else if (groups[0][1] === 3) {
    category = HandCategory.Trips;
    kickers = byGroup;
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = HandCategory.TwoPair;
    kickers = byGroup;
  } else if (groups[0][1] === 2) {
    category = HandCategory.Pair;
    kickers = byGroup;
  } else {
    category = HandCategory.HighCard;
    kickers = ranks;
  }
  return { score: pack(category, kickers), category, name: CATEGORY_NAMES_PT[category], cards: cards.slice(), detail: describeValue(category, kickers) };
}

/** Melhor mão de 5 cartas entre 5 a 7 cartas. */
export function evaluateBest(cards: Card[]): HandValue {
  if (cards.length < 5 || cards.length > 7) throw new Error("evaluateBest precisa de 5 a 7 cartas");
  if (new Set(cards).size !== cards.length) throw new Error("Cartas repetidas");
  let best: HandValue | null = null;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const v = evaluate5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || v.score > best.score) best = v;
          }
  return best!;
}
