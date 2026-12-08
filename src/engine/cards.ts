/** Cartas no formato "As", "Td", "9c": posto + naipe. */
export type Card = string;

export const RANKS = "23456789TJQKA";
export const SUITS = "cdhs"; // paus, ouros, copas, espadas

export function rankOf(card: Card): number {
  const r = RANKS.indexOf(card[0]);
  if (r < 0) throw new Error(`Carta inválida: ${card}`);
  return r + 2; // 2..14
}

export function suitOf(card: Card): string {
  const s = card[1];
  if (!SUITS.includes(s)) throw new Error(`Carta inválida: ${card}`);
  return s;
}

export function fullDeck(): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  return deck;
}
