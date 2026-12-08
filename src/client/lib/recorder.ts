import { VOICE_MAX_MS } from "../../shared/protocol";

/** Gravação curta de áudio para o chat da mesa. */
export interface Recording { stop: () => void; cancel: () => void }

function pickMime(): string {
  const opts = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
  for (const m of opts) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  return "";
}

export function canRecord(): boolean {
  return typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

export async function startRecording(onDone: (dataUrl: string, ms: number) => void, onError: (msg: string) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = pickMime();
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  const started = Date.now();
  let cancelled = false;
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearTimeout(limit);
    if (cancelled) return;
    const ms = Math.min(VOICE_MAX_MS, Date.now() - started);
    if (ms < 400) return onError("Áudio curto demais. Segure e fale.");
    const blob = new Blob(chunks, { type: (rec.mimeType || mime || "audio/webm").split(";")[0] });
    const fr = new FileReader();
    fr.onload = () => onDone(String(fr.result), ms);
    fr.onerror = () => onError("Não deu para ler o áudio.");
    fr.readAsDataURL(blob);
  };
  rec.start();
  const limit = setTimeout(() => rec.state !== "inactive" && rec.stop(), VOICE_MAX_MS);
  return {
    stop: () => rec.state !== "inactive" && rec.stop(),
    cancel: () => { cancelled = true; if (rec.state !== "inactive") rec.stop(); },
  };
}

let current: HTMLAudioElement | null = null;
export function playVoice(dataUrl: string) {
  current?.pause();
  current = new Audio(dataUrl);
  current.play().catch(() => {});
}
