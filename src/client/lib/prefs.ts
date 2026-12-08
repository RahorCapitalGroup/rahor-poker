import { useEffect, useState } from "react";

export interface Prefs {
  sound: boolean;
  voice: boolean;
  fourColor: boolean;
}

const KEY = "rp_prefs";
const DEFAULTS: Prefs = { sound: true, voice: true, fourColor: false };
const listeners = new Set<(p: Prefs) => void>();

export function getPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export function setPrefs(patch: Partial<Prefs>) {
  const p = { ...getPrefs(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(p));
  listeners.forEach((l) => l(p));
}

export function usePrefs(): Prefs {
  const [p, setP] = useState(getPrefs);
  useEffect(() => {
    listeners.add(setP);
    return () => void listeners.delete(setP);
  }, []);
  return p;
}
