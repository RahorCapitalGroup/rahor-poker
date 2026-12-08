import { getPrefs } from "./prefs";

let ctx: AudioContext | null = null;

/** iOS só libera áudio após um toque: chame em qualquer clique. */
export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (AC) ctx = new AC();
  }
  if (ctx?.state === "suspended") ctx.resume();
}

function tone(freq: number, dur: number, type: OscillatorType = "sine", gain = 0.08, delay = 0) {
  if (!ctx || !getPrefs().sound) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, gain = 0.05, delay = 0) {
  if (!ctx || !getPrefs().sound) return;
  const t = ctx.currentTime + delay;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 2000;
  g.gain.value = gain;
  src.buffer = buf;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  deal: () => { noise(0.06, 0.06); noise(0.06, 0.05, 0.08); },
  chip: () => { tone(2400, 0.05, "triangle", 0.05); tone(3100, 0.05, "triangle", 0.04, 0.03); },
  check: () => { tone(500, 0.06, "square", 0.03); tone(500, 0.06, "square", 0.03, 0.09); },
  fold: () => noise(0.12, 0.04),
  turn: () => { tone(880, 0.12, "sine", 0.07); tone(1320, 0.18, "sine", 0.06, 0.12); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, "triangle", 0.06, i * 0.09)),
  tick: () => tone(1000, 0.03, "square", 0.02),
  /** Tensão: all-in / showdown. */
  drama: () => { tone(110, 0.9, "sawtooth", 0.035); tone(165, 0.9, "sine", 0.05, 0.05); tone(220, 0.6, "sine", 0.04, 0.5); },
  /** Batida antes de cada carta da revelação. */
  heartbeat: () => { tone(70, 0.12, "sine", 0.12); tone(60, 0.14, "sine", 0.1, 0.18); },
};
