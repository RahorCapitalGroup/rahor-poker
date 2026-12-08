import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./lib/api";
import { Login } from "./screens/Login";
import { Lobby } from "./screens/Lobby";
import { Table } from "./screens/Table";
import { HandReplay, HistoryList } from "./screens/History";
import { Master } from "./screens/Master";

export interface Me { id: string; nickname: string; avatar: string; balance: number; atTables?: number; master?: boolean }

export function App() {
  const [path, setPath] = useState(location.pathname);
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  const go = useCallback((p: string) => {
    history.pushState(null, "", p);
    setPath(p);
    scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const f = () => setPath(location.pathname);
    addEventListener("popstate", f);
    return () => removeEventListener("popstate", f);
  }, []);

  const refreshMe = useCallback(() => {
    api<Me>("/api/me").then(setMe).catch((e) => { if (e instanceof ApiError && e.status === 401) setMe(null); });
  }, []);
  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  if (path.startsWith("/master")) return <Master go={go} />;
  if (me === undefined) return <div className="screen center"><div className="spinner" /></div>;
  if (me === null) return <Login onLogged={() => { history.replaceState(null, "", "/"); setPath("/"); refreshMe(); }} />;

  const logout = async () => {
    await api("/api/auth/logout", { body: {} });
    setMe(null);
    go("/");
  };
  const mesa = path.match(/^\/mesa\/([^/]+)/);
  if (mesa) return <Table tableId={mesa[1]} me={me} go={go} refreshMe={refreshMe} />;
  const hist = path.match(/^\/historico\/([^/]+)/);
  if (hist) return <HandReplay id={decodeURIComponent(hist[1])} go={go} />;
  if (path.startsWith("/historico")) return <HistoryList go={go} />;
  return <Lobby me={me} refreshMe={refreshMe} go={go} onLogout={logout} />;
}
