// Torneio: divisão do prêmio e subida dos blinds. Tudo fictício: inscrição e prêmios em fichas da carteira.

export interface Payout {
  /** Prêmio por colocação (índice 0 = 1º lugar). */
  prizes: number[];
  /** O que sobra para a banca (percentual da casa + arredondamentos). */
  house: number;
  pool: number;
}

/**
 * Divide o prêmio. `pcts` são os percentuais de 1º, 2º, 3º…; o que não somar 100% fica com a banca.
 * Se houver menos inscritos que colocações pagas, o percentual das colocações sem dono vai para o 1º.
 */
export function splitPrize(buyIn: number, entrants: number, pcts: number[]): Payout {
  const pool = buyIn * entrants;
  const paid = pcts.slice(0, Math.max(1, Math.min(pcts.length, entrants)));
  const orphan = pcts.slice(paid.length).reduce((a, b) => a + b, 0);
  if (paid.length) paid[0] += orphan;
  const prizes = paid.map((p) => Math.floor((pool * p) / 100));
  const house = pool - prizes.reduce((a, b) => a + b, 0);
  return { prizes, house, pool };
}

/** Multiplicadores dos níveis de blind. */
const LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40, 60, 80, 100, 150, 200, 300, 400, 600, 800, 1000];

export function blindsAt(level: number, baseSmall: number, baseBig: number): { smallBlind: number; bigBlind: number } {
  const m = LEVELS[Math.min(level, LEVELS.length - 1)];
  const smallBlind = Math.max(1, Math.round(baseSmall * m));
  const bigBlind = Math.max(smallBlind + 1, Math.round(baseBig * m));
  return { smallBlind, bigBlind };
}

/** Valida os percentuais de premiação (1 a 9 colocações, soma até 100%). */
export function validPcts(pcts: unknown): number[] | null {
  if (!Array.isArray(pcts) || pcts.length < 1 || pcts.length > 9) return null;
  const xs = pcts.map(Number);
  if (xs.some((x) => !Number.isInteger(x) || x < 0 || x > 100)) return null;
  if (xs.reduce((a, b) => a + b, 0) > 100) return null;
  return xs;
}
