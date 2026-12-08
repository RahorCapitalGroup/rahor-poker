import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Logo } from "../components/Card";
import { unlockAudio } from "../lib/sound";

export function Login({ onLogged }: { onLogged: () => void }) {
  const [mode, setMode] = useState<"login" | "register">(() => (new URLSearchParams(location.search).get("convite") ? "register" : "login"));
  const [nickname, setNick] = useState("");
  const [pin, setPin] = useState("");
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get("convite") ?? "");
  const [avatar, setAvatar] = useState("♠");
  const [avatars, setAvatars] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [maior, setMaior] = useState(false);
  const [cfg, setCfg] = useState<{ passaporte: boolean; origem: string } | null>(null);
  const [idadeEtapa, setIdadeEtapa] = useState<"idade" | "aguardando" | null>(null);
  const [semArroba, setSemArroba] = useState(false);
  const [showPin, setShowPin] = useState(() => !!new URLSearchParams(location.search).get("convite"));

  useEffect(() => {
    api<{ avatars: string[] }>("/api/avatars").then((r) => setAvatars(r.avatars)).catch(() => {});
    api("/api/auth/config").then((c) => {
      setCfg(c);
      if (c.passaporte && new URLSearchParams(location.search).get("passaporte") === "1") entrarPassaporte(c);
    }).catch(() => setCfg({ passaporte: false, origem: "" }));
  }, []);

  const volta = (() => {
    const v = new URLSearchParams(location.search).get("volta") ?? "";
    return /^\/[a-z0-9/_-]*$/i.test(v) ? v : "";
  })();
  const voltar = () => location.origin + "/?passaporte=1" + (volta ? "&volta=" + encodeURIComponent(volta) : "");
  const origemPass = () => cfg?.origem || "https://rahorgroup.com";
  const naoAtivo = () => {
    setMsg({ ok: false, text: "O login pelo Passaporte está sendo ativado. Enquanto isso, entre com convite e PIN." });
    setShowPin(true);
  };

  /** Painel do Passaporte direto em "Meus produtos"; depois de salvar o @, o painel devolve para cá e o login continua sozinho. */
  function escolherArroba() {
    location.href = `${origemPass()}/conta/painel.html?volta=${encodeURIComponent(voltar())}#produtos`;
  }

  function criarPassaporte() {
    location.href = `${origemPass()}/conta/cadastro.html?next=${encodeURIComponent(voltar())}`;
  }

  async function entrarPassaporte(c = cfg!) {
    unlockAudio();
    if (!c?.passaporte) return naoAtivo();
    setBusy(true);
    setMsg(null);
    let r: Response;
    try {
      r = await fetch(`${c.origem}/api/passaporte/poker-ticket`, { credentials: "include" });
    } catch {
      setBusy(false);
      setMsg({ ok: false, text: "Não consegui falar com o Passaporte agora. Confira a internet e toque de novo." });
      return;
    }
    try {
      if (r.status === 401) {
        location.href = `${c.origem}/conta/entrar.html?next=${encodeURIComponent(voltar())}`;
        return;
      }
      if (r.status === 404) throw new Error("O Passaporte não respondeu. Tente de novo em instantes.");
      const d: any = await r.json();
      if (!r.ok && d.error === "sem_arroba") {
        setSemArroba(true);
        return;
      }
      if (!r.ok) throw new Error("O Passaporte não liberou o acesso agora.");
      const res = await api("/api/auth/passaporte", { body: { ticket: d.ticket } });
      history.replaceState(null, "", "/");
      if (res.ok && volta) location.assign(volta);
      else if (res.ok) onLogged();
      else setIdadeEtapa(res.etapa === "aguardando" || res.idade === "pendente" ? "aguardando" : "idade");
    } catch (err: any) {
      setMsg({ ok: false, text: err.message ?? "Não foi possível falar com o Passaporte." });
    } finally {
      setBusy(false);
    }
  }

  if (idadeEtapa) return <Idade etapa={idadeEtapa} onDone={onLogged} onWait={() => setIdadeEtapa("aguardando")} />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudio();
    setBusy(true);
    setMsg(null);
    try {
      if (mode === "login") {
        await api("/api/auth/login", { body: { nickname, pin } });
        onLogged();
      } else {
        const r = await api<{ message: string }>("/api/auth/register", { body: { code, nickname, pin, avatar, maior } });
        setMsg({ ok: true, text: r.message });
        setMode("login");
      }
    } catch (err: any) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen center login">
      {semArroba && (
        <div className="modal" onClick={() => setSemArroba(false)}>
          <div className="panel form arroba-pop" role="dialog" aria-label="Escolha o seu @" onClick={(e) => e.stopPropagation()}>
            <Logo size={56} />
            <h2>Falta só o seu @</h2>
            <p className="muted">Na mesa você aparece pelo seu @ do Passaporte Rahor. Escolha o seu agora em <b>Meus produtos</b>: leva menos de um minuto, e você volta direto para jogar.</p>
            <button className="btn gold big" onClick={escolherArroba} autoFocus>Escolher meu @</button>
            <button className="link" onClick={() => setSemArroba(false)}>Agora não</button>
          </div>
        </div>
      )}
      <div className="brand">
        <Logo size={96} />
        <h1>Rahor <span>Poker</span></h1>
        <p className="muted">Clube privado de Texas Hold'em</p>
      </div>
      {cfg && (
        <div className="panel form">
          <button className="btn gold big" onClick={() => entrarPassaporte()} disabled={busy}>{busy ? "…" : "Entrar com o Passaporte Rahor"}</button>
          <button className="btn" onClick={criarPassaporte} disabled={busy}>Criar meu Passaporte grátis</button>
          <p className="muted small">Um login para todo o ecossistema Rahor. Ainda não tem conta? Crie o Passaporte e você volta direto para a mesa. Na primeira vez, confirmamos que você tem 18 anos ou mais.</p>
          {msg && !showPin && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
          {!showPin && <button className="link" onClick={() => setShowPin(true)}>Tenho convite e PIN</button>}
        </div>
      )}
      {(!cfg || showPin) && <form className="panel form" onSubmit={submit}>
        <div className="tabs">
          <button type="button" className={mode === "login" ? "on" : ""} onClick={() => setMode("login")}>Entrar</button>
          <button type="button" className={mode === "register" ? "on" : ""} onClick={() => setMode("register")}>Tenho convite</button>
        </div>
        {mode === "register" && (
          <label>Código de convite
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Ex.: K7QW2M9P" autoCapitalize="characters" required />
          </label>
        )}
        <label>Apelido
          <input value={nickname} onChange={(e) => setNick(e.target.value)} placeholder="Como te chamam na mesa" autoComplete="username" required minLength={2} maxLength={16} />
        </label>
        <label>PIN (4 a 6 números)
          <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} type="password" inputMode="numeric" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={4} maxLength={6} />
        </label>
        {mode === "register" && (
          <div className="avatars">
            {avatars.map((a) => (
              <button type="button" key={a} className={a === avatar ? "on" : ""} onClick={() => setAvatar(a)}>{a}</button>
            ))}
          </div>
        )}
        {mode === "register" && (
          <label className="check"><input type="checkbox" checked={maior} onChange={(e) => setMaior(e.target.checked)} required /> Declaro que tenho 18 anos ou mais</label>
        )}
        {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
        <button className="btn gold" disabled={busy}>{busy ? "…" : mode === "login" ? "Entrar" : "Pedir entrada"}</button>
      </form>}
      <p className="fine">Somente maiores de 18 anos. Fichas de jogo, sem valor em dinheiro: não há compra, saque nem prêmio.</p>
    </div>
  );
}

function mascaraCpf(v: string) {
  const d = v.replace(/\D/g, "").slice(0, 11);
  return d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/(\d{3})\.(\d{3})\.(\d{3})(\d)/, "$1.$2.$3-$4");
}

function Idade({ etapa, onDone, onWait }: { etapa: "idade" | "aguardando"; onDone: () => void; onWait: () => void }) {
  const [nome, setNome] = useState("");
  const [cpf, setCpf] = useState("");
  const [nasc, setNasc] = useState("");
  const [declaro, setDeclaro] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<{ arroba: string; consultaOficial: boolean } | null>(null);
  useEffect(() => {
    api("/api/idade").then(setInfo).catch(() => {});
  }, []);
  if (etapa === "aguardando") {
    return (
      <div className="screen center">
        <Logo size={72} />
        <h2>Quase lá{info?.arroba ? `, @${info.arroba}` : ""}!</h2>
        <p className="muted">Seus dados foram enviados. O Master Supreme confere a sua maioridade e libera o acesso.</p>
        <button className="btn" onClick={() => location.assign("/?passaporte=1")}>Já fui liberado</button>
      </div>
    );
  }
  return (
    <div className="screen center">
      <Logo size={64} />
      <h2>Confirme que você tem 18+</h2>
      {info?.arroba && <p className="muted">Passaporte: <b>@{info.arroba}</b></p>}
      <form className="panel form" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        try {
          const r = await api("/api/idade", { body: { nome, cpf, nascimento: nasc, declaro } });
          if (r.ok) onDone();
          else onWait();
        } catch (x: any) {
          setErr(x.message);
        } finally {
          setBusy(false);
        }
      }}>
        <label>Nome completo<input value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" required /></label>
        <label>CPF<input value={cpf} onChange={(e) => setCpf(mascaraCpf(e.target.value))} inputMode="numeric" placeholder="000.000.000-00" required /></label>
        <label>Data de nascimento<input type="date" value={nasc} onChange={(e) => setNasc(e.target.value)} required /></label>
        <label className="check"><input type="checkbox" checked={declaro} onChange={(e) => setDeclaro(e.target.checked)} /> Declaro que as informações são verdadeiras e que tenho 18 anos ou mais</label>
        {err && <p className="err">{err}</p>}
        <button className="btn gold" disabled={busy || !declaro}>{busy ? "Conferindo…" : "Confirmar"}</button>
        <p className="fine">
          {info?.consultaOficial ? "Conferimos os dados na Receita Federal. " : "O Master Supreme confere os dados antes de liberar. "}
          Não guardamos o seu CPF: só um código irreversível (para impedir contas repetidas) e os 2 últimos dígitos.
          Nome e nascimento são apagados assim que a verificação termina.
        </p>
      </form>
    </div>
  );
}
