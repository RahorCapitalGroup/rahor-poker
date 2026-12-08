// Mensagens trocadas entre o navegador e a mesa (Durable Object) via WebSocket.
import type { ActionType, LegalActions, Street } from "../engine/game";

export type { ActionType, LegalActions, Street };

export interface SeatView {
  seat: number;
  playerId: string;
  nickname: string;
  avatar: string;
  stack: number;
  /** Apostado na rodada atual. */
  bet: number;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  connected: boolean;
  sittingOut: boolean;
  leaving: boolean;
  /** Tem cartas fechadas (para desenhar o verso). */
  hasCards: boolean;
  /** Cartas visíveis para quem recebe: só as próprias, ou todas no showdown. */
  cards: string[] | null;
  timeBank: number;
}

export interface ResultView {
  seat: number;
  nickname: string;
  won: number;
  net: number;
  handName?: string;
  bestCards?: string[];
  /** Explicação curta: "venceu no kicker Rei", "empate: pote dividido". */
  why?: string;
  /** Cartas da mão, só de quem mostrou no showdown. */
  cards?: string[];
}

export interface TournamentPlace { place: number; nickname: string; prize: number; playerId: string }

export interface TournamentView {
  status: "registering" | "running" | "finished" | "cancelled";
  level: number;
  levelEndsAt: number | null;
  buyIn: number;
  startingStack: number;
  pcts: number[];
  entrants: number;
  remaining: number;
  pool: number;
  /** Tickets vendidos e se quem vê já tem o seu. */
  tickets: number;
  hasTicket: boolean;
  prizes: number[];
  house: number;
  places: TournamentPlace[];
  next: { smallBlind: number; bigBlind: number };
}

export interface TableView {
  tableId: string;
  name: string;
  status: "open" | "paused" | "closed";
  smallBlind: number;
  bigBlind: number;
  maxSeats: number;
  minBuyIn: number;
  maxBuyIn: number;
  /** Mesa de treino (fichas de brincadeira, pode ter bots). */
  practice: boolean;
  fillBots: boolean;
  tournament: TournamentView | null;
  /** Mesa valendo com bots permitidos pelo Master (fichas da Banca dos bots). */
  allowBots: boolean;
  /** Quem está vendo pode pôr/tirar bots. */
  canManageBots: boolean;
  /** Quem está vendo é o Master Supreme. */
  isMaster: boolean;
  actionSeconds: number;
  seats: (SeatView | null)[];
  handNo: number;
  street: Street | null;
  board: string[];
  pots: number[];
  totalPot: number;
  button: number | null;
  sbSeat: number | null;
  bbSeat: number | null;
  toAct: number | null;
  /** Fim do tempo normal e fim do banco de tempo (ms epoch). */
  turnEndsAt: number | null;
  bankEndsAt: number | null;
  /** Resultados da última mão (até a próxima começar). */
  lastResults: ResultView[] | null;
  you: {
    playerId: string;
    seat: number | null;
    legal: LegalActions | null;
    pendingTopup: number;
    pendingCashout: number;
  };
  serverTime: number;
}

export type TableEvent =
  | { k: "hand_start"; handNo: number; button: number }
  | { k: "action"; seat: number; nickname: string; type: string; to: number; added: number; auto?: boolean }
  | { k: "street"; street: Street; board: string[] }
  | { k: "results"; results: ResultView[]; showdown: boolean }
  | { k: "reveal"; allIn: boolean; seats: number[] }
  | { k: "tournament_end"; places: TournamentPlace[]; pool: number; house: number }
  | { k: "tour_start"; players: number; prize: number; smallBlind: number; bigBlind: number }
  | { k: "level_up"; level: number; smallBlind: number; bigBlind: number }
  | { k: "ticket"; nickname: string; sold: number }
  | { k: "info"; text: string };

/** Mensagem de chat. `voice` é um áudio curto em data URL (some do histórico depois de um tempo). */
export interface ChatMsg {
  id: string;
  playerId: string;
  nickname: string;
  avatar: string;
  text: string;
  emoji?: boolean;
  voice?: string;
  voiceMs?: number;
  ts: number;
}

/** Limites do áudio no chat. */
export const VOICE_MAX_MS = 15_000;
export const VOICE_MAX_CHARS = 400_000;

export type ServerMsg =
  | { t: "state"; view: TableView }
  | { t: "event"; e: TableEvent }
  | ({ t: "chat" } & ChatMsg)
  | { t: "chat_history"; lines: ChatMsg[] }
  | { t: "error"; message: string }
  | { t: "pong" };

export type ClientMsg =
  | { t: "sit"; seat: number; buyIn: number }
  | { t: "topup"; amount: number }
  | { t: "cashout"; amount: number }
  | { t: "voice"; data: string; ms: number }
  | { t: "leave" }
  | { t: "tour_start" }
  | { t: "ticket"; op: "buy" | "refund" }
  | { t: "sitout"; value: boolean }
  | { t: "bot"; op: "add" | "remove" | "fill"; value?: boolean; seat?: number }
  | { t: "action"; type: ActionType; amount?: number }
  | { t: "chat"; text: string }
  | { t: "emoji"; emoji: string }
  | { t: "ping" };

export const EMOJIS = ["👍", "😂", "😱", "🔥", "🤔", "👏", "😎", "🙏", "💀", "🍀"];
