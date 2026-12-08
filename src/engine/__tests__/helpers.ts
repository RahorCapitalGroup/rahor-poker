import { fullDeck, type Card } from "../cards";

/**
 * Monta um baralho em que as cartas dadas saem primeiro, na ordem de saída:
 * hole cards são dadas uma por jogador, duas voltas, começando pelo SB.
 * Depois: queima, flop(3), queima, turn, queima, river.
 */
export function stackDeck(holeBySeatOrder: Card[][], board: Card[] = []): Card[] {
  const out: Card[] = [];
  for (let r = 0; r < 2; r++) for (const h of holeBySeatOrder) out.push(h[r]);
  const used = new Set([...out, ...board]);
  const filler = fullDeck().filter((c) => !used.has(c));
  const burn = () => filler.shift()!;
  if (board.length) {
    out.push(burn(), board[0], board[1], board[2], burn(), board[3], burn(), board[4]);
  }
  return [...out, ...filler];
}
