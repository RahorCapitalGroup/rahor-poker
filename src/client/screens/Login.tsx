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

  useEffect(() => {
    api<{ avatars: string[] }>("/api/avatars").then((r) => setAvatars(r.avatars)).catch(() => {});
  }, []);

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
        const r = await api<{ message: string }>("/api/auth/register", { body: { code, nickname, pin, avatar } });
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
      <div className="brand">
        <Logo size={96} />
        <h1>Rahor <span>Poker</span></h1>
        <p className="muted">Clube privado de Texas Hold'em</p>
      </div>
      <form className="panel form" onSubmit={submit}>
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
        {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
        <button className="btn gold" disabled={busy}>{busy ? "…" : mode === "login" ? "Entrar" : "Pedir entrada"}</button>
      </form>
      <p className="fine">Somente maiores de 18 anos. Fichas de jogo, sem valor em dinheiro: não há compra, saque nem prêmio.</p>
    </div>
  );
}
