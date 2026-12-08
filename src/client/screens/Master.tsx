import { useCallback, useEffect, useState } from "react";
import { api, fmt, fmtDate } from "../lib/api";
import { splitPrize } from "../../engine/tournament";
import { Logo } from "../components/Card";

type Tab = "jogadores" | "convites" | "recargas" | "mesas" | "extrato" | "auditoria";

export function Master({ go }: { go: (p: string) => void }) {
  const [auth, setAuth] = useState<{ ok: boolean; mode: string; who: string | null; passaporte?: boolean } | null>(null);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("jogadores");

  const check = useCallback(() => api("/api/master/whoami").then(setAuth).catch(() => setAuth({ ok: false, mode: "none", who: null })), []);
  useEffect(() => {
    check();
  }, [check]);

  if (!auth) return <div className="screen center"><div className="spinner" /></div>;
  if (!auth.ok) {
    return (
      <div className="screen center">
        <Logo size={72} />
        <h2>Painel Master Supreme</h2>
        {auth.passaporte && (
          <div className="panel form">
            <button className="btn gold big" onClick={() => location.assign("/?passaporte=1&volta=" + encodeURIComponent("/master"))}>Entrar com o Passaporte Rahor</button>
            <p className="muted small">O Passaporte com nível Master abre o painel direto, sem senha.</p>
          </div>
        )}
        {auth.mode === "password" ? (
          <form className="panel form" onSubmit={async (e) => {
            e.preventDefault();
            try { await api("/api/master/login", { body: { password: pw } }); setErr(null); check(); } catch (x: any) { setErr(x.message); }
          }}>
            <label>Senha do Master<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
            {err && <p className="err">{err}</p>}
            <button className="btn gold">Entrar</button>
          </form>
        ) : auth.mode === "access" ? (
          <p className="muted">Acesso protegido pelo Cloudflare Access. Recarregue a página para autenticar.</p>
        ) : !auth.passaporte ? <p className="err">Painel não configurado. Veja o README.</p> : null}
        <button className="link" onClick={() => go("/")}>Voltar</button>
      </div>
    );
  }
  const tabs: [Tab, string][] = [["jogadores", "Jogadores"], ["convites", "Convites"], ["recargas", "Recargas"], ["mesas", "Mesas"], ["extrato", "Extrato"], ["auditoria", "Auditoria"]];
  return (
    <div className="screen master">
      <header className="topbar"><div className="who"><Logo size={32} /><div><b>Master Supreme</b><small>{auth.who}</small></div></div><button className="btn sm" onClick={() => go("/")}>Lobby</button></header>
      <div className="tabs scroll">{tabs.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "jogadores" && <Players />}
      {tab === "convites" && <Invites />}
      {tab === "recargas" && <Recharges />}
      {tab === "mesas" && <Tables />}
      {tab === "extrato" && <Ledger />}
      {tab === "auditoria" && <Audit />}
      <p className="fine">O Master não vê cartas fechadas de ninguém. Fichas sem valor monetário.</p>
    </div>
  );
}

function useLoad<T>(path: string, key: string): [T[], () => void, string | null] {
  const [rows, setRows] = useState<T[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api(path).then((r) => { setRows(r[key]); setErr(null); }).catch((e) => setErr(e.message)), [path, key]);
  useEffect(() => {
    load();
  }, [load]);
  return [rows, load, err];
}

function Players() {
  const [rows, load, err] = useLoad<any>("/api/master/players", "players");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); setMsg(ok); } catch (e: any) { setMsg(e.message); } finally { await load(); setBusy(false); }
  };
  /** Dar (+1) ou retirar (−1) fichas da carteira, sempre confirmando o nome e o saldo final. */
  const moverFichas = (p: any, sinal: 1 | -1) => {
    const quem = `${p.nickname}${p.arroba ? ` (@${p.arroba})` : ""}`;
    const v = prompt(sinal > 0 ? `Quantas fichas dar para ${quem}?\nCarteira hoje: ${fmt(p.wallet)}` : `Quantas fichas retirar da carteira de ${quem}?\nCarteira hoje: ${fmt(p.wallet)}`, sinal > 0 ? "1000" : "");
    const n = v ? parseInt(v.replace(/\D/g, ""), 10) : NaN;
    if (!(n > 0)) return;
    if (sinal < 0 && n > p.wallet) { setMsg(`${p.nickname} só tem ${fmt(p.wallet)} na carteira.`); return; }
    const depois = p.wallet + sinal * n;
    if (!confirm(`Confirmar: ${sinal > 0 ? "DAR" : "RETIRAR"} ${fmt(n)} fichas ${sinal > 0 ? "para" : "de"} ${quem}?\n\nCarteira: ${fmt(p.wallet)} → ${fmt(depois)}`)) return;
    const reason = sinal > 0 ? "Fichas do Master" : "Retirada do Master";
    run(() => api("/api/master/chips", { body: { playerId: p.id, nickname: p.nickname, amount: sinal * n, reason } }),
      `${sinal > 0 ? "+" : "−"}${fmt(n)} ${sinal > 0 ? "para" : "de"} ${quem}. Carteira agora: ${fmt(depois)}`);
  };
  return (
    <div className="list">
      {err && <p className="err">{err}</p>}
      {msg && <p className="ok" onClick={() => setMsg(null)}>{msg}</p>}
      {rows.map((p) => (
        <div key={p.id} className="panel player-card">
          <div className="row between">
            <div><b>{p.avatar} {p.nickname}</b>{p.arroba && <small>Passaporte @{p.arroba}</small>}<small className={`status ${p.status}`}>{{ pending: "aguardando aprovação", active: "ativo", removed: "removido" }[p.status as string]}</small>
              <small>18+: {{ declarado: "declarado no convite", nao_verificado: "não enviado", pendente: "aguardando conferência", verificado: `verificado (${p.idade_metodo === "receita" ? "Receita" : "Master"})`, recusado: "recusado" }[p.idade_status as string] ?? p.idade_status}{p.cpf_final ? ` · CPF final ${p.cpf_final}` : ""}</small>
              {p.idade_status === "pendente" && <small className="ok">Nome: {p.nome_completo} · Nascimento: {p.nascimento?.split("-").reverse().join("/")}</small>}
            </div>
            <div className="right"><small>Carteira</small><b>{fmt(p.wallet)}</b>{p.at_tables ? <small>+ {fmt(p.at_tables)} na mesa</small> : null}<small>Total: {fmt(p.wallet + p.at_tables)}</small></div>
          </div>
          <div className="row wrap">
            {p.status !== "active" && p.idade_status !== "nao_verificado" && p.idade_status !== "recusado" && <button className="btn sm gold" onClick={() => run(() => api(`/api/master/players/${p.id}/approve`, { body: {} }), `${p.nickname} aprovado`)}>{p.idade_status === "pendente" ? "Confirmar 18+ e aprovar" : "Aprovar"}</button>}
            {p.idade_status === "pendente" && <button className="btn sm" onClick={() => run(() => api(`/api/master/players/${p.id}/reject-age`, { body: {} }), "Verificação recusada")}>Recusar</button>}
            {p.status === "active" && <>
              <button className="btn sm gold" disabled={busy} onClick={() => moverFichas(p, +1)}>+ Fichas</button>
              <button className="btn sm" disabled={busy} onClick={() => moverFichas(p, -1)}>− Fichas</button>
              <button className="btn sm" onClick={() => {
                const pin = prompt(`Novo PIN para ${p.nickname} (4-6 números):`);
                if (pin) run(() => api(`/api/master/players/${p.id}/reset-pin`, { body: { pin } }), "PIN redefinido");
              }}>Redefinir PIN</button>
            </>}
            {p.status !== "removed" && <button className="btn sm danger" onClick={() => confirm(`Remover ${p.nickname}? Ele sai das mesas e perde o acesso.`) && run(() => api(`/api/master/players/${p.id}/remove`, { body: {} }), "Removido")}>Remover</button>}
          </div>
        </div>
      ))}
      {rows.length === 0 && !err && <p className="muted">Nenhum jogador ainda. Crie um convite.</p>}
    </div>
  );
}

function Invites() {
  const [rows, load] = useLoad<any>("/api/master/invites", "invites");
  const [maxUses, setMax] = useState(1);
  const [days, setDays] = useState(7);
  const [note, setNote] = useState("");
  const [last, setLast] = useState<string | null>(null);
  const link = (c: string) => `${location.origin}/?convite=${c}`;
  return (
    <div className="list">
      <form className="panel form" onSubmit={async (e) => {
        e.preventDefault();
        const r = await api<{ code: string }>("/api/master/invites", { body: { maxUses, days, note } });
        setLast(r.code); load();
      }}>
        <h3>Novo convite</h3>
        <div className="row">
          <label>Usos<input type="number" min={1} max={50} value={maxUses} onChange={(e) => setMax(+e.target.value)} /></label>
          <label>Validade (dias)<input type="number" min={1} max={90} value={days} onChange={(e) => setDays(+e.target.value)} /></label>
        </div>
        <label>Para quem (nota)<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} /></label>
        <button className="btn gold">Gerar convite</button>
        {last && (
          <div className="invite-out">
            <b className="code">{last}</b>
            <button type="button" className="btn sm" onClick={() => navigator.clipboard?.writeText(link(last))}>Copiar link</button>
            {"share" in navigator && <button type="button" className="btn sm" onClick={() => navigator.share({ title: "Rahor Poker", text: `Convite para o Rahor Poker: ${last}`, url: link(last) })}>Compartilhar</button>}
          </div>
        )}
      </form>
      {rows.map((i) => (
        <div key={i.code} className="ledger-row">
          <div><b className="code">{i.code}</b><small>{i.note || "—"} · {i.uses}/{i.max_uses} usos · até {fmtDate(i.expires_at)}{i.revoked ? " · revogado" : ""}</small></div>
          {!i.revoked && <button className="btn sm" onClick={async () => { await api(`/api/master/invites/${i.code}/revoke`, { body: {} }); load(); }}>Revogar</button>}
        </div>
      ))}
    </div>
  );
}

function Recharges() {
  const [rows, load] = useLoad<any>("/api/master/recharges", "requests");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="list">
      {msg && <p className="ok">{msg}</p>}
      {rows.length === 0 && <p className="muted">Nenhum pedido.</p>}
      {rows.map((r) => (
        <div key={r.id} className="ledger-row">
          <div><b>{r.nickname} pede {fmt(r.amount)}</b><small>{r.note || ""} · {fmtDate(r.created_at)} · {{ pending: "pendente", approved: "aprovado", denied: "negado" }[r.status as string]}</small></div>
          {r.status === "pending" && (
            <div className="row">
              <button className="btn sm gold" onClick={async () => {
                try { const x = await api(`/api/master/recharges/${r.id}/approve`, { body: {} }); setMsg(x.toTable ? `Aprovado. ${x.toTable} fichas caem na mesa entre mãos.` : "Aprovado na carteira."); } catch (e: any) { setMsg(e.message); }
                load();
              }}>Aprovar</button>
              <button className="btn sm" onClick={async () => { await api(`/api/master/recharges/${r.id}/deny`, { body: {} }); load(); }}>Negar</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Tables() {
  const [rows, load] = useLoad<any>("/api/master/tables", "tables");
  const [f, setF] = useState({ name: "Mesa Principal", smallBlind: 5, bigBlind: 10, maxSeats: 9, actionSeconds: 30, timeBankSeconds: 60, minBuyIn: 200, maxBuyIn: 1000, practice: false, bots: 3, fillBots: false, allowBots: false });
  const [tour, setTour] = useState({ on: false, buyIn: 10, startingStack: 1000, levelMinutes: 5, pcts: "60,20,10" });
  const pctList = tour.pcts.split(/[,; ]+/).filter(Boolean).map((x) => parseInt(x, 10));
  const exemplo = splitPrize(tour.buyIn, f.maxSeats, pctList.every(Number.isFinite) ? pctList : []);
  const [bank, setBank] = useState<{ wallet: number; atTables: number } | null>(null);
  const loadBank = () => api("/api/master/bots-bank").then(setBank).catch(() => {});
  useEffect(() => { loadBank(); }, []);
  const [err, setErr] = useState<string | null>(null);
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: parseInt(e.target.value || "0", 10) });
  return (
    <div className="list">
      <div className="panel form">
        <h3>🤖 Banca dos bots</h3>
        <p className="muted small">Os bots das salas valendo jogam com fichas desta banca. O que eles ganham volta para ela e o que perdem sai dela. Tudo aparece no extrato e na auditoria.</p>
        <p>Na banca: <b>{fmt(bank?.wallet ?? 0)}</b> · Com bots nas mesas: <b>{fmt(bank?.atTables ?? 0)}</b></p>
        <p className="small">🏦 Banca Rahor Poker (parte dos torneios): <b>{fmt((bank as any)?.house ?? 0)}</b> $PKR</p>
        <div className="row">
          <button type="button" className="btn sm gold" onClick={async () => {
            const v = prompt("Quantas fichas colocar na Banca dos bots?", "10000");
            const n = v ? parseInt(v, 10) : NaN;
            if (!Number.isFinite(n) || n <= 0) return;
            try { await api("/api/master/bots-bank", { body: { amount: n } }); loadBank(); } catch (x: any) { alert(x.message); }
          }}>+ Abastecer</button>
          <button type="button" className="btn sm" onClick={async () => {
            const v = prompt(`Quantas fichas retirar da banca? (tem ${bank?.wallet ?? 0})`, String(bank?.wallet ?? 0));
            const n = v ? parseInt(v, 10) : NaN;
            if (!Number.isFinite(n) || n <= 0) return;
            try { await api("/api/master/bots-bank", { body: { amount: -n } }); loadBank(); } catch (x: any) { alert(x.message); }
          }}>− Retirar</button>
        </div>
      </div>
      <form className="panel form" onSubmit={async (e) => {
        e.preventDefault();
        const payload = tour.on ? { ...f, practice: false, allowBots: false, tournament: { buyIn: tour.buyIn, startingStack: tour.startingStack, levelMinutes: tour.levelMinutes, pcts: pctList } } : f;
        try { await api("/api/master/tables", { body: payload }); setErr(null); load(); } catch (x: any) { setErr(x.message); }
      }}>
        <h3>Criar sala</h3>
        <div className="seg">
          {([["normal", "🃏 Normal"], ["torneio", "🏆 Torneio"], ["treino", "🤖 Treino"]] as const).map(([k, label]) => {
            const cur = tour.on ? "torneio" : f.practice ? "treino" : "normal";
            return (
              <button type="button" key={k} className={cur === k ? "on" : ""} onClick={() => {
                setTour({ ...tour, on: k === "torneio" });
                setF({ ...f, practice: k === "treino", allowBots: k === "normal" ? f.allowBots : false,
                  name: k === "torneio" && ["Mesa Principal", "Treino com Bots"].includes(f.name) ? "Torneio dos Amigos" : k === "treino" && ["Mesa Principal", "Torneio dos Amigos"].includes(f.name) ? "Treino com Bots" : k === "normal" && ["Torneio dos Amigos", "Treino com Bots"].includes(f.name) ? "Mesa Principal" : f.name });
              }}>{label}</button>
            );
          })}
        </div>
        <label>Nome<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="row">
          <label>Small blind<input type="number" value={f.smallBlind} onChange={num("smallBlind")} /></label>
          <label>Big blind<input type="number" value={f.bigBlind} onChange={num("bigBlind")} /></label>
          <label>Lugares<input type="number" min={2} max={9} value={f.maxSeats} onChange={num("maxSeats")} /></label>
        </div>
        <div className="row">
          <label>Buy-in mín.<input type="number" value={f.minBuyIn} onChange={num("minBuyIn")} /></label>
          <label>Buy-in máx.<input type="number" value={f.maxBuyIn} onChange={num("maxBuyIn")} /></label>
        </div>
        <div className="row">
          <label>Tempo (s)<input type="number" value={f.actionSeconds} onChange={num("actionSeconds")} /></label>
          <label>Banco de tempo (s)<input type="number" value={f.timeBankSeconds} onChange={num("timeBankSeconds")} /></label>
        </div>
        {tour.on && (
          <div className="tour-form">
            <div className="row">
              <label>Ticket ($PKR da carteira)<input type="number" min={1} value={tour.buyIn} onChange={(e) => setTour({ ...tour, buyIn: parseInt(e.target.value || "0", 10) })} /></label>
              <label>Fichas iniciais (PKR)<input type="number" min={1} value={tour.startingStack} onChange={(e) => setTour({ ...tour, startingStack: parseInt(e.target.value || "0", 10) })} /></label>
            </div>
            <div className="row">
              <label>Minutos por nível de blind<input type="number" min={1} max={60} value={tour.levelMinutes} onChange={(e) => setTour({ ...tour, levelMinutes: parseInt(e.target.value || "0", 10) })} /></label>
              <label>Premiação % (1º,2º,3º…)<input value={tour.pcts} onChange={(e) => setTour({ ...tour, pcts: e.target.value })} /></label>
            </div>
            <p className="muted small">
              Blinds começam em {f.smallBlind}/{f.bigBlind} e sobem a cada {tour.levelMinutes} min. Para sentar, cada jogador compra o ticket. Começa quando a mesa enche ou quando você clicar em "Iniciar torneio".
            </p>
            <p className="small tour-example">
              Exemplo com a mesa cheia ({f.maxSeats} jogadores): prêmio total <b>{fmt(exemplo.pool)}</b> $PKR ·{" "}
              {exemplo.prizes.map((p, i) => <span key={i}>{i + 1}º <b>{fmt(p)}</b> · </span>)}
              banca Rahor Poker <b>{fmt(exemplo.house)}</b>
            </p>
          </div>
        )}
        {!f.practice && !tour.on && (
          <label className="check"><input type="checkbox" checked={f.allowBots} onChange={(e) => setF({ ...f, allowBots: e.target.checked })} /> Permitir bots nesta sala valendo (fichas da Banca dos bots; você ou o dono põe e tira na mesa)</label>
        )}
        {!f.practice && f.allowBots && (
          <label className="check"><input type="checkbox" checked={f.fillBots} onChange={(e) => setF({ ...f, fillBots: e.target.checked })} /> Completar a sala com bots desde já (deixa sempre um lugar livre)</label>
        )}
        {f.practice && (
          <label className="check"><input type="checkbox" checked={f.fillBots} onChange={(e) => setF({ ...f, fillBots: e.target.checked })} /> Completar a mesa com bots (deixa sempre um lugar livre)</label>
        )}
        {f.practice && (
          <label>Bots ao abrir (o jogador pode pôr ou tirar bots na mesa)<input type="number" min={0} max={f.maxSeats - 1} value={f.bots} onChange={num("bots")} /></label>
        )}
        {err && <p className="err">{err}</p>}
        <button className="btn gold">Criar sala</button>
      </form>
      {rows.map((t) => (
        <div key={t.id} className="ledger-row">
          <div><b>{t.name}{t.tournament ? " · 🏆 torneio" : t.practice ? " · 🤖 treino" : t.allow_bots ? " · 🤖 bots permitidos" : ""}</b><small>{fmt(t.small_blind)}/{fmt(t.big_blind)} · {t.seated ?? 0}/{t.max_seats} sentados · mão #{t.handNo ?? 0} · {{ open: "aberta", paused: "pausada", closed: "encerrada" }[t.status as string]}</small>
            {t.players?.length ? <small>{t.players.join(", ")}</small> : null}</div>
          {t.status !== "closed" && (
            <div className="row">
              {t.tournament && t.tour?.status === "registering" && (
                <button className="btn sm gold" onClick={async () => { try { await api(`/api/master/tables/${t.id}/start`, { body: {} }); load(); } catch (x: any) { alert(x.message); } }}>Iniciar torneio ({t.tour.entrants} inscritos)</button>
              )}
              {t.status === "open"
                ? <button className="btn sm" onClick={async () => { await api(`/api/master/tables/${t.id}/pause`, { body: {} }); load(); }}>Pausar</button>
                : <button className="btn sm gold" onClick={async () => { await api(`/api/master/tables/${t.id}/resume`, { body: {} }); load(); }}>Retomar</button>}
              <button className="btn sm danger" onClick={async () => { if (confirm("Encerrar a sala? Todos voltam com as fichas para a carteira.")) { await api(`/api/master/tables/${t.id}/close`, { body: {} }); load(); } }}>Encerrar</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Ledger() {
  const [rows] = useLoad<any>("/api/master/ledger", "entries");
  return (
    <div className="list">
      {rows.map((l) => (
        <div key={l.id} className="ledger-row">
          <div><b>{l.nickname} · {l.kind}</b><small>{l.reason} · {l.account} · {fmtDate(l.created_at)} · por {l.created_by}</small></div>
          <b className={l.delta >= 0 ? "pos-net" : "neg-net"}>{l.delta > 0 ? "+" : ""}{fmt(l.delta)}</b>
        </div>
      ))}
    </div>
  );
}

function Audit() {
  const [a, setA] = useState<any>(null);
  useEffect(() => {
    api("/api/master/audit").then(setA);
  }, []);
  if (!a) return <div className="spinner" />;
  return (
    <div className="panel">
      <h3>{a.ok ? "✅ Fichas fecham" : "⚠️ Divergência encontrada"}</h3>
      <p>Dadas pelo Master: <b>{fmt(a.granted)}</b> · Retiradas: <b>{fmt(-a.revoked)}</b></p>
      <p>Nas carteiras: <b>{fmt(a.wallets)}</b> · Nas mesas: <b>{fmt(a.tables)}</b></p>
      <p>Movimentos internos (deve ser 0): <b>{a.internal}</b></p>
      {a.tableChecks.map((t: any) => <p key={t.id}>{t.ok ? "✅" : "⚠️"} {t.name}{t.ok ? "" : `: ${t.mismatches.length} divergência(s) (mão em andamento ou gravação pendente)`}</p>)}
    </div>
  );
}
