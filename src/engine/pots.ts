export interface PotContributor {
  seat: number;
  /** Total colocado na mão. */
  committed: number;
  folded: boolean;
}

export interface Pot {
  amount: number;
  /** Lugares que podem ganhar este pote. */
  eligible: number[];
}

/**
 * Monta pote principal e potes paralelos a partir do total que cada jogador
 * colocou. Fichas de quem desistiu entram nos potes, mas ele não é elegível.
 * Espera que a aposta não paga já tenha sido devolvida (ver uncalledExcess).
 */
export function buildPots(players: PotContributor[]): Pot[] {
  const levels = [...new Set(players.map((p) => p.committed).filter((c) => c > 0))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    const contributors = players.filter((p) => p.committed >= level);
    const amount = (level - prev) * contributors.length;
    const eligible = contributors.filter((p) => !p.folded).map((p) => p.seat).sort((a, b) => a - b);
    prev = level;
    if (amount === 0) continue;
    const last = pots[pots.length - 1];
    if (eligible.length === 0 && last) {
      last.amount += amount; // não deveria ocorrer após devolver aposta não paga
    } else if (last && sameSet(last.eligible, eligible)) {
      last.amount += amount;
    } else {
      pots.push({ amount, eligible });
    }
  }
  return pots;
}

/** Quanto da maior contribuição ninguém pagou (deve voltar ao apostador). */
export function uncalledExcess(players: PotContributor[]): { seat: number; amount: number } | null {
  if (players.length < 2) return null;
  const sorted = players.slice().sort((a, b) => b.committed - a.committed);
  const diff = sorted[0].committed - sorted[1].committed;
  return diff > 0 ? { seat: sorted[0].seat, amount: diff } : null;
}

function sameSet(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Divide um pote entre vencedores. A ficha ímpar vai para o primeiro vencedor
 * à esquerda do botão (sentido horário).
 */
export function splitPot(amount: number, winners: number[], buttonSeat: number, maxSeats: number): Map<number, number> {
  const ordered = winners.slice().sort(
    (a, b) => ((a - buttonSeat - 1 + maxSeats) % maxSeats) - ((b - buttonSeat - 1 + maxSeats) % maxSeats),
  );
  const share = Math.floor(amount / ordered.length);
  let rest = amount - share * ordered.length;
  const out = new Map<number, number>();
  for (const s of ordered) {
    out.set(s, share + (rest > 0 ? 1 : 0));
    if (rest > 0) rest--;
  }
  return out;
}
