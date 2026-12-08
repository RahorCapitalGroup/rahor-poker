import { usePrefs } from "../lib/prefs";

const SUIT_CHAR: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
const RANK_TXT: Record<string, string> = { T: "10" };

export function PlayingCard({ card, size = "md", hidden = false, highlight = false, dim = false, delay = 0 }: {
  card?: string | null;
  size?: "sm" | "md" | "lg";
  hidden?: boolean;
  highlight?: boolean;
  dim?: boolean;
  delay?: number;
}) {
  const { fourColor } = usePrefs();
  const style = { animationDelay: `${delay}ms` };
  if (hidden || !card) {
    return <div className={`card back ${size} ${dim ? "dim" : ""}`} style={style} aria-label="carta fechada"><span>R</span></div>;
  }
  const r = card[0];
  const s = card[1];
  const color = fourColor ? `s4-${s}` : s === "h" || s === "d" ? "red" : "black";
  return (
    <div className={`card face ${size} ${color} ${highlight ? "hl" : ""} ${dim ? "dim" : ""}`} style={style} aria-label={card}>
      <span className="rank">{RANK_TXT[r] ?? r}</span>
      <span className="suit">{SUIT_CHAR[s]}</span>
    </div>
  );
}

export function Logo({ size = 64 }: { size?: number }) {
  return <img src="/icon.svg" width={size} height={size} alt="Rahor Poker" className="logo" />;
}
