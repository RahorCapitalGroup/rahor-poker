// Extrato de fichas: somente inserções. Todo movimento entre carteira e mesa
// gera duas linhas com o mesmo tx_id (débito e crédito), então a soma de tudo
// que não é grant/revoke é sempre zero.
import { randomId } from "./crypto";

export type Account = "wallet" | `table:${string}`;
export type Kind = "grant" | "revoke" | "buyin" | "cashout" | "hand";

export interface Entry {
  txId: string;
  playerId: string;
  account: Account;
  delta: number;
  kind: Kind;
  ref: string | null;
  reason: string;
  by: string;
  at: number;
}

const COLS = "(tx_id, player_id, account, delta, kind, ref, reason, created_by, created_at)";
const vals = (e: Entry) => [e.txId, e.playerId, e.account, e.delta, e.kind, e.ref, e.reason, e.by, e.at];

export function insertStmt(db: D1Database, e: Entry): D1PreparedStatement {
  return db.prepare(`INSERT INTO ledger ${COLS} VALUES (?,?,?,?,?,?,?,?,?)`).bind(...vals(e));
}

/** Insere só se o saldo da conta for suficiente (para débitos). */
export function insertIfCovered(db: D1Database, e: Entry): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO ledger ${COLS} SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(delta),0) FROM ledger WHERE player_id=? AND account=?) >= ?`,
    )
    .bind(...vals(e), e.playerId, e.account, -e.delta);
}

/** Insere só se o débito do mesmo tx_id foi gravado. */
export function insertIfTx(db: D1Database, e: Entry): D1PreparedStatement {
  return db
    .prepare(`INSERT INTO ledger ${COLS} SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM ledger WHERE tx_id=? AND delta<0)`)
    .bind(...vals(e), e.txId);
}

export async function balance(db: D1Database, playerId: string, account: Account): Promise<number> {
  const r = await db
    .prepare("SELECT COALESCE(SUM(delta),0) AS b FROM ledger WHERE player_id=? AND account=?")
    .bind(playerId, account)
    .first<{ b: number }>();
  return r?.b ?? 0;
}

/**
 * Move fichas entre contas do mesmo jogador de forma atômica.
 * Devolve false se o saldo de origem não cobre o valor.
 */
export async function transfer(
  db: D1Database,
  opts: { playerId: string; from: Account; to: Account; amount: number; kind: Kind; ref: string | null; reason: string; by: string },
): Promise<boolean> {
  if (!Number.isInteger(opts.amount) || opts.amount <= 0) return false;
  const base = { txId: randomId(), playerId: opts.playerId, kind: opts.kind, ref: opts.ref, reason: opts.reason, by: opts.by, at: Date.now() };
  const res = await db.batch([
    insertIfCovered(db, { ...base, account: opts.from, delta: -opts.amount }),
    insertIfTx(db, { ...base, account: opts.to, delta: opts.amount }),
  ]);
  return (res[0].meta.changes ?? 0) === 1 && (res[1].meta.changes ?? 0) === 1;
}

/** Master dá fichas (positivo) ou retira (negativo, sem deixar a carteira negativa). */
export async function grant(db: D1Database, playerId: string, amount: number, reason: string, by: string): Promise<boolean> {
  if (!Number.isInteger(amount) || amount === 0) return false;
  const e: Entry = {
    txId: randomId(), playerId, account: "wallet", delta: amount, kind: amount > 0 ? "grant" : "revoke",
    ref: null, reason, by, at: Date.now(),
  };
  const res = await (amount > 0 ? insertStmt(db, e) : insertIfCovered(db, e)).run();
  return (res.meta.changes ?? 0) === 1;
}
