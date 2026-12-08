import { useEffect, useMemo, useState } from "react";
import { api, fmt, fmtDate } from "../lib/api";
import { PlayingCard } from "../components/Card";
import { getPrefs } from "../lib/prefs";

export function HistoryList({ go }: { go: (p: string) => void }) {
  const [hands, setHands] = useState<any[] | null>(null);
  useEffect(() => {
    sessionStorage.removeItem("rp_volta"); // veio do lobby: o replay volta para a lista
    api("/api/hands").then((r) => setHands(r.hands)).catch(() => setHands([]));
  }, []);
  return (
    <div className="screen">
      <header className="topbar"><button className="btn sm" onClick={() => go("/")}>‹ Lobby</button><b>Histórico de mãos</b><span /></header>
      {!hands && <div className="spinner" />}
      {hands?.length === 0 && <p className="muted">Você ainda não jogou nenhuma mão.</p>}
      <div className="list">
        {hands?.map((h) => <HandRow key={h.id} h={h} go={go} />)}
      </div>
    </div>
  );
}

/** Cartas que eu tive na mão: do servidor ou, para mãos antigas, guardadas neste aparelho. */
export function myCardsOf(h: { id: string; my_cards?: string | null }): string[] | null {
  try {
    const srv = h.my_cards ? (JSON.parse(h.my_cards) as string[]) : [];
    if (srv.length) return srv;
    return JSON.parse(localStorage.getItem(`rp_cards_${h.id}`) ?? "null");
  } catch { return null; }
}

export function HandRow({ h, go, showTable = true, last = false }: { h: any; go: (p: string) => void; showTable?: boolean; last?: boolean }) {
  const mine = myCardsOf(h);
  const board: string[] = (() => { try { return JSON.parse(h.board); } catch { return []; } })();
  return (
    <button className={`table-row hand-row ${last ? "last-hand" : ""}`} onClick={() => go(`/historico/${h.id}`)}>
      <div className="hand-row-main">
        <b>{last && <span className="gold-dot" />}{showTable ? `${h.table_name} · ` : ""}Mão #{h.hand_no}{last ? " · última" : ""}</b>
        <small>{fmtDate(h.ended_at)} · Pote {fmt(h.pot)}</small>
        <div className="hand-row-cards">
          <div className="mini-cards">{mine ? mine.map((c) => <PlayingCard key={c} card={c} size="sm" />) : <span className="muted small">—</span>}</div>
          <div className="mini-cards board-mini">{board.length ? board.map((c) => <PlayingCard key={c} card={c} size="sm" />) : <span className="muted small">sem flop</span>}</div>
        </div>
      </div>
      {h.my_net !== null && h.my_net !== undefined && <b className={h.my_net >= 0 ? "pos-net" : "neg-net"}>{h.my_net > 0 ? "+" : ""}{fmt(h.my_net)}</b>}
    </button>
  );
}

interface Step { text: string; board: string[]; stacks: Record<number, number>; bets: Record<number, number>; folded: Set<number>; pot: number }

export function HandReplay({ id, go }: { id: string; go: (p: string) => void }) {
  const [hand, setHand] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    api(`/api/hands/${id}`).then(setHand).catch((e) => setErr(e.message));
  }, [id]);

  const steps = useMemo<Step[]>(() => {
    if (!hand) return [];
    const s = hand.summary;
    const stacks: Record<number, number> = {};
    const bets: Record<number, number> = {};
    const folded = new Set<number>();
    const nick = (seat: number) => s.seats.find((x: any) => x.seat === seat)?.nickname ?? "?";
    for (const p of s.seats) { stacks[p.seat] = p.startStack; bets[p.seat] = 0; }
    let pot = 0;
    let street = "preflop";
    let board: string[] = [];
    const out: Step[] = [];
    const snap = (text: string) => out.push({ text, board: board.slice(), stacks: { ...stacks }, bets: { ...bets }, folded: new Set(folded), pot });
    snap(`Início · botão: ${nick(s.button)}`);
    const boardFor: Record<string, number> = { flop: 3, turn: 4, river: 5 };
    const names: Record<string, string> = { sb: "small blind", bb: "big blind", fold: "desiste", check: "passa", call: "paga", bet: "aposta", raise: "aumenta para", allin: "all-in" };
    for (const l of s.log) {
      if (l.street !== street) {
        for (const k in bets) bets[k] = 0;
        street = l.street;
        board = hand.board.slice(0, boardFor[street] ?? 0);
        snap(street.toUpperCase());
      }
      stacks[l.seat] -= l.added;
      bets[l.seat] = l.to;
      pot += l.added;
      if (l.type === "fold") folded.add(l.seat);
      snap(`${nick(l.seat)} ${names[l.type] ?? l.type}${l.added ? ` ${fmt(l.to)}` : ""}${l.auto ? " (auto)" : ""}`);
    }
    for (const k in bets) bets[k] = 0;
    board = hand.board.slice();
    if (s.returned) { stacks[s.returned.seat] += s.returned.amount; pot -= s.returned.amount; }
    snap(board.length ? "Cartas na mesa" : "Fim das apostas");
    for (const r of s.results) stacks[r.seat] += r.won;
    snap(s.results.filter((r: any) => r.won > 0).map((r: any) => `${r.nickname} leva ${fmt(r.won)}${r.handName ? ` com ${r.handName}` : ""}`).join(" · "));
    return out;
  }, [hand]);

  useEffect(() => {
    if (!playing) return;
    if (i >= steps.length - 1) return setPlaying(false);
    const t = setTimeout(() => setI((x) => x + 1), 900);
    return () => clearTimeout(t);
  }, [playing, i, steps.length]);

  if (err) return <div className="screen center"><p className="err">{err}</p><button className="btn" onClick={() => go("/historico")}>Voltar</button></div>;
  if (!hand || !steps.length) return <div className="screen center"><div className="spinner" /></div>;
  const s = hand.summary;
  const st = steps[Math.min(i, steps.length - 1)];
  const mineLocal = (() => { try { return JSON.parse(localStorage.getItem(`rp_cards_${hand.id}`) ?? "null"); } catch { return null; } })();
  const cardsFor = (seat: number): string[] | null => {
    const known = hand.cards.find((c: any) => c.seat === seat && c.cards.length);
    if (known) return known.cards;
    const mine = hand.cards.find((c: any) => c.seat === seat && c.mine);
    if (mine && mineLocal) return mineLocal;
    return null;
  };
  const isLast = i >= steps.length - 1;
  return (
    <div className={`screen replay felt-${getPrefs().feltTheme}`}>
      <header className="topbar">{(() => {
        // Aberto de dentro da mesa: volta direto para ela.
        const volta = sessionStorage.getItem("rp_volta");
        return volta
          ? <button className="btn sm gold" onClick={() => { sessionStorage.removeItem("rp_volta"); go(volta); }}>‹ Voltar à mesa</button>
          : <button className="btn sm" onClick={() => go("/historico")}>‹ Mãos</button>;
      })()}<b>{s.tableName} · #{hand.hand_no}</b><small>{fmt(s.smallBlind)}/{fmt(s.bigBlind)}</small></header>
      <div className="replay-board">
        {[0, 1, 2, 3, 4].map((k) => <div className="slot" key={k}>{st.board[k] && <PlayingCard card={st.board[k]} />}</div>)}
      </div>
      <p className="replay-pot">Pote {fmt(st.pot)}</p>
      <div className="list">
        {s.seats.map((p: any) => {
          const cards = cardsFor(p.seat);
          const res = s.results.find((r: any) => r.seat === p.seat);
          return (
            <div key={p.seat} className={`ledger-row ${st.folded.has(p.seat) ? "folded" : ""}`}>
              <div className="row">
                {s.button === p.seat && <span className="dealer-btn static">D</span>}
                <div className="mini-cards">{cards ? cards.map((c) => <PlayingCard key={c} card={c} size="sm" dim={st.folded.has(p.seat)} />) : <><PlayingCard hidden size="sm" /><PlayingCard hidden size="sm" /></>}</div>
                <div><b>{p.nickname}</b><small>{fmt(st.stacks[p.seat])}{st.bets[p.seat] ? ` · aposta ${fmt(st.bets[p.seat])}` : ""}</small></div>
              </div>
              {isLast && res && <b className={res.net >= 0 ? "pos-net" : "neg-net"}>{res.net > 0 ? "+" : ""}{fmt(res.net)}</b>}
            </div>
          );
        })}
      </div>
      <p className="step-text">{st.text}</p>
      <div className="row center-row">
        <button className="btn sm" onClick={() => setI(0)}>⏮</button>
        <button className="btn sm" onClick={() => setI((x) => Math.max(0, x - 1))}>◀</button>
        <button className="btn sm gold" onClick={() => { if (isLast) setI(0); setPlaying((p) => !p); }}>{playing ? "⏸" : "▶"}</button>
        <button className="btn sm" onClick={() => setI((x) => Math.min(steps.length - 1, x + 1))}>▶︎|</button>
        <button className="btn sm" onClick={() => setI(steps.length - 1)}>⏭</button>
      </div>
      <p className="muted small center-text">Passo {i + 1} de {steps.length}. Você sempre vê as suas cartas; as dos outros só se foram mostradas no showdown.</p>
    </div>
  );
}
