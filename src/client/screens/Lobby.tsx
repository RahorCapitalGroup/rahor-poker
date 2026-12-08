import { useCallback, useEffect, useState } from "react";
import { api, fmt, fmtDate } from "../lib/api";
import { Logo } from "../components/Card";
import { HandRankings } from "../components/HandRankings";
import { setPrefs, usePrefs } from "../lib/prefs";
import { unlockAudio } from "../lib/sound";
import type { Me } from "../App";

interface TableRow { id: string; name: string; small_blind: number; big_blind: number; max_seats: number; min_buyin: number; max_buyin: number; status: string; seated: number; practice?: number; bots?: number; allow_bots?: number; tournament?: string | null; tour?: { status: string; entrants: number } | null }
interface LedgerRow { id: number; account: string; delta: number; kind: string; reason: string; created_at: number }
const KIND_PT: Record<string, string> = { grant: "Master deu", revoke: "Master retirou", buyin: "Para a mesa", cashout: "Da mesa", hand: "Mão" };

export function Lobby({ me, refreshMe, go, onLogout }: { me: Me; refreshMe: () => void; go: (p: string) => void; onLogout: () => void }) {
  const [tables, setTables] = useState<TableRow[]>([]);
  const [ranking, setRanking] = useState<any[]>([]);
  const [tab, setTab] = useState<"mesas" | "ranking" | "extrato">("mesas");
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [recharges, setRecharges] = useState<any[]>([]);
  const [askOpen, setAskOpen] = useState(false);
  const [amount, setAmount] = useState(1000);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [treino, setTreino] = useState<{ level: string; maxSeats: number; bots: number; fillBots: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // Ticket do torneio: paga com $PKR da carteira e já entra na mesa para sentar.
  const comprarTicket = async (t: TableRow) => {
    const tc = JSON.parse(t.tournament!);
    if (!confirm(`Comprar o ticket do torneio "${t.name}" por ${fmt(tc.buyIn)} $PKR?\nVocê recebe ${fmt(tc.startingStack)} PKR em fichas para jogar. Dá para devolver o ticket até o torneio começar.`)) return;
    try {
      await api(`/api/tables/${t.id}/ticket`, { body: { op: "buy" } });
      setMsg("🎟️ Ticket comprado! Escolha um lugar na mesa.");
    } catch (e: any) {
      if (!String(e.message).includes("já tem")) return setMsg(e.message);
    }
    unlockAudio();
    go(`/mesa/${t.id}`);
  };
  const criarTreino = async () => {
    if (!treino) return;
    setBusy(true);
    try {
      const r = await api("/api/tables/practice", { body: treino });
      unlockAudio();
      go(`/mesa/${r.id}`);
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };
  const prefs = usePrefs();

  const load = useCallback(() => {
    refreshMe();
    api("/api/tables").then((r) => setTables(r.tables)).catch(() => {});
    api("/api/ranking").then((r) => setRanking(r.ranking)).catch(() => {});
    api("/api/me/ledger").then((r) => setLedger(r.entries)).catch(() => {});
    api("/api/me/recharges").then((r) => setRecharges(r.requests)).catch(() => {});
  }, [refreshMe]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  const askChips = async () => {
    try {
      await api("/api/me/recharge", { body: { amount, note } });
      setMsg("Pedido enviado ao Master Supreme.");
      setAskOpen(false);
      load();
    } catch (e: any) {
      setMsg(e.message);
    }
  };

  return (
    <div className="screen lobby">
      <header className="topbar">
        <div className="who"><Logo size={36} /><div><b>{me.avatar} {me.nickname}</b><small>Rahor Poker</small></div></div>
        <div className="balance" title="Saldo da carteira"><small>Carteira $PKR</small><b>{fmt(me.balance)}</b>{me.atTables ? <small>+ {fmt(me.atTables)} na mesa</small> : null}</div>
      </header>

      <div className="actions-row">
        <button className="btn gold" onClick={() => setAskOpen(true)}>Pedir fichas</button>
        <button className="btn" onClick={() => setTreino({ level: "baixo", maxSeats: 6, bots: 3, fillBots: true })}>🤖 Treinar com bots</button>
        <button className="btn" onClick={() => go("/historico")}>Histórico</button>
        <button className="btn" onClick={() => setHelpOpen(true)}>Como jogar</button>
        {me.master && <button className="btn" onClick={() => go("/master")}>Painel Master</button>}
      </div>
      {helpOpen && <HandRankings onClose={() => setHelpOpen(false)} />}
      {msg && <p className="ok" onClick={() => setMsg(null)}>{msg}</p>}
      {recharges.filter((r) => r.status === "pending").map((r) => (
        <p key={r.id} className="muted small">⏳ Pedido de {fmt(r.amount)} fichas aguardando o Master</p>
      ))}

      <div className="tabs">
        <button className={tab === "mesas" ? "on" : ""} onClick={() => setTab("mesas")}>Mesas</button>
        <button className={tab === "ranking" ? "on" : ""} onClick={() => setTab("ranking")}>Ranking</button>
        <button className={tab === "extrato" ? "on" : ""} onClick={() => setTab("extrato")}>Extrato</button>
      </div>

      {tab === "mesas" && (
        <div className="list">
          {tables.length === 0 && <p className="muted">Nenhuma mesa aberta. O Master Supreme cria as salas, ou abra uma mesa de treino com bots.</p>}
          {tables.map((t) => (
            <button key={t.id} className={`table-row ${t.tournament ? "tour-row" : ""}`} onClick={() => { unlockAudio(); go(`/mesa/${t.id}`); }}>
              <div>
                <b>{t.name}{t.tournament ? <span className="tag-treino tag-torneio">🏆 Torneio</span> : t.practice ? <span className="tag-treino">🤖 Treino</span> : t.allow_bots ? <span className="tag-treino">🤖 com bots</span> : null}</b>
                <small>{t.tournament ? (() => {
                  const tc = JSON.parse(t.tournament!);
                  const st = { registering: "inscrições abertas", running: "em andamento", finished: "encerrado", cancelled: "cancelado" }[t.tour?.status ?? "registering"];
                  return `Ticket ${fmt(tc.buyIn)} $PKR · ${fmt(tc.startingStack)} PKR em fichas · ${(t.tour as any)?.tickets ?? 0} tickets · ${st}`;
                })() : t.practice ? "Jogue com bots para aprender · fichas de brincadeira" : `Blinds ${fmt(t.small_blind)}/${fmt(t.big_blind)} · Buy-in ${fmt(t.min_buyin)}–${fmt(t.max_buyin)}`}</small>
              </div>
              {t.tournament && (t.tour?.status ?? "registering") === "registering"
                ? <span className="btn sm gold ticket-btn" role="button" onClick={(e) => { e.stopPropagation(); comprarTicket(t); }}>🎟️ Ticket {fmt(JSON.parse(t.tournament).buyIn)}</span>
                : <div className="seats-pill">{t.status === "paused" ? "⏸ " : ""}{t.seated}/{t.max_seats}</div>}
            </button>
          ))}
        </div>
      )}

      {tab === "ranking" && (
        <ol className="list ranking">
          {ranking.map((r, i) => (
            <li key={r.id} className={r.id === me.id ? "me" : ""}>
              <span className="pos">{i + 1}</span>
              <span className="nick">{r.avatar} {r.nickname}</span>
              <span className="muted small">{r.hands} mãos</span>
              <b className={r.net >= 0 ? "pos-net" : "neg-net"}>{r.net > 0 ? "+" : ""}{fmt(r.net)}</b>
            </li>
          ))}
        </ol>
      )}

      {tab === "extrato" && (
        <div className="list ledger">
          {ledger.length === 0 && <p className="muted">Sem movimentos ainda.</p>}
          {ledger.map((l) => (
            <div key={l.id} className="ledger-row">
              <div>
                <b>{KIND_PT[l.kind] ?? l.kind}</b>
                <small>{l.reason} · {l.account === "wallet" ? "carteira" : "mesa"} · {fmtDate(l.created_at)}</small>
              </div>
              <b className={l.delta >= 0 ? "pos-net" : "neg-net"}>{l.delta > 0 ? "+" : ""}{fmt(l.delta)}</b>
            </div>
          ))}
        </div>
      )}

      <section className="prefs">
        <label><input type="checkbox" checked={prefs.sound} onChange={(e) => { unlockAudio(); setPrefs({ sound: e.target.checked }); }} /> Sons</label>
        <label><input type="checkbox" checked={prefs.voice} onChange={(e) => setPrefs({ voice: e.target.checked })} /> Voz do dealer</label>
        <label><input type="checkbox" checked={prefs.fourColor} onChange={(e) => setPrefs({ fourColor: e.target.checked })} /> Baralho 4 cores</label>
      </section>
      <footer className="foot">
        <button className="link" onClick={onLogout}>Sair</button>
        <span className="fine">Fichas sem valor monetário · 18+</span>
      </footer>

      {treino && (
        <div className="modal" onClick={() => setTreino(null)}>
          <div className="panel form" onClick={(e) => e.stopPropagation()}>
            <h3>🤖 Mesa de treino</h3>
            <p className="muted small">Fichas de brincadeira: nada sai da sua carteira e nada entra no ranking. Os bots jogam sozinhos para você praticar. Se você já tinha uma mesa de treino aberta, ela é fechada.</p>
            <label>Blinds
              <select value={treino.level} onChange={(e) => setTreino({ ...treino, level: e.target.value })}>
                <option value="baixo">5/10 (fichas 1.000)</option>
                <option value="medio">25/50 (fichas 5.000)</option>
                <option value="alto">100/200 (fichas 20.000)</option>
              </select>
            </label>
            <label>Lugares na mesa
              <input type="number" min={2} max={9} value={treino.maxSeats} onChange={(e) => { const n = Math.max(2, Math.min(9, parseInt(e.target.value || "2", 10))); setTreino({ ...treino, maxSeats: n, bots: Math.min(treino.bots, n - 1) }); }} />
            </label>
            <label className="check"><input type="checkbox" checked={treino.fillBots} onChange={(e) => setTreino({ ...treino, fillBots: e.target.checked })} /> Completar a mesa com bots (sempre deixa um lugar livre para amigos)</label>
            {!treino.fillBots && (
              <label>Bots ao abrir
                <input type="number" min={0} max={treino.maxSeats - 1} value={treino.bots} onChange={(e) => setTreino({ ...treino, bots: Math.max(0, Math.min(treino.maxSeats - 1, parseInt(e.target.value || "0", 10))) })} />
              </label>
            )}
            <div className="row">
              <button className="btn" onClick={() => setTreino(null)}>Cancelar</button>
              <button className="btn gold" disabled={busy} onClick={criarTreino}>{busy ? "Abrindo…" : "Abrir mesa de treino"}</button>
            </div>
          </div>
        </div>
      )}
      {askOpen && (
        <div className="modal" onClick={() => setAskOpen(false)}>
          <div className="panel form" onClick={(e) => e.stopPropagation()}>
            <h3>Pedir fichas ao Master</h3>
            <label>Quantidade
              <input type="number" min={1} value={amount} onChange={(e) => setAmount(parseInt(e.target.value || "0", 10))} inputMode="numeric" />
            </label>
            <label>Recado (opcional)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={140} />
            </label>
            <div className="row">
              <button className="btn" onClick={() => setAskOpen(false)}>Cancelar</button>
              <button className="btn gold" onClick={askChips} disabled={!(amount > 0)}>Enviar pedido</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
