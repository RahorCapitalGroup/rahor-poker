import { useEffect, useState } from "react";

export interface Prefs {
  sound: boolean;
  voice: boolean;
  fourColor: boolean;
  /** Cor do feltro da mesa. */
  feltTheme: FeltTheme;
}

export type FeltTheme = "verde" | "vermelho" | "preto" | "azul" | "roxo" | "vinho";
export const FELT_THEMES: { id: FeltTheme; label: string; color: string }[] = [
  { id: "verde", label: "Verde clássico", color: "#0f3b2c" },
  { id: "vermelho", label: "Vermelho", color: "#7a1414" },
  { id: "preto", label: "Preto", color: "#1c1c1c" },
  { id: "azul", label: "Azul", color: "#0f2f5a" },
  { id: "roxo", label: "Roxo", color: "#3a1752" },
  { id: "vinho", label: "Vinho", color: "#4a0f22" },
];

const KEY = "rp_prefs";
const DEFAULTS: Prefs = { sound: true, voice: true, fourColor: false, feltTheme: "verde" };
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
