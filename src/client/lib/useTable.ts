import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMsg, ClientMsg, ServerMsg, TableEvent, TableView } from "../../shared/protocol";

export type ChatLine = ChatMsg;

export function useTable(tableId: string, onEvent: (e: TableEvent) => void) {
  const [view, setView] = useState<TableView | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<(ChatLine & { old?: boolean })[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const offsetRef = useRef(0);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${location.host}/api/tables/${tableId}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: "ping" })), 25_000);
      };
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data) as ServerMsg;
        if (m.t === "state") {
          offsetRef.current = m.view.serverTime - Date.now();
          setView(m.view);
        } else if (m.t === "event") onEventRef.current(m.e);
        else if (m.t === "chat") {
          const { t: _t, ...line } = m;
          setChat((c) => (c.some((x) => x.id === line.id) ? c : [...c.slice(-60), line]));
        } else if (m.t === "chat_history") {
          // Ao (re)conectar: junta o histórico do servidor sem repetir e sem tocar áudios antigos.
          setChat((c) => {
            const seen = new Set(c.map((x) => x.id));
            const old = m.lines.filter((x) => !seen.has(x.id)).map((x) => ({ ...x, old: true }));
            return [...old, ...c].sort((a, b) => a.ts - b.ts).slice(-60);
          });
        }
        else if (m.t === "error") {
          setError(m.message);
          setTimeout(() => setError(null), 3500);
        }
      };
      ws.onclose = (ev) => {
        setConnected(false);
        clearInterval(ping);
        if (closed) return;
        if (ev.code === 4003) return setFatal("Você foi removido do clube.");
        retry++;
        timer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry));
      };
    };
    connect();
    const onVisible = () => {
      if (document.visibilityState === "visible" && wsRef.current?.readyState !== 1) {
        clearTimeout(timer);
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      document.removeEventListener("visibilitychange", onVisible);
      wsRef.current?.close();
    };
  }, [tableId]);

  const send = useCallback((m: ClientMsg) => {
    if (wsRef.current?.readyState === 1) wsRef.current.send(JSON.stringify(m));
    else setError("Sem conexão. Reconectando…");
  }, []);

  return { view, connected, error, chat, send, fatal, serverOffset: offsetRef };
}
