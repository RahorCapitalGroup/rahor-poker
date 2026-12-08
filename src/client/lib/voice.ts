import { getPrefs } from "./prefs";

// Voz do dealer: frases prontas faladas pelo próprio aparelho (sem custo de API).
let voice: SpeechSynthesisVoice | null = null;

function pickVoice() {
  if (!("speechSynthesis" in window)) return;
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => v.lang === "pt-BR") ?? vs.find((v) => v.lang.startsWith("pt")) ?? null;
}
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}

export function say(text: string, interrupt = false) {
  if (!getPrefs().voice || !("speechSynthesis" in window)) return;
  if (interrupt) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "pt-BR";
  if (voice) u.voice = voice;
  u.rate = 1.08;
  u.pitch = 0.95;
  speechSynthesis.speak(u);
}

export const STREET_PT: Record<string, string> = { flop: "Flop", turn: "Turn", river: "River" };

export function actionPhrase(nick: string, type: string, to: number): string | null {
  switch (type) {
    case "fold": return `${nick} desiste`;
    case "check": return `${nick} passa`;
    case "call": return `${nick} paga`;
    case "bet": return `${nick} aposta ${to}`;
    case "raise": return `${nick} aumenta para ${to}`;
    case "allin": return `${nick}, all-in!`;
    default: return null;
  }
}
