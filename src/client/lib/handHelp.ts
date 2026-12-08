// Descreve a mão do próprio jogador (só usa as cartas dele + mesa; nada de outros).
import { evaluateBest, HandCategory } from "../../engine/evaluator";
import { rankOf } from "../../engine/cards";

const ONE: Record<number, string> = { 14: "Ás", 13: "Rei", 12: "Dama", 11: "Valete", 10: "10", 9: "9", 8: "8", 7: "7", 6: "6", 5: "5", 4: "4", 3: "3", 2: "2" };
const MANY: Record<number, string> = { 14: "Ases", 13: "Reis", 12: "Damas", 11: "Valetes", 10: "Dez", 9: "Noves", 8: "Oitos", 7: "Setes", 6: "Seis", 5: "Cincos", 4: "Quatros", 3: "Treses", 2: "Dois" };

export interface MyHand {
  category: HandCategory;
  label: string;
  /** Cartas que formam a mão (para destacar). */
  cards: string[];
}

export function describeHand(hole: string[] | null | undefined, board: string[]): MyHand | null {
  if (!hole || hole.length !== 2) return null;
  const all = [...hole, ...board];
  if (all.length < 5) {
    const [a, b] = hole.map(rankOf);
    if (a === b) return { category: HandCategory.Pair, label: `Par de ${MANY[a]}`, cards: hole };
    const hi = Math.max(a, b);
    return { category: HandCategory.HighCard, label: `Carta alta: ${ONE[hi]}`, cards: [hole[a > b ? 0 : 1]] };
  }
  const v = evaluateBest(all);
  const counts = new Map<number, number>();
  for (const c of v.cards) counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1);
  const groups = [...counts.entries()].sort((x, y) => y[1] - x[1] || y[0] - x[0]);
  const top = groups[0][0];
  const ranksDesc = v.cards.map(rankOf).sort((x, y) => y - x);
  const straightHigh = ranksDesc[0] === 14 && ranksDesc[1] === 5 ? 5 : ranksDesc[0];
  const only = (n: number) => v.cards.filter((c) => counts.get(rankOf(c))! >= n);
  switch (v.category) {
    case HandCategory.RoyalFlush: return { category: v.category, label: "Royal flush!", cards: v.cards };
    case HandCategory.StraightFlush: return { category: v.category, label: `Straight flush até ${ONE[straightHigh]}`, cards: v.cards };
    case HandCategory.Quads: return { category: v.category, label: `Quadra de ${MANY[top]}`, cards: only(4) };
    case HandCategory.FullHouse: return { category: v.category, label: `Full house: ${MANY[top]} com ${MANY[groups[1][0]]}`, cards: v.cards };
    case HandCategory.Flush: return { category: v.category, label: `Flush, ${ONE[ranksDesc[0]]} alto`, cards: v.cards };
    case HandCategory.Straight: return { category: v.category, label: `Sequência até ${ONE[straightHigh]}`, cards: v.cards };
    case HandCategory.Trips: return { category: v.category, label: `Trinca de ${MANY[top]}`, cards: only(3) };
    case HandCategory.TwoPair: return { category: v.category, label: `Dois pares: ${MANY[top]} e ${MANY[groups[1][0]]}`, cards: only(2) };
    case HandCategory.Pair: return { category: v.category, label: `Par de ${MANY[top]}`, cards: only(2) };
    default: return { category: v.category, label: `Carta alta: ${ONE[ranksDesc[0]]}`, cards: [v.cards.find((c) => rankOf(c) === ranksDesc[0])!] };
  }
}
