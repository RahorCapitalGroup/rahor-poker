import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResultView, SeatView, TableEvent, TableView } from "../../shared/protocol";
import { EMOJIS } from "../../shared/protocol";
import { PlayingCard } from "../components/Card";
import { HandRankings } from "../components/HandRankings";
import { describeHand } from "../lib/handHelp";
import { api, fmt } from "../lib/api";
import { canRecord, playVoice, startRecording, type Recording } from "../lib/recorder";
import type { ChatLine } from "../lib/useTable";
import { HandRow } from "./History";
import { setPrefs, usePrefs } from "../lib/prefs";
import { sfx, unlockAudio } from "../lib/sound";
import { useTable } from "../lib/useTable";
import { actionPhrase, say, STREET_PT } from "../lib/voice";
import type { Me } from "../App";

const ACTION_PT: Record<string, string> = { fold: "Desistiu", check: "Passou", call: "Pagou", bet: "Apostou", raise: "Aumentou", allin: "ALL-IN", sb: "Small blind", bb: "Big blind" };

/** Posição de cada lugar no oval, girando para que o meu fique embaixo. */
function seatPos(seat: number, max: number, mySeat: number | null, portrait: boolean) {
  const rel = (seat - (mySeat ?? 0) + max) % max;
  const angle = Math.PI / 2 + (rel / max) * Math.PI * 2;
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  if (!portrait) return { left: `${50 + 45 * c}%`, top: `${50 + 38 * sn}%` };
  // Retrato: lugares empurrados para as laterais (formato de "estádio"), deixando o centro livre para as cartas da mesa
  const x = Math.sign(c) * Math.abs(c) ** 0.55;
  const y = Math.sign(sn) * Math.abs(sn) ** 0.5;
  return { left: `${50 + 44 * x}%`, top: `${50 + 44 * y}%` };
}

export function Table({ tableId, me, go, refreshMe }: { tableId: string; me: Me; go: (p: string) => void; refreshMe: () => void }) {
  const prefs = usePrefs();
  const [log, setLog] = useState<LogItem[]>([]);
  const push = (it: LogItem) => setLog((l) => [...l.slice(-120), it]);
  const [flash, setFlash] = useState<Record<number, string>>({});
  const [winners, setWinners] = useState<Set<number>>(new Set());
  const [dealKey, setDealKey] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const viewRef = useRef<TableView | null>(null);
  const [drama, setDrama] = useState<"allin" | "showdown" | null>(null);
  const [showWin, setShowWin] = useState<{ results: ResultView[]; showdown: boolean } | null>(null);
  const winTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const onEvent = useCallback((e: TableEvent) => {
    const v = viewRef.current;
    switch (e.k) {
      case "hand_start":
        setDrama(null);
        setShowWin(null);
        setWinners(new Set());
        setFlash({});
        setDealKey((k) => k + 1);
        sfx.deal();
        push({ k: "hand", handNo: e.handNo });
        break;
      case "action": {
        const label = ACTION_PT[e.type] ?? e.type;
        setFlash((f) => ({ ...f, [e.seat]: e.type === "fold" || e.type === "check" ? label : `${label} ${fmt(e.to)}` }));
        setTimeout(() => setFlash((f) => { const n = { ...f }; delete n[e.seat]; return n; }), 1800);
        if (e.type === "fold") sfx.fold();
        else if (e.type === "check") sfx.check();
        else sfx.chip();
        if (e.type !== "sb" && e.type !== "bb") {
          const p = actionPhrase(e.nickname, e.type, e.to);
          if (p) say(p);
        }
        push({ k: "act", seat: e.seat, nickname: e.nickname, type: e.type, to: e.to, added: e.added, auto: e.auto });
        break;
      }
      case "reveal":
        setDrama(e.allIn ? "allin" : "showdown");
        sfx.drama();
        say(e.allIn ? "All-in! Mostrem as cartas." : "Showdown! Cartas na mesa.", true);
        push({ k: "info", text: e.allIn ? "🔥 ALL-IN! Cartas viradas, a mesa vai abrindo…" : "🃏 Showdown: cartas viradas." });
        break;
      case "street":
        if (v?.street === "showdown") sfx.heartbeat();
        sfx.deal();
        say(STREET_PT[e.street] ?? e.street);
        push({ k: "street", street: e.street, board: e.board, pot: v?.totalPot ?? 0 });
        break;
      case "results": {
        setDrama(null);
        if (e.results.some((r) => r.won > 0)) {
          setShowWin({ results: e.results, showdown: e.showdown });
          clearTimeout(winTimer.current);
          winTimer.current = setTimeout(() => setShowWin(null), e.showdown ? 5500 : 2600);
        }
        const w = e.results.filter((r) => r.won > 0);
        setWinners(new Set(w.map((r) => r.seat)));
        if (w.some((r) => r.seat === v?.you.seat)) sfx.win();
        for (const r of w) {
          say(`${r.nickname} leva ${r.won}${r.handName ? ` com ${r.handName}` : ""}`);
        }
        push({ k: "res", results: e.results, showdown: e.showdown, board: v?.board ?? [] });
        setTimeout(refreshMe, 1500);
        break;
      }
      case "info":
        push({ k: "info", text: e.text });
        setTimeout(refreshMe, 800); // sentou, saiu ou recarregou: a carteira mudou
        break;
    }
  }, [refreshMe]);

  // Carteira sempre em dia, mesmo se uma mensagem se perder
  useEffect(() => {
    const t = setInterval(refreshMe, 15_000);
    return () => clearInterval(t);
  }, [refreshMe]);

  const { view, connected, error, chat, send, fatal, serverOffset } = useTable(tableId, onEvent);
  viewRef.current = view;

  // Guarda as próprias cartas localmente para o histórico (o servidor só guarda as mostradas).
  useEffect(() => {
    if (!view || view.you.seat === null) return;
    const mine = view.seats[view.you.seat];
    if (mine?.cards && view.handNo) localStorage.setItem(`rp_cards_${view.tableId}-${view.handNo}`, JSON.stringify(mine.cards));
  }, [view]);

  // Aviso de vez
  const myTurn = !!view && view.toAct !== null && view.toAct === view.you.seat;
  useEffect(() => {
    if (myTurn) {
      sfx.turn();
      if (navigator.vibrate) navigator.vibrate(80);
    }
  }, [myTurn, view?.handNo]);

  const [portrait, setPortrait] = useState(() => innerHeight > innerWidth);
  useEffect(() => {
    const f = () => setPortrait(innerHeight > innerWidth);
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + serverOffset.current), 200);
    return () => clearInterval(t);
  }, [serverOffset]);

  // Áudios novos de outros jogadores tocam sozinhos se o som estiver ligado.
  const playedRef = useRef<string | null>(null);
  useEffect(() => {
    const last = chat[chat.length - 1];
    if (!last || last.id === playedRef.current) return;
    playedRef.current = last.id;
    if (last.voice && !last.old && last.playerId !== view?.you.playerId && prefs.sound) playVoice(last.voice);
  }, [chat, view?.you.playerId, prefs.sound]);

  if (fatal) return <div className="screen center"><p className="err">{fatal}</p><button className="btn" onClick={() => go("/")}>Voltar</button></div>;
  if (!view) return <div className="screen center"><div className="spinner" /><p className="muted">Conectando à mesa…</p></div>;

  const mySeat = view.you.seat;
  const me_ = mySeat !== null ? view.seats[mySeat] : null;
  const myHand = me_ && !me_.folded ? describeHand(me_.cards, view.board) : null;
  // Balão de chat sobre o lugar de quem falou (some depois de alguns segundos).
  const bubbles = new Map<string, ChatLine>();
  for (const c of chat) if (!(c as any).old && now - c.ts < (c.voice ? 7000 : 5000)) bubbles.set(c.playerId, c);
  const winnerCards = new Set((view.lastResults ?? []).filter((r) => r.won > 0).flatMap((r) => r.bestCards ?? []));

  return (
    <div className={`screen table-screen ${portrait ? "portrait" : "landscape"} ${portrait && view.maxSeats >= 7 ? "crowded" : ""}`} onClick={unlockAudio}>
      <header className="table-top">
        <button className="btn sm" onClick={() => go("/")}>‹ Lobby</button>
        <div className="table-title">
          <b>{view.name}{view.practice ? <span className="tag-treino">🤖 Treino</span> : null}</b>
          <small>Blinds {fmt(view.smallBlind)}/{fmt(view.bigBlind)} · Mão #{view.handNo}{view.status === "paused" ? " · PAUSADA" : ""}</small>
        </div>
        <div className="top-icons">
          <button className="icon help-btn" title="Classificação das mãos" onClick={() => setHelpOpen(true)}>?</button>
          <button className="icon" title="Som" onClick={() => setPrefs({ sound: !prefs.sound })}>{prefs.sound ? "🔊" : "🔇"}</button>
          <button className="icon" title="Narrador (voz que anuncia as jogadas)" onClick={() => setPrefs({ voice: !prefs.voice })}>{prefs.voice ? "🗣️" : "🤐"}</button>
          <span className={`dot ${connected ? "on" : ""}`} title={connected ? "Conectado" : "Reconectando"} />
        </div>
      </header>

      <div className="felt-wrap">
        <div className={`felt ${view.street === "showdown" ? "revealing" : ""}`}>
          {view.street === "showdown" && <div className={`drama-tag ${drama ?? ""}`}>{drama === "allin" ? "🔥 ALL-IN" : "SHOWDOWN"}</div>}
          <div className="felt-logo"><img src="/icon.svg" alt="" /><span>RAHOR POKER</span></div>
          <div className="board">
            {[0, 1, 2, 3, 4].map((i) => (
              <div className="slot" key={i}>
                {view.board[i] && <PlayingCard key={`${view.handNo}-${i}`} card={view.board[i]} size="md" highlight={winnerCards.has(view.board[i])} delay={i < 3 ? i * 260 : 0} />}
              </div>
            ))}
          </div>
          <div className="pot">
            {view.totalPot > 0 && <><span className="chip-ico" />Pote {fmt(view.totalPot)}</>}
            {view.pots.length > 1 && <small>{view.pots.map((p, i) => (i === 0 ? `Principal ${fmt(p)}` : `Paralelo ${fmt(p)}`)).join(" · ")}</small>}
          </div>
          {view.seats.map((s, i) => (
            <Seat
              key={i} i={i} s={s} view={view} pos={seatPos(i, view.maxSeats, mySeat, portrait)} now={now}
              flash={flash[i]} winner={winners.has(i)} dealKey={dealKey} winnerCards={winnerCards}
              bubble={s ? bubbles.get(s.playerId) : undefined}
              onSit={() => mySeat === null && openSit(i)}
            />
          ))}
        </div>
      </div>

      {showWin && (
        <div className="win-show" onClick={() => setShowWin(null)}>
          {showWin.results.filter((r) => r.won > 0).map((r) => {
            const hole = new Set(r.cards ?? []);
            return (
              <div key={r.seat} className="win-card">
                <div className="win-title">🏆 <b>{r.seat === view.you.seat ? "Você" : r.nickname}</b> leva <b>{fmt(r.won)}</b></div>
                {r.bestCards && (
                  <div className="win-cards">
                    {r.bestCards.map((c, k) => (
                      <span key={c} className={`wc ${hole.has(c) ? "from-hand" : ""}`}>
                        <PlayingCard card={c} size="md" highlight delay={250 + k * 180} />
                      </span>
                    ))}
                  </div>
                )}
                {r.handName && <div className="win-hand">{r.handName}</div>}
                {r.why && <div className="win-why">{r.why}</div>}
                {r.bestCards && r.cards && <small className="win-legend">▲ cartas da mão dele · as outras são da mesa</small>}
              </div>
            );
          })}
          {showWin.showdown && (
            <div className="win-losers">
              {showWin.results.filter((r) => r.won === 0 && r.cards).map((r) => (
                <span key={r.seat} className="loser">
                  {r.seat === view.you.seat ? "Você" : r.nickname}: <span className="mini-cards">{r.cards!.map((c) => <PlayingCard key={c} card={c} size="sm" />)}</span> {r.handName}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {error && <div className="toast err">{error}</div>}
      {view.lastResults && !view.toAct && (
        <div className="results-banner">
          {view.lastResults.filter((r) => r.won > 0).map((r) => (
            <span key={r.seat}>🏆 {r.nickname} leva {fmt(r.won)}{r.handName ? ` · ${r.handName}` : ""}{r.why ? ` (${r.why})` : ""}</span>
          ))}
          <small className="nets">
            {view.lastResults.filter((r) => r.net !== 0).map((r) => (
              <span key={r.seat} className={r.net > 0 ? "up" : "down"}>{r.nickname} {r.net > 0 ? "+" : "−"}{fmt(Math.abs(r.net))}</span>
            ))}
          </small>
        </div>
      )}

      {myHand && view.street !== "complete" && (
        <button className="my-hand" onClick={() => setHelpOpen(true)}>Sua mão: <b>{myHand.label}</b> <span>ver ranking ›</span></button>
      )}
      <ActionBar view={view} send={send} me={me_} />
      {helpOpen && <HandRankings current={myHand} onClose={() => setHelpOpen(false)} />}
      <BottomPanel view={view} send={send} chat={chat} log={log} meWallet={me.balance} go={go} />
    </div>
  );

  function openSit(seat: number) {
    if (view!.practice) {
      send({ t: "sit", seat, buyIn: view!.maxBuyIn });
      return;
    }
    const c = Math.min(view!.maxBuyIn, Math.max(view!.minBuyIn, Math.min(me.balance, view!.bigBlind * 100)));
    const v = prompt(`Buy-in (entre ${view!.minBuyIn} e ${view!.maxBuyIn}). Carteira: ${me.balance}`, String(c));
    if (!v) return;
    const n = parseInt(v, 10);
    if (Number.isFinite(n)) send({ t: "sit", seat, buyIn: n });
  }
}

function Seat({ i, s, view, pos, now, flash, winner, dealKey, winnerCards, onSit, bubble }: {
  i: number; s: SeatView | null; view: TableView; pos: { left: string; top: string }; now: number; flash?: string;
  winner: boolean; dealKey: number; winnerCards: Set<string>; onSit: () => void; bubble?: ChatLine;
}) {
  if (!s) {
    return (
      <div className="seat empty" style={pos}>
        {view.you.seat === null && view.status !== "closed" ? <button className="sit-btn" onClick={onSit}>Sentar</button> : <span className="muted small">Livre</span>}
      </div>
    );
  }
  const isTurn = view.toAct === i;
  const mine = view.you.seat === i;
  let pct = 0;
  let inBank = false;
  if (isTurn && view.turnEndsAt && view.bankEndsAt) {
    const total = view.actionSeconds * 1000;
    if (now < view.turnEndsAt) pct = Math.max(0, (view.turnEndsAt - now) / total);
    else {
      inBank = true;
      const bank = view.bankEndsAt - view.turnEndsAt;
      pct = bank > 0 ? Math.max(0, (view.bankEndsAt - now) / bank) : 0;
    }
  }
  const secs = isTurn && view.bankEndsAt ? Math.max(0, Math.ceil(((inBank ? view.bankEndsAt : view.turnEndsAt!) - now) / 1000)) : 0;
  return (
    <div className={`seat ${mine ? "mine" : ""} ${isTurn ? "turn" : ""} ${s.folded ? "folded" : ""} ${winner ? "winner" : ""} ${!s.connected ? "offline" : ""}`} style={pos}>
      <div className="cards" key={dealKey}>
        {s.hasCards && (s.cards
          ? s.cards.map((c, k) => <PlayingCard key={c} card={c} size={mine ? "md" : "sm"} delay={k * 120} highlight={winnerCards.has(c)} dim={s.folded} />)
          : [0, 1].map((k) => <PlayingCard key={k} hidden size="sm" delay={k * 120} dim={s.folded} />))}
      </div>
      {view.street === "showdown" && s.cards && !s.folded && (() => {
        const d = describeHand(s.cards, view.board);
        return d ? <span className="sd-hand" key={view.board.length}>{d.label}</span> : null;
      })()}
      <div className="plate">
        {isTurn && <svg className="timer" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" style={{ strokeDashoffset: `${100 - pct * 100}`, stroke: inBank ? "#e5533d" : "#D4AF37" }} pathLength={100} /></svg>}
        <div className="avatar">{s.avatar}</div>
        <div className="pinfo">
          <b>{s.nickname}</b>
          <small>{s.allIn ? "ALL-IN" : fmt(s.stack)}</small>
        </div>
        {isTurn && <span className={`secs ${inBank ? "bank" : ""}`}>{secs}</span>}
        {view.button === i && <span className="dealer-btn">D</span>}
      </div>
      {bubble && (
        <button key={bubble.id} className={`chat-bubble ${bubble.emoji ? "emoji" : ""}`} onClick={() => bubble.voice && playVoice(bubble.voice)}>
          {bubble.voice ? "🎤 ▶" : bubble.text}
        </button>
      )}
      {s.sittingOut && <span className="tag">ausente</span>}
      {!s.connected && <span className="tag">offline</span>}
      {s.leaving && <span className="tag">saindo</span>}
      {flash && <span className="flash">{flash}</span>}
      {s.bet > 0 && <div className="bet"><span className="chip-ico" />{fmt(s.bet)}</div>}
    </div>
  );
}

type Pre = { type: "fold" | "call" | "raise"; handNo: number; street: string | null; facing: number; to: number };

function ActionBar({ view, send, me }: { view: TableView; send: (m: any) => void; me: SeatView | null }) {
  const legal = view.you.legal;
  const [amount, setAmount] = useState(0);
  // Pré-escolha: marcada enquanto os outros jogam, validada quando chegar a vez.
  const [pre, setPre] = useState<Pre | null>(null);
  const [changed, setChanged] = useState<{ type: Pre["type"]; was: number } | null>(null);
  const doneRef = useRef<string>("");
  const maxBet = Math.max(0, ...view.seats.map((x) => (x?.inHand ? x.bet : 0)));
  const facing = me ? Math.max(0, maxBet - me.bet) : 0;
  const canPre = !!me && me.inHand && !me.folded && !me.allIn && view.toAct !== null && view.toAct !== view.you.seat && !legal;
  // Nova mão ou nova rua: a pré-escolha vale só para a rua em que foi marcada.
  useEffect(() => {
    if (pre && (pre.handNo !== view.handNo || pre.street !== view.street)) setPre(null);
    setChanged(null);
  }, [view.handNo, view.street]);
  // Chegou a vez: executa a pré-escolha se nada mudou; se a aposta subiu, pede confirmação.
  useEffect(() => {
    if (!legal || !pre || !me) return;
    const key = `${view.handNo}-${view.street}-${legal.currentBet}`;
    if (doneRef.current === key) return;
    doneRef.current = key;
    const p = pre;
    setPre(null);
    if (p.handNo !== view.handNo || p.street !== view.street) return;
    if (p.type === "fold") {
      if (legal.canCheck) send({ t: "action", type: "check" });
      else send({ t: "action", type: "fold" });
      return;
    }
    if (legal.callAmount > p.facing) {
      setChanged({ type: p.type, was: p.facing });
      sfx.check();
      return;
    }
    if (p.type === "call") {
      if (legal.canCheck) send({ t: "action", type: "check" });
      else send({ t: "action", type: legal.callAmount >= me.stack ? "allin" : "call" });
      return;
    }
    if (legal.canBet || legal.canRaise) {
      const to = Math.max(legal.minTo, Math.min(legal.maxTo, p.to));
      if (to >= legal.maxTo) send({ t: "action", type: "allin" });
      else send({ t: "action", type: legal.canBet ? "bet" : "raise", amount: to });
    } else send({ t: "action", type: legal.canCheck ? "check" : "call" });
  }, [legal?.seat, legal?.currentBet, view.handNo, view.street]);
  useEffect(() => {
    if (!legal) setChanged(null);
  }, [!!legal]);
  useEffect(() => {
    if (legal) setAmount(legal.minTo);
  }, [legal?.minTo, legal?.seat, view.handNo, view.street]);
  const presets = useMemo(() => {
    if (!legal) return [];
    const pot = view.totalPot + legal.callAmount;
    const clamp = (x: number) => Math.max(legal.minTo, Math.min(legal.maxTo, Math.floor(x)));
    return [
      { label: "½ pote", to: clamp(legal.currentBet + pot / 2) },
      { label: "Pote", to: clamp(legal.currentBet + pot) },
      { label: "All-in", to: legal.maxTo },
    ];
  }, [legal, view.totalPot]);

  if (!me) return <div className="action-bar idle"><span className="muted">Toque em “Sentar” num lugar livre para jogar.</span></div>;
  if (!legal && canPre) {
    const choose = (type: Pre["type"]) => {
      unlockAudio();
      if (pre?.type === type) return setPre(null);
      const minRaiseTo = Math.max(maxBet + view.bigBlind, maxBet * 2);
      setPre({ type, handNo: view.handNo, street: view.street, facing, to: Math.min(me!.stack + me!.bet, minRaiseTo) });
    };
    const mark = (t: Pre["type"]) => (pre?.type === t ? <span className="pre-check">✓</span> : null);
    const raiseTo = Math.min(me!.stack + me!.bet, Math.max(maxBet + view.bigBlind, maxBet * 2));
    return (
      <div className="action-bar pre">
        <small className="muted pre-hint">{pre ? "Escolha marcada ✓: vale quando chegar a sua vez (toque de novo para desmarcar)." : "Enquanto os outros jogam, já pode marcar sua jogada:"}</small>
        <div className="btn-row">
          <button className={`btn act fold ${pre?.type === "fold" ? "picked" : ""}`} onClick={() => choose("fold")}>{mark("fold")}{facing ? "Desistir" : "Passar/Desistir"}</button>
          <button className={`btn act ${pre?.type === "call" ? "picked" : ""}`} onClick={() => choose("call")}>{mark("call")}{facing ? (facing >= me!.stack ? `All-in ${fmt(me!.stack)}` : `Pagar ${fmt(facing)}`) : "Passar"}</button>
          {me!.stack > facing && (
            <button className={`btn act gold ${pre?.type === "raise" ? "picked" : ""}`} onClick={() => choose("raise")}>{mark("raise")}{raiseTo >= me!.stack + me!.bet ? "All-in" : `${maxBet ? "Aumentar p/" : "Apostar"} ${fmt(raiseTo)}`}</button>
          )}
        </div>
      </div>
    );
  }
  if (!legal) {
    return (
      <div className="action-bar idle">
        <span className="muted">{me.stack === 0 && !me.inHand ? "Sem fichas na mesa." : view.toAct !== null ? "Aguardando…" : view.status === "paused" ? "Mesa pausada" : "Próxima mão em instantes"}</span>
      </div>
    );
  }
  const canInc = legal.canBet || legal.canRaise;
  const act = (type: string, amt?: number) => {
    unlockAudio();
    if (type === "raise" && amt === legal.maxTo) send({ t: "action", type: "allin" });
    else send({ t: "action", type, amount: amt });
  };
  return (
    <div className={`action-bar ${changed ? "changed" : ""}`}>
      {changed && (
        <div className="second-chance">
          ⚠️ A aposta subiu: antes eram {fmt(changed.was)}, agora são <b>{fmt(legal.callAmount)}</b> para pagar.
          {changed.type === "call" ? " Ainda quer pagar e continuar?" : " Ainda quer aumentar?"} Confirme abaixo.
        </div>
      )}
      {canInc && (
        <div className="raise-row">
          {presets.map((p) => <button key={p.label} className="btn sm" onClick={() => setAmount(p.to)}>{p.label}</button>)}
          <input type="range" min={legal.minTo} max={legal.maxTo} step={Math.max(1, view.smallBlind)} value={amount} onChange={(e) => setAmount(parseInt(e.target.value, 10))} />
          <input className="amt" type="number" inputMode="numeric" value={amount} min={legal.minTo} max={legal.maxTo} onChange={(e) => setAmount(parseInt(e.target.value || "0", 10))} />
        </div>
      )}
      <div className="btn-row">
        <button className="btn act fold" onClick={() => {
          // Desistir quando dá para passar de graça quase sempre é engano: confirma antes
          if (legal.canCheck && !confirm("Ninguém apostou: você pode PASSAR sem pagar nada. Desistir mesmo assim?")) return;
          act("fold");
        }}>Desistir</button>
        {legal.canCheck
          ? <button className="btn act" onClick={() => act("check")}>Passar</button>
          : <button className={`btn act ${changed?.type === "call" ? "picked" : ""}`} onClick={() => act(legal.callAmount >= me.stack ? "allin" : "call")}>{legal.callAmount >= me.stack ? `All-in ${fmt(me.stack)}` : `Pagar ${fmt(legal.callAmount)}`}</button>}
        {canInc && (
          <button className="btn act gold" onClick={() => act(legal.canBet ? "bet" : "raise", Math.max(legal.minTo, Math.min(legal.maxTo, amount)))}>
            {amount >= legal.maxTo ? `All-in ${fmt(legal.maxTo)}` : `${legal.canBet ? "Apostar" : "Aumentar p/"} ${fmt(amount)}`}
          </button>
        )}
      </div>
    </div>
  );
}

type LogItem =
  | { k: "hand"; handNo: number }
  | { k: "street"; street: string; board: string[]; pot: number }
  | { k: "act"; seat: number; nickname: string; type: string; to: number; added: number; auto?: boolean }
  | { k: "res"; results: ResultView[]; showdown: boolean; board: string[] }
  | { k: "info"; text: string };

const Mini = ({ cards, hl }: { cards: string[]; hl?: Set<string> }) => (
  <span className="mini-cards">{cards.map((c) => <PlayingCard key={c} card={c} size="sm" highlight={hl?.has(c)} />)}</span>
);

/** Jogadas: linha do tempo com cartas da mesa, ações e as cartas mostradas no showdown. */
function PlayLog({ log, view }: { log: LogItem[]; view: TableView }) {
  const myCards = (handNo: number): string[] | null => {
    try { return JSON.parse(localStorage.getItem(`rp_cards_${view.tableId}-${handNo}`) ?? "null"); } catch { return null; }
  };
  return (
    <div className="playlog">
      {log.map((it, i) => {
        switch (it.k) {
          case "hand": {
            const mine = myCards(it.handNo);
            return (
              <div key={i} className="pl-hand">
                <span>Mão #{it.handNo}</span>
                {mine && <span className="pl-mine">suas cartas <Mini cards={mine} /></span>}
              </div>
            );
          }
          case "street":
            return (
              <div key={i} className="pl-street">
                <b>{STREET_PT[it.street] ?? it.street}</b>
                <Mini cards={it.board} />
              </div>
            );
          case "act": {
            const label = ACTION_PT[it.type] ?? it.type;
            const me = it.seat === view.you.seat;
            return (
              <div key={i} className={`pl-act t-${it.type} ${me ? "me" : ""}`}>
                <span className="pl-who">{me ? "Você" : it.nickname}</span>
                <span className="pl-tag">{label}</span>
                {it.added > 0 && <span className="pl-amt">{fmt(it.to)}</span>}
                {it.auto && <small className="muted">auto</small>}
              </div>
            );
          }
          case "res": {
            const hl = new Set(it.results.filter((r) => r.won > 0).flatMap((r) => r.bestCards ?? []));
            const rows = it.results.filter((r) => r.won > 0 || r.cards || r.net !== 0);
            return (
              <div key={i} className="pl-res">
                {it.board.length > 0 && <div className="pl-street"><b>Mesa</b><Mini cards={it.board} hl={hl} /></div>}
                {rows.map((r) => (
                  <div key={r.seat} className={`pl-row ${r.won > 0 ? "win" : ""}`}>
                    <span className="pl-who">{r.won > 0 ? "🏆 " : ""}{r.seat === view.you.seat ? "Você" : r.nickname}</span>
                    {r.cards ? <Mini cards={r.cards} hl={hl} /> : <small className="muted">{it.showdown ? "não mostrou" : "—"}</small>}
                    <span className="pl-hn">{r.handName ?? ""}{r.why ? ` · ${r.why}` : ""}</span>
                    <b className={r.net >= 0 ? "pos-net" : "neg-net"}>{r.net > 0 ? "+" : r.net < 0 ? "−" : ""}{fmt(Math.abs(r.net))}</b>
                  </div>
                ))}
              </div>
            );
          }
          default:
            return <div key={i} className="pl-info">{it.text}</div>;
        }
      })}
    </div>
  );
}

function BottomPanel({ view, send, chat, log, meWallet, go }: {
  view: TableView; send: (m: any) => void; chat: (ChatLine & { old?: boolean })[]; log: LogItem[]; meWallet: number; go: (p: string) => void;
}) {
  const [tab, setTab] = useState<"chat" | "log" | "mesa" | null>(null);
  const [text, setText] = useState("");
  const [seenTs, setSeenTs] = useState(0);
  const [prev, setPrev] = useState<any[] | null>(null);
  const [rec, setRec] = useState<{ r: Recording; started: number } | null>(null);
  const [recErr, setRecErr] = useState<string | null>(null);
  const [, tick] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);
  const myId = view.you.playerId;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat, log, tab]);
  // Chat aberto: tudo lido.
  useEffect(() => {
    if (tab === "chat" && chat.length) setSeenTs(chat[chat.length - 1].ts);
  }, [tab, chat]);
  // Mãos anteriores desta mesa (com as suas cartas).
  useEffect(() => {
    if (tab !== "log" || view.practice) return;
    api(`/api/hands?table=${encodeURIComponent(view.tableId)}`).then((r) => setPrev(r.hands)).catch(() => setPrev([]));
  }, [tab, view.tableId, view.practice, view.lastResults ? view.handNo : -1]);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [rec]);
  const unread = tab === "chat" ? 0 : chat.filter((c) => c.ts > seenTs && !c.old && c.playerId !== myId).length;
  const mine = view.you.seat !== null ? view.seats[view.you.seat] : null;
  const lastChat = chat[chat.length - 1];

  async function toggleRec() {
    setRecErr(null);
    if (rec) return rec.r.stop();
    try {
      const r = await startRecording(
        (data, ms) => { setRec(null); send({ t: "voice", data, ms }); },
        (msg) => { setRec(null); setRecErr(msg); },
      );
      setRec({ r, started: Date.now() });
    } catch {
      setRecErr("Permita o microfone no navegador para mandar áudio.");
    }
  }
  return (
    <div className="bottom-panel">
      <div className="tabs small">
        <button className={tab === "chat" ? "on" : ""} onClick={() => setTab(tab === "chat" ? null : "chat")}>💬 Chat{unread > 0 && <span className="badge">{unread}</span>}</button>
        <button className={tab === "log" ? "on" : ""} onClick={() => setTab(tab === "log" ? null : "log")}>📜 Jogadas</button>
        <button className={tab === "mesa" ? "on" : ""} onClick={() => setTab(tab === "mesa" ? null : "mesa")}>⚙️ Lugar</button>
      </div>
      {!tab && lastChat && !lastChat.old && Date.now() - lastChat.ts < 6000 && <div className="chat-peek" onClick={() => setTab("chat")}>{lastChat.avatar} <b>{lastChat.nickname}</b>: {lastChat.text}</div>}
      {tab === "chat" && (
        <div className="drawer">
          <div className="lines">
            {chat.map((c) => (
              <div key={c.id} className={`chat-line ${c.emoji ? "emoji-line" : ""} ${c.playerId === myId ? "mine" : ""} ${c.ts > seenTs && c.playerId !== myId ? "new" : ""}`}>
                <span className="chat-who">{c.avatar} <b>{c.playerId === myId ? "Você" : c.nickname}</b></span>
                {c.voice
                  ? <button className="voice-btn" onClick={() => playVoice(c.voice!)}>▶ Áudio {Math.round((c.voiceMs ?? 0) / 1000)}s</button>
                  : <span className="chat-text">{c.text}</span>}
                <small className="chat-time">{new Date(c.ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</small>
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <div className="emojis">{EMOJIS.map((e) => <button key={e} onClick={() => send({ t: "emoji", emoji: e })}>{e}</button>)}</div>
          <form className="chat-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send({ t: "chat", text }); setText(""); }}>
            {rec
              ? <span className="rec-live">● Gravando {Math.floor((Date.now() - rec.started) / 1000)}s / 15s</span>
              : <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder="Mensagem" />}
            {canRecord() && (
              <button type="button" className={`btn sm mic ${rec ? "on" : ""}`} title={rec ? "Parar e enviar" : "Gravar áudio"} onClick={toggleRec}>{rec ? "⏹ Enviar" : "🎤"}</button>
            )}
            {rec
              ? <button type="button" className="btn sm" onClick={() => { rec.r.cancel(); setRec(null); }}>✕</button>
              : <button className="btn sm gold">Enviar</button>}
          </form>
          {recErr && <small className="err">{recErr}</small>}
        </div>
      )}
      {tab === "log" && (
        <div className="drawer">
          <div className="lines">
            {log.length ? <PlayLog log={log} view={view} /> : <small className="muted">As jogadas desta sessão aparecem aqui.</small>}
            {!view.practice && (
              <div className="prev-hands">
                <b className="small">Mãos anteriores desta mesa</b>
                {!prev && <small className="muted">Carregando…</small>}
                {prev?.length === 0 && <small className="muted">Nenhuma mão terminada ainda.</small>}
                {prev?.slice(0, 20).map((h) => <HandRow key={h.id} h={h} go={go} showTable={false} />)}
              </div>
            )}
            <div ref={endRef} />
          </div>
        </div>
      )}
      {tab === "mesa" && (
        <div className="drawer seat-opts">
          {mine && view.practice ? (
            <>
              <p className="muted small">Mesa de treino: {fmt(mine.stack)} fichas de brincadeira. Nada aqui mexe na sua carteira.</p>
              <div className="row wrap">
                <button className={`btn sm ${view.fillBots ? "gold" : ""}`} onClick={() => send({ t: "bot", op: "fill", value: !view.fillBots })}>{view.fillBots ? "✓ Completar com bots" : "Completar com bots"}</button>
                <button className="btn sm" onClick={() => send({ t: "bot", op: "add" })}>+ Bot</button>
                <button className="btn sm" onClick={() => send({ t: "bot", op: "remove" })}>− Bot</button>
                <button className="btn sm" disabled={mine.stack + view.you.pendingTopup >= view.maxBuyIn} onClick={() => send({ t: "topup", amount: view.maxBuyIn - mine.stack - view.you.pendingTopup })}>Recarregar fichas</button>
                <button className="btn sm" onClick={() => send({ t: "sitout", value: !mine.sittingOut })}>{mine.sittingOut ? "Voltar a jogar" : "Ficar ausente"}</button>
                <button className="btn sm danger" onClick={() => send({ t: "leave" })}>Sair da mesa</button>
              </div>
            </>
          ) : mine ? (
            <>
              <p className="muted small">Na mesa agora: <b>{fmt(mine.stack)}</b> · Carteira: <b>{fmt(meWallet)}</b> · Total: <b>{fmt(meWallet + mine.stack)}</b>{view.you.pendingTopup ? ` · Recarga na próxima mão: ${fmt(view.you.pendingTopup)}` : ""}{view.you.pendingCashout ? ` · Para a carteira ao fim da mão: ${fmt(view.you.pendingCashout)}` : ""}</p>
              <div className="row wrap">
                <button className="btn sm" onClick={() => {
                  const v = prompt(`Adicionar fichas da carteira (máx. na mesa ${view.maxBuyIn})`, String(view.minBuyIn));
                  const n = v ? parseInt(v, 10) : NaN;
                  if (Number.isFinite(n)) send({ t: "topup", amount: n });
                }}>+ Fichas da carteira</button>
                <button className="btn sm" disabled={mine.stack - view.you.pendingCashout <= 0} onClick={() => {
                  const disp = mine.stack - view.you.pendingCashout;
                  const v = prompt(`Guardar fichas na carteira (você tem ${disp} na mesa). Você continua sentado com o resto.`, String(disp));
                  const n = v ? parseInt(v, 10) : NaN;
                  if (Number.isFinite(n) && n > 0 && confirm(`Guardar ${n} fichas na carteira?${view.street && mine.inHand ? " Acontece ao fim desta mão." : ""}`)) send({ t: "cashout", amount: n });
                }}>− Guardar na carteira</button>
                <button className="btn sm" onClick={() => send({ t: "sitout", value: !mine.sittingOut })}>{mine.sittingOut ? "Voltar a jogar" : "Ficar ausente"}</button>
                <button className="btn sm danger" onClick={() => confirm("Sair da mesa? As fichas voltam para a carteira ao fim da mão.") && send({ t: "leave" })}>Sair da mesa</button>
              </div>
            </>
          ) : <p className="muted small">Você está assistindo. Escolha um lugar livre para sentar.</p>}
        </div>
      )}
    </div>
  );
}
