import { fullDeck, type Card } from "./cards";

export type RandomSource = (buf: Uint32Array<ArrayBuffer>) => Uint32Array<ArrayBuffer>;

const defaultSource: RandomSource = (buf) => crypto.getRandomValues(buf);

/**
 * Inteiro uniforme em [0, n) sem viés de módulo (amostragem por rejeição
 * sobre 32 bits).
 */
export function randomInt(n: number, source: RandomSource = defaultSource): number {
  if (!Number.isInteger(n) || n <= 0 || n > 2 ** 32) throw new Error("n inválido");
  const limit = 2 ** 32 - (2 ** 32 % n); // maior múltiplo de n que cabe em 32 bits
  const buf = new Uint32Array(new ArrayBuffer(4));
  for (;;) {
    source(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** Fisher-Yates (Durstenfeld) com aleatoriedade criptográfica. */
export function shuffle<T>(items: readonly T[], source: RandomSource = defaultSource): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1, source);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function shuffledDeck(source: RandomSource = defaultSource): Card[] {
  return shuffle(fullDeck(), source);
}
