import { HandCategory } from "../../engine/evaluator";
import { PlayingCard } from "./Card";

// Exemplos próprios do Rahor Poker. Cartas apagadas = não fazem parte da combinação.
const ROWS: { cat: HandCategory; name: string; tip: string; cards: string[]; used: number }[] = [
  { cat: HandCategory.RoyalFlush, name: "Royal flush", tip: "10, J, Q, K e A do mesmo naipe.", cards: ["Th", "Jh", "Qh", "Kh", "Ah"], used: 5 },
  { cat: HandCategory.StraightFlush, name: "Straight flush", tip: "5 em sequência do mesmo naipe.", cards: ["4s", "5s", "6s", "7s", "8s"], used: 5 },
  { cat: HandCategory.Quads, name: "Quadra", tip: "4 cartas do mesmo valor.", cards: ["9c", "9d", "9h", "9s", "Kd"], used: 4 },
  { cat: HandCategory.FullHouse, name: "Full house", tip: "Uma trinca + um par.", cards: ["Qd", "Qs", "Qc", "7h", "7c"], used: 5 },
  { cat: HandCategory.Flush, name: "Flush", tip: "5 do mesmo naipe, fora de ordem.", cards: ["Ad", "Jd", "8d", "5d", "2d"], used: 5 },
  { cat: HandCategory.Straight, name: "Sequência", tip: "5 em ordem, naipes misturados.", cards: ["6c", "7d", "8s", "9h", "Tc"], used: 5 },
  { cat: HandCategory.Trips, name: "Trinca", tip: "3 cartas do mesmo valor.", cards: ["7s", "7h", "7d", "Ac", "4s"], used: 3 },
  { cat: HandCategory.TwoPair, name: "Dois pares", tip: "Dois pares diferentes.", cards: ["Kc", "Kh", "4d", "4s", "9c"], used: 4 },
  { cat: HandCategory.Pair, name: "Um par", tip: "2 cartas do mesmo valor.", cards: ["Js", "Jd", "Ah", "8c", "3d"], used: 2 },
  { cat: HandCategory.HighCard, name: "Carta alta", tip: "Nada combina: vale a maior carta.", cards: ["As", "Qd", "9c", "6h", "2s"], used: 1 },
];

export function HandRankings({ current, onClose }: { current?: { category: HandCategory; label: string } | null; onClose: () => void }) {
  return (
    <div className="modal" onClick={onClose}>
      <div className="rankings" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Classificação das mãos">
        <button className="close" onClick={onClose} aria-label="Fechar">✕</button>
        <img src="/icon.svg" alt="" width={40} height={40} />
        <h2>Classificação das mãos</h2>
        <p className="muted small">Vale a melhor combinação de 5 cartas entre as suas 2 e as 5 da mesa.</p>
        {current && <div className="you-have">Você tem agora: <b>{current.label}</b></div>}
        <div className="rank-body">
          <div className="rank-axis">▲ MELHOR</div>
          <ol>
            {ROWS.map((r, i) => (
              <li key={r.name} className={current?.category === r.cat ? "mine" : ""}>
                <span className="num">{i + 1}</span>
                <div className="rank-cards">
                  {r.cards.map((c, k) => <PlayingCard key={c} card={c} size="sm" dim={k >= r.used} />)}
                </div>
                <div className="rank-name"><b>{r.name}</b><small>{r.tip}</small></div>
              </li>
            ))}
          </ol>
          <div className="rank-axis">PIOR ▼</div>
        </div>
        <p className="muted small">Empate na mesma combinação: ganha quem tem as cartas mais altas (o "kicker"). Se continuar igual, o pote é dividido.</p>
        <button className="btn gold" onClick={onClose}>Entendi</button>
      </div>
    </div>
  );
}
