import { DurableObject } from "cloudflare:workers";
import {
  applyAction, autoAction, botDecide, kickerDecisivo, buildPots, IllegalActionError, legalActions, nextButton, shuffledDeck, startHand,
  totalPot, type HandState, type PlayerAction,
} from "../engine";
import type { ChatMsg, ClientMsg, ResultView, SeatView, ServerMsg, TableEvent, TableView } from "../shared/protocol";
import { EMOJIS, VOICE_MAX_CHARS, VOICE_MAX_MS } from "../shared/protocol";
import type { Env } from "./env";
import { randomId } from "./crypto";
import { transfer } from "./ledger";

interface Config {
  id: string;
  name: string;
  smallBlind: number;
  bigBlind: number;
  maxSeats: number;
  actionSeconds: number;
  timeBankSeconds: number;
  minBuyIn: number;
  maxBuyIn: number;
  /** Mesa de treino: fichas de brincadeira, nada vai para o extrato nem para o histórico. */
  practice?: boolean;
  /** Bots que sentam ao abrir a mesa de treino. */
  bots?: number;
  /** Treino: completa a mesa com bots (deixando um lugar livre para quem chegar). */
  fillBots?: boolean;
  /** Mesa valendo: o Master permitiu bots (fichas da Banca dos bots). */
  allowBots?: boolean;
  /** Quem criou a mesa (treino de jogador); nulo = Master. */
  ownerId?: string | null;
}

const BOT_NAMES = ["Bot Ás", "Bot Rei", "Bot Dama", "Bot Valete", "Bot Coringa", "Bot Blefe", "Bot Sorte", "Bot Mestre"];
const isBot = (pid: string) => pid.startsWith("bot:");
/** Conta no extrato que banca os bots nas mesas valendo (abastecida pelo Master). */
export const BOT_BANK = "bots";
const ledgerId = (pid: string) => (isBot(pid) ? BOT_BANK : pid);

interface Seat {
  playerId: string;
  nickname: string;
  avatar: string;
  /** Fichas fora da mão (durante a mão, ver hand.players). */
  stack: number;
  sitOut: boolean;
  away: boolean;
  leaving: boolean;
  pendingTopup: number;
  /** Fichas a devolver para a carteira entre mãos. */
  pendingCashout?: number;
  timeBank: number;
  disconnectedAt: number | null;
}

interface Att { pid: string; nickname: string; avatar: string; master?: boolean }

interface Stmt { sql: string; params: (string | number | null)[] }

interface State {
  config: Config | null;
  status: "open" | "paused" | "closed";
  seats: (Seat | null)[];
  button: number | null;
  handNo: number;
  hand: HandState | null;
  handStartedAt: number;
  turnEndsAt: number | null;
  bankEndsAt: number | null;
  turnStartedAt: number | null;
  nextHandAt: number | null;
  /** Showdown em câmera lenta: cartas já viradas, mesa abrindo carta a carta. */
  reveal?: { board: number; at: number } | null;
  lastResults: ResultView[] | null;
  outbox: Stmt[][];
  outboxRetryAt: number | null;
}

const DISCONNECT_GRACE_MS = 8_000;
const AWAY_AFTER_MS = 30_000;
const NEXT_HAND_FOLD_MS = 2_500;
const NEXT_HAND_SHOWDOWN_MS = 6_000;

const freshState = (): State => ({
  config: null, status: "open", seats: [], button: null, handNo: 0, hand: null, handStartedAt: 0,
  turnEndsAt: null, bankEndsAt: null, turnStartedAt: null, nextHandAt: null, lastResults: null,
  outbox: [], outboxRetryAt: null,
});

const handActive = (h: HandState | null): h is HandState => !!h && h.street !== "complete" && h.street !== "showdown";

export class PokerTable extends DurableObject<Env> {
  private s: State = freshState();
  private lastChat = new Map<string, number>();
  private lastVoice = new Map<string, number>();
  /** Últimas mensagens (memória do objeto; some se a mesa dormir). */
  private recentChat: ChatMsg[] = [];
  private flushing = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get<State>("s")) ?? freshState();
      // Ao acordar (deploy, reinício, hibernação), garante que o despertador está agendado.
      await this.schedule();
    });
  }

  private async save() {
    await this.ctx.storage.put("s", this.s);
    await this.schedule();
  }

  private async schedule() {
    const times = [this.s.nextHandAt, this.s.outboxRetryAt, this.s.reveal?.at ?? null];
    if (handActive(this.s.hand) && this.s.hand.toAct !== null) times.push(this.s.bankEndsAt);
    const next = times.filter((t): t is number => typeof t === "number").sort((a, b) => a - b)[0];
    if (next === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 10));
  }

  // ---------- HTTP interno (só o Worker alcança) ----------

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.slice(1);
    if (path === "ws") return this.acceptSocket(req);
    const data = req.method === "POST" ? ((await req.json()) as Record<string, unknown>) : {};
    const ok = (d: unknown = { ok: true }) => Response.json(d);
    const err = (m: string, status = 400) => Response.json({ error: m }, { status });
    const c = this.s.config;
    switch (path) {
      case "init":
        if (!c) {
          this.s.config = data as unknown as Config;
          this.s.seats = Array.from({ length: this.s.config.maxSeats }, () => null);
          if (this.s.config.practice) for (let i = 0; i < (this.s.config.bots ?? 0); i++) this.addBot();
          await this.fillWithBots();
          await this.save();
        }
        return ok();
      case "summary":
        return ok({
          seated: this.s.seats.filter(Boolean).length,
          handNo: this.s.handNo,
          liveStatus: this.s.status,
          players: this.s.seats.filter(Boolean).map((x) => x!.nickname),
        });
      case "stacks": {
        // Fichas por jogador como o extrato deve refletir (início da mão em andamento).
        const stacks: Record<string, number> = {};
        this.s.seats.forEach((st, i) => {
          if (!st || c?.practice) return;
          const hp = handActive(this.s.hand) ? this.s.hand.players.find((p) => p.seat === i && p.id === st.playerId) : undefined;
          const k = ledgerId(st.playerId);
          stacks[k] = (stacks[k] ?? 0) + (hp ? hp.startStack : st.stack);
        });
        return ok({ stacks, pendingWrites: this.s.outbox.length });
      }
      case "debug": {
        // Diagnóstico para o Master: nunca inclui cartas.
        const h = this.s.hand;
        return ok({
          status: this.s.status, handNo: this.s.handNo, street: h?.street ?? null, toAct: h?.toAct ?? null,
          now: Date.now(), turnEndsAt: this.s.turnEndsAt, bankEndsAt: this.s.bankEndsAt, nextHandAt: this.s.nextHandAt,
          alarm: await this.ctx.storage.getAlarm(), outbox: this.s.outbox.length,
          seats: this.s.seats.map((x, i) => x && { seat: i, nick: x.nickname, stack: this.liveStack(i), connected: this.connected(x.playerId), away: x.away, sitOut: x.sitOut, leaving: x.leaving, timeBank: x.timeBank }),
        });
      }
      case "pause":
        if (this.s.status === "closed") return err("Mesa encerrada");
        this.s.status = "paused";
        this.s.nextHandAt = null;
        this.event({ k: "info", text: "Mesa pausada pelo Master Supreme. A mão atual termina normalmente." });
        await this.save();
        this.broadcast();
        return ok();
      case "resume":
        if (this.s.status === "closed") return err("Mesa encerrada");
        this.s.status = "open";
        this.event({ k: "info", text: "Mesa retomada." });
        this.queueNextHand(1500);
        await this.save();
        this.broadcast();
        return ok();
      case "close":
        this.s.status = "closed";
        this.event({ k: "info", text: c?.practice ? "Mesa de treino encerrada." : "Mesa encerrada pelo Master Supreme. As fichas voltam para a carteira." });
        if (!this.busy()) await this.betweenHands();
        await this.save();
        this.broadcast();
        return ok();
      case "topup": {
        const pid = data.playerId as string;
        const amount = Number(data.amount);
        const i = this.seatOf(pid);
        if (i === null || !c) return ok({ queued: 0 });
        const st = this.s.seats[i]!;
        const room = c.maxBuyIn - this.liveStack(i) - st.pendingTopup;
        const q = Math.max(0, Math.min(room, amount));
        st.pendingTopup += q;
        if (!this.busy()) await this.applyTopups();
        await this.save();
        this.broadcast();
        return ok({ queued: q });
      }
      case "kick": {
        const i = this.seatOf(data.playerId as string);
        if (i !== null) {
          this.s.seats[i]!.leaving = true;
          this.runAutoTurns();
          if (!this.busy()) await this.betweenHands();
          await this.save();
          this.broadcast();
        }
        for (const ws of this.ctx.getWebSockets(data.playerId as string)) ws.close(4003, "Removido");
        return ok();
      }
    }
    return err("Não encontrado", 404);
  }

  private acceptSocket(req: Request): Response {
    const pid = req.headers.get("X-Player-Id");
    if (!pid || req.headers.get("Upgrade") !== "websocket") return new Response("bad", { status: 400 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [pid]);
    server.serializeAttachment({
      pid,
      nickname: decodeURIComponent(req.headers.get("X-Nickname") ?? ""),
      avatar: decodeURIComponent(req.headers.get("X-Avatar") ?? "♠"),
      master: req.headers.get("X-Master") === "1",
    });
    const i = this.seatOf(pid);
    if (i !== null) {
      const st = this.s.seats[i]!;
      st.disconnectedAt = null;
      st.away = false;
      this.ctx.waitUntil(this.save());
    }
    // Envia o estado inicial (e o chat recente) logo após aceitar.
    setTimeout(() => {
      this.broadcast();
      if (this.recentChat.length) this.send(server, { t: "chat_history", lines: this.recentChat });
    }, 20);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- WebSocket (hibernação) ----------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const att = ws.deserializeAttachment() as Att;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: "error", message: "Mensagem inválida" });
    }
    try {
      await this.handle(att, msg, ws);
    } catch (e) {
      const message = e instanceof IllegalActionError || e instanceof UserError ? e.message : "Erro ao processar";
      if (!(e instanceof IllegalActionError || e instanceof UserError)) console.error(e);
      this.send(ws, { t: "error", message });
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.onDisconnect(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.onDisconnect(ws);
  }

  private async onDisconnect(ws: WebSocket) {
    const att = ws.deserializeAttachment() as { pid: string } | null;
    if (!att) return;
    const still = this.ctx.getWebSockets(att.pid).filter((w) => w !== ws && w.readyState === WebSocket.OPEN);
    const i = this.seatOf(att.pid);
    if (i !== null && still.length === 0) {
      this.s.seats[i]!.disconnectedAt = Date.now();
      // Se for a vez dele, encurta o prazo.
      if (handActive(this.s.hand) && this.s.hand.toAct === i) {
        const t = Date.now() + DISCONNECT_GRACE_MS;
        this.s.bankEndsAt = Math.min(this.s.bankEndsAt ?? t, t);
        this.s.turnEndsAt = Math.min(this.s.turnEndsAt ?? t, t);
      }
      await this.save();
      this.broadcast();
    }
  }

  private async handle(att: Att, msg: ClientMsg, ws: WebSocket) {
    const c = this.s.config;
    if (!c) throw new UserError("Mesa não configurada");
    const pid = att.pid;
    switch (msg.t) {
      case "ping":
        return this.send(ws, { t: "pong" });
      case "chat":
      case "emoji": {
        const now = Date.now();
        if (now - (this.lastChat.get(pid) ?? 0) < 800) throw new UserError("Calma no chat");
        this.lastChat.set(pid, now);
        if (msg.t === "emoji" && !EMOJIS.includes(msg.emoji)) throw new UserError("Emoji inválido");
        const text = msg.t === "emoji" ? msg.emoji : String(msg.text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
        if (!text) return;
        return this.pushChat({ id: randomId(), playerId: pid, nickname: att.nickname, avatar: att.avatar, text, emoji: msg.t === "emoji", ts: now });
      }
      case "voice": {
        const now = Date.now();
        if (now - (this.lastVoice.get(pid) ?? 0) < 4000) throw new UserError("Espere um pouco para mandar outro áudio");
        const data = String(msg.data ?? "");
        const ms = Math.round(Number(msg.ms));
        if (!/^data:audio\/(webm|ogg|mp4|mpeg|aac|x-m4a)(;[a-z0-9=.,+\- ]+)?;base64,[A-Za-z0-9+/=]+$/i.test(data)) throw new UserError("Áudio inválido");
        if (data.length > VOICE_MAX_CHARS) throw new UserError("Áudio grande demais (máx. 15 s)");
        if (!Number.isFinite(ms) || ms <= 0 || ms > VOICE_MAX_MS + 1000) throw new UserError("Áudio de até 15 segundos");
        this.lastVoice.set(pid, now);
        return this.pushChat({ id: randomId(), playerId: pid, nickname: att.nickname, avatar: att.avatar, text: "🎤 Áudio", voice: data, voiceMs: ms, ts: now });
      }
      case "sit": {
        if (this.s.status === "closed") throw new UserError("Mesa encerrada");
        if (this.seatOf(pid) !== null) throw new UserError("Você já está sentado");
        const seat = msg.seat;
        if (!Number.isInteger(seat) || seat < 0 || seat >= c.maxSeats) throw new UserError("Lugar inválido");
        if (this.s.seats[seat]) throw new UserError("Lugar ocupado");
        const buyIn = msg.buyIn;
        if (!Number.isInteger(buyIn) || buyIn < c.minBuyIn || buyIn > c.maxBuyIn)
          throw new UserError(`Buy-in entre ${c.minBuyIn} e ${c.maxBuyIn}`);
        // Reserva o lugar antes de esperar o banco (evita corrida).
        const st: Seat = {
          playerId: pid, nickname: att.nickname, avatar: att.avatar, stack: 0, sitOut: false, away: false,
          leaving: false, pendingTopup: 0, timeBank: c.timeBankSeconds, disconnectedAt: null,
        };
        this.s.seats[seat] = st;
        if (c.practice) {
          st.stack = buyIn;
          this.event({ k: "info", text: `${att.nickname} sentou com ${buyIn} fichas de treino.` });
          this.queueNextHand(1500);
          await this.save();
          return this.broadcast();
        }
        await this.flushOutbox();
        const ok = await transfer(this.env.DB, {
          playerId: pid, from: "wallet", to: `table:${c.id}`, amount: buyIn, kind: "buyin", ref: c.id,
          reason: `Buy-in: ${c.name}`, by: pid,
        });
        if (!ok) {
          this.s.seats[seat] = null;
          throw new UserError("Saldo insuficiente na carteira. Peça recarga ao Master.");
        }
        st.stack = buyIn;
        this.event({ k: "info", text: `${att.nickname} sentou com ${buyIn} fichas.` });
        this.queueNextHand(2000);
        await this.save();
        return this.broadcast();
      }
      case "topup": {
        const i = this.mySeat(pid);
        const st = this.s.seats[i]!;
        const amount = msg.amount;
        const room = c.maxBuyIn - this.liveStack(i) - st.pendingTopup;
        if (!Number.isInteger(amount) || amount <= 0) throw new UserError("Valor inválido");
        if (amount > room) throw new UserError(`Máximo na mesa: ${c.maxBuyIn}`);
        st.pendingTopup += amount;
        if (!this.busy()) await this.applyTopups();
        await this.save();
        return this.broadcast();
      }
      case "cashout": {
        if (c.practice) throw new UserError("Mesa de treino não mexe na carteira.");
        const i = this.mySeat(pid);
        const st = this.s.seats[i]!;
        const amount = msg.amount;
        const max = this.liveStack(i) - (st.pendingCashout ?? 0);
        if (!Number.isInteger(amount) || amount <= 0) throw new UserError("Valor inválido");
        if (amount > max) throw new UserError(`Você tem ${Math.max(0, max)} fichas disponíveis na mesa.`);
        st.pendingCashout = (st.pendingCashout ?? 0) + amount;
        if (!this.busy()) await this.applyTopups();
        else this.event({ k: "info", text: `${st.nickname} vai guardar ${amount} fichas na carteira ao fim da mão.` });
        await this.save();
        return this.broadcast();
      }
      case "leave": {
        const i = this.mySeat(pid);
        this.s.seats[i]!.leaving = true;
        this.runAutoTurns();
        if (!this.busy()) await this.betweenHands();
        await this.save();
        return this.broadcast();
      }
      case "bot": {
        if (!this.canManageBots(att)) {
          throw new UserError(c.practice ? "Sente na mesa para mexer nos bots" : "Só o Master Supreme ou o dono da mesa põe bots aqui");
        }
        if (msg.op === "fill") {
          c.fillBots = !!msg.value;
          this.event({ k: "info", text: c.fillBots ? "Completar com bots: ligado." : "Completar com bots: desligado." });
          if (c.fillBots && !this.busy()) { await this.fillWithBots(); this.queueNextHand(1500); }
          await this.save();
          return this.broadcast();
        }
        if (msg.op === "add") {
          await this.seatBot(true);
          this.queueNextHand(1500);
        } else {
          let i = -1;
          this.s.seats.forEach((x, j) => { if (x && isBot(x.playerId) && !x.leaving) i = j; });
          if (i < 0) throw new UserError("Não há bots na mesa");
          this.s.seats[i]!.leaving = true;
          this.runAutoTurns();
          if (!this.busy()) await this.betweenHands();
        }
        await this.save();
        return this.broadcast();
      }
      case "sitout": {
        const i = this.mySeat(pid);
        this.s.seats[i]!.sitOut = !!msg.value;
        if (!msg.value) this.queueNextHand(1500);
        await this.save();
        return this.broadcast();
      }
      case "action": {
        const h = this.s.hand;
        if (!handActive(h)) throw new UserError("Nenhuma mão em andamento");
        const i = this.mySeat(pid);
        if (h.toAct !== i) throw new UserError("Não é a sua vez");
        const action: PlayerAction = { type: msg.type, amount: msg.amount };
        this.consumeBank(i);
        this.act(i, action, false);
        await this.save();
        return this.broadcast();
      }
    }
  }

  // ---------- Lógica da mesa ----------

  private seatOf(pid: string): number | null {
    const i = this.s.seats.findIndex((x) => x?.playerId === pid);
    return i < 0 ? null : i;
  }

  private mySeat(pid: string): number {
    const i = this.seatOf(pid);
    if (i === null) throw new UserError("Você não está sentado");
    return i;
  }

  private liveStack(i: number): number {
    const st = this.s.seats[i];
    const hp = handActive(this.s.hand) ? this.s.hand.players.find((p) => p.seat === i && p.id === st?.playerId) : undefined;
    return hp ? hp.stack : st?.stack ?? 0;
  }

  /** Senta um bot no último lugar livre (os primeiros ficam para as pessoas). */
  /** Treino: qualquer um sentado. Mesa valendo com bots permitidos: Master ou dono. */
  private canManageBots(att: Att): boolean {
    const c = this.s.config;
    if (!c) return false;
    if (c.practice) return this.seatOf(att.pid) !== null || !!att.master || c.ownerId === att.pid;
    return !!c.allowBots && (!!att.master || (!!c.ownerId && c.ownerId === att.pid));
  }

  /** Fichas com que um bot senta numa mesa valendo. */
  private botBuyIn(): number {
    const c = this.s.config!;
    return Math.max(c.minBuyIn, Math.min(c.maxBuyIn, c.bigBlind * 100));
  }

  /** Senta um bot. Na mesa valendo, as fichas saem da Banca dos bots pelo extrato. */
  private async seatBot(strict: boolean): Promise<boolean> {
    const c = this.s.config!;
    if (!this.s.seats.some((x) => !x)) {
      if (strict) throw new UserError("Mesa cheia");
      return false;
    }
    if (c.practice) return this.addBot();
    if (!c.allowBots) return false;
    const amount = this.botBuyIn();
    await this.flushOutbox();
    const ok = await transfer(this.env.DB, {
      playerId: BOT_BANK, from: "wallet", to: `table:${c.id}`, amount, kind: "buyin", ref: c.id,
      reason: `Bot sentou na mesa: ${c.name}`, by: "dealer",
    });
    if (!ok) {
      if (strict) throw new UserError(`A Banca dos bots não tem ${amount} fichas. O Master pode abastecer no painel.`);
      return false;
    }
    return this.addBot(amount);
  }

  private addBot(stack?: number): boolean {
    const c = this.s.config!;
    let free = -1;
    for (let i = this.s.seats.length - 1; i >= 0; i--) if (!this.s.seats[i]) { free = i; break; }
    if (free < 0) return false;
    const used = new Set(this.s.seats.filter(Boolean).map((x) => x!.nickname));
    const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${free + 1}`;
    this.s.seats[free] = {
      playerId: `bot:${free}:${randomId(4)}`, nickname: name, avatar: "🤖", stack: stack ?? c.maxBuyIn, sitOut: false, away: false,
      leaving: false, pendingTopup: 0, timeBank: 0, disconnectedAt: null,
    };
    this.event({ k: "info", text: c.practice ? `${name} sentou para treinar com você.` : `${name} sentou com ${stack} fichas da Banca dos bots.` });
    return true;
  }

  /** Treino com "completar": mantém a mesa cheia de bots, sempre com um lugar livre para gente. */
  private async fillWithBots() {
    const c = this.s.config;
    if (!c || !(c.practice || c.allowBots) || !c.fillBots || this.s.status !== "open") return;
    const active = () => this.s.seats.filter((x) => x && !x.leaving).length;
    const target = Math.max(2, c.maxSeats - 1);
    while (active() < target && (await this.seatBot(false))) { /* senta mais um */ }
    if (active() > target) {
      // Mesa cheia: um bot levanta para abrir lugar.
      for (let i = this.s.seats.length - 1; i >= 0; i--) {
        const x = this.s.seats[i];
        if (x && isBot(x.playerId) && !x.leaving) {
          if (!c.practice && x.stack > 0) this.s.outbox.push(cashoutStmts(x.playerId, c, x.stack, `Bot levantou: ${c.name}`));
          this.s.seats[i] = null;
          this.event({ k: "info", text: `${x.nickname} levantou para abrir lugar.` });
          break;
        }
      }
    }
  }

  private connected(pid: string): boolean {
    if (isBot(pid)) return true;
    return this.ctx.getWebSockets(pid).some((w) => w.readyState === WebSocket.OPEN);
  }

  private queueNextHand(delay: number) {
    if (this.s.status !== "open" || this.busy()) return;
    const t = Date.now() + delay;
    if (this.s.nextHandAt === null || this.s.nextHandAt > t) this.s.nextHandAt = t;
  }

  /** Desconta do banco de tempo o que passou do tempo normal. */
  private consumeBank(i: number) {
    const st = this.s.seats[i];
    if (!st || this.s.turnEndsAt === null) return;
    const over = Date.now() - this.s.turnEndsAt;
    if (over > 0) st.timeBank = Math.max(0, st.timeBank - Math.ceil(over / 1000));
  }

  private act(i: number, action: PlayerAction | "auto", auto: boolean) {
    const h = this.s.hand!;
    const logLen = h.log.length;
    const boardLen = h.board.length;
    if (action === "auto") autoAction(h);
    else applyAction(h, i, action, auto);
    for (const l of h.log.slice(logLen)) {
      this.event({ k: "action", seat: l.seat, nickname: this.s.seats[l.seat]?.nickname ?? "?", type: l.type, to: l.to, added: l.added, auto: l.auto });
    }
    if (h.street === "complete" && h.shown.length > 1) return this.beginReveal(boardLen);
    if (h.board.length > boardLen) {
      // Pode ter aberto várias ruas (all-in): anuncia cada uma.
      const streets: [number, HandState["street"]][] = [[3, "flop"], [4, "turn"], [5, "river"]];
      for (const [n, name] of streets) if (n > boardLen && n <= h.board.length) this.event({ k: "street", street: name, board: h.board.slice(0, n) });
    }
    if (h.street === "complete") this.finishHand();
    else this.startTurn();
  }

  /** Mão em andamento ou showdown ainda sendo revelado. */
  private busy(): boolean {
    return handActive(this.s.hand) || !!this.s.reveal;
  }

  /** Showdown: vira as cartas de quem ficou e abre o resto da mesa devagar. */
  private beginReveal(boardLen: number) {
    const h = this.s.hand!;
    this.s.turnEndsAt = this.s.bankEndsAt = this.s.turnStartedAt = null;
    const allIn = h.board.length > boardLen;
    this.s.reveal = { board: boardLen, at: Date.now() + (allIn ? 2500 : 1600) };
    this.event({ k: "reveal", allIn, seats: h.shown.slice() });
  }

  private stepReveal() {
    const h = this.s.hand;
    const r = this.s.reveal;
    if (!h || !r) { this.s.reveal = null; return; }
    if (r.board < h.board.length) {
      const n = r.board < 3 ? 3 : r.board + 1;
      const name: HandState["street"] = n === 3 ? "flop" : n === 4 ? "turn" : "river";
      r.board = n;
      this.event({ k: "street", street: name, board: h.board.slice(0, n) });
      // O river demora mais: é a carta do drama.
      r.at = Date.now() + (n === 5 ? 2600 : n === 4 && h.board.length === 5 ? 3000 : 2400);
      return;
    }
    this.s.reveal = null;
    this.finishHand();
  }

  /** Define prazos para quem está na vez e resolve automaticamente ausentes. */
  private startTurn() {
    const h = this.s.hand;
    const c = this.s.config!;
    if (!handActive(h) || h.toAct === null) {
      this.s.turnEndsAt = this.s.bankEndsAt = this.s.turnStartedAt = null;
      return;
    }
    const st = this.s.seats[h.toAct]!;
    const now = Date.now();
    this.s.turnStartedAt = now;
    if (st.leaving) {
      this.s.turnEndsAt = this.s.bankEndsAt = now;
      this.runAutoTurns();
      return;
    }
    if (isBot(st.playerId)) {
      // Bot "pensa" um pouco para dar tempo de acompanhar.
      this.s.turnEndsAt = this.s.bankEndsAt = now + 900 + Math.floor(Math.random() * 1300);
      return;
    }
    if (!this.connected(st.playerId)) {
      this.s.turnEndsAt = this.s.bankEndsAt = now + DISCONNECT_GRACE_MS;
      return;
    }
    this.s.turnEndsAt = now + c.actionSeconds * 1000;
    this.s.bankEndsAt = this.s.turnEndsAt + st.timeBank * 1000;
  }

  /** Quem está saindo age automaticamente (passa ou desiste) sem esperar. */
  private runAutoTurns() {
    let guard = 0;
    while (handActive(this.s.hand) && this.s.hand.toAct !== null && this.s.seats[this.s.hand.toAct]?.leaving && guard++ < 20) {
      this.act(this.s.hand.toAct, "auto", true);
    }
  }

  private startNewHand(): boolean {
    const c = this.s.config!;
    const now = Date.now();
    this.s.seats.forEach((st) => {
      if (st && st.disconnectedAt && now - st.disconnectedAt > AWAY_AFTER_MS) st.away = true;
    });
    const eligible = this.s.seats
      .map((st, seat) => ({ st, seat }))
      .filter((x) => x.st && x.st.stack > 0 && !x.st.sitOut && !x.st.away && !x.st.leaving);
    if (eligible.length < 2 || !eligible.some((x) => !isBot(x.st!.playerId))) {
      this.s.nextHandAt = null;
      return false;
    }
    const occupied = eligible.map((x) => x.seat);
    const button = nextButton(this.s.button !== null && this.s.button < c.maxSeats ? this.s.button : null, occupied, c.maxSeats);
    this.s.button = button;
    this.s.handNo += 1;
    this.s.handStartedAt = now;
    this.s.lastResults = null;
    this.s.hand = startHand({
      handNo: this.s.handNo, maxSeats: c.maxSeats, button, smallBlind: c.smallBlind, bigBlind: c.bigBlind,
      seats: eligible.map((x) => ({ seat: x.seat, id: x.st!.playerId, stack: x.st!.stack })),
      deck: shuffledDeck(),
    });
    this.s.nextHandAt = null;
    this.event({ k: "hand_start", handNo: this.s.handNo, button });
    for (const l of this.s.hand.log) {
      this.event({ k: "action", seat: l.seat, nickname: this.s.seats[l.seat]?.nickname ?? "?", type: l.type, to: l.to, added: l.added });
    }
    if (this.s.hand.street === "complete") {
      if (this.s.hand.shown.length > 1) this.beginReveal(0);
      else this.finishHand();
    } else this.startTurn();
    this.runAutoTurns();
    return true;
  }

  private finishHand() {
    const h = this.s.hand!;
    const c = this.s.config!;
    this.s.turnEndsAt = this.s.bankEndsAt = this.s.turnStartedAt = null;
    const showdown = h.shown.length > 0;
    const shownHands = h.results!.filter((x) => h.shown.includes(x.seat) && x.hand);
    const results: ResultView[] = h.players.map((p) => {
      const r = h.results!.find((x) => x.seat === p.seat)!;
      const shown = h.shown.includes(p.seat);
      let why: string | undefined;
      if (shown && r.hand && r.won > 0) {
        const empatados = shownHands.filter((x) => x.hand!.score === r.hand!.score);
        const abaixo = shownHands.filter((x) => x.hand!.score < r.hand!.score).sort((a, b) => b.hand!.score - a.hand!.score)[0];
        if (empatados.length > 1) why = "empate: pote dividido";
        else if (abaixo) {
          const outro = this.s.seats[abaixo.seat]?.nickname ?? "o outro";
          const k = kickerDecisivo(r.hand, abaixo.hand!);
          if (abaixo.hand!.category < r.hand.category) why = `${r.hand.detail} vence ${abaixo.hand!.detail} de ${outro}`;
          else if (k) why = `mesma mão de ${outro}, venceu no kicker ${k}`;
          else why = `${r.hand.detail} é maior que ${abaixo.hand!.detail} de ${outro}`;
        }
      }
      if (!showdown && r.won > 0) why = "os outros desistiram";
      return {
        seat: p.seat, nickname: this.s.seats[p.seat]?.nickname ?? "?", won: r.won, net: p.stack - p.startStack,
        handName: shown ? r.hand?.detail : undefined, bestCards: shown ? r.hand?.cards : undefined, why,
        cards: shown ? p.hole.slice() : undefined,
      };
    });
    // Devolve stacks aos lugares.
    for (const p of h.players) {
      const st = this.s.seats[p.seat];
      if (st && st.playerId === p.id) st.stack = p.stack;
    }
    this.s.lastResults = results;
    this.event({ k: "results", results, showdown });

    this.s.nextHandAt = this.s.status === "open" ? Date.now() + (showdown ? NEXT_HAND_SHOWDOWN_MS : NEXT_HAND_FOLD_MS) : null;
    if (c.practice) {
      // Treino: nada vai para o extrato nem para o histórico.
      if (this.s.status !== "open") this.ctx.waitUntil(this.betweenHands().then(() => this.save()).then(() => this.broadcast()));
      return;
    }
    // Grava extrato + histórico (sem cartas que não foram mostradas).
    const handId = `${c.id}-${h.handNo}`;
    const now = Date.now();
    const stmts: Stmt[] = [];
    // Bots somam numa linha só, na conta da Banca dos bots.
    const nets = new Map<string, number>();
    for (const p of h.players) nets.set(ledgerId(p.id), (nets.get(ledgerId(p.id)) ?? 0) + p.stack - p.startStack);
    for (const [playerId, net] of nets) {
      if (net !== 0) {
        stmts.push(ledgerInsert({
          txId: `${handId}`, playerId, account: `table:${c.id}`, delta: net, kind: "hand", ref: handId,
          reason: `Mão #${h.handNo} (${c.name})`, by: "dealer", at: now,
        }));
      }
    }
    const summary = {
      tableName: c.name, smallBlind: h.smallBlind, bigBlind: h.bigBlind, button: h.button, sbSeat: h.sbSeat, bbSeat: h.bbSeat,
      seats: h.players.map((p) => ({ seat: p.seat, playerId: p.id, nickname: this.s.seats[p.seat]?.nickname ?? "?", startStack: p.startStack })),
      log: h.log, results, returned: h.returned, showdown,
    };
    stmts.push({
      sql: "INSERT OR IGNORE INTO hands (id, table_id, hand_no, started_at, ended_at, pot, board, summary) VALUES (?,?,?,?,?,?,?,?)",
      params: [handId, c.id, h.handNo, this.s.handStartedAt, now, totalPot(h), JSON.stringify(h.board), JSON.stringify(summary)],
    });
    for (const p of h.players) {
      const shown = h.shown.includes(p.seat);
      stmts.push({
        sql: "INSERT OR IGNORE INTO hand_players (hand_id, player_id, seat, cards, shown, net) VALUES (?,?,?,?,?,?)",
        // Guarda as cartas de todos; a API só mostra as próprias ou as mostradas no showdown.
        params: [handId, p.id, p.seat, JSON.stringify(p.hole), shown ? 1 : 0, p.stack - p.startStack],
      });
    }
    this.s.outbox.push(stmts);
    this.ctx.waitUntil(this.flushOutbox().then(() => this.save()));
    if (this.s.status !== "open") this.ctx.waitUntil(this.betweenHands().then(() => this.save()).then(() => this.broadcast()));
  }

  /** Entre mãos: saídas, recargas e encerramento. */
  private async betweenHands() {
    const c = this.s.config;
    if (!c || this.busy()) return;
    await this.flushOutbox();
    await this.applyTopups();
    for (let i = 0; i < this.s.seats.length; i++) {
      const st = this.s.seats[i];
      if (!st) continue;
      if (st.leaving || this.s.status === "closed") {
        if (st.stack > 0 && !c.practice) {
          this.s.outbox.push(cashoutStmts(st.playerId, c, st.stack));
        }
        this.event({ k: "info", text: `${st.nickname} saiu da mesa${st.stack > 0 && !c.practice ? ` com ${st.stack} fichas` : ""}.` });
        this.s.seats[i] = null;
      } else if (!c.practice && isBot(st.playerId) && st.stack < c.bigBlind * 10) {
        // Bot quase sem fichas na mesa valendo: devolve o resto à banca e levanta (o "completar" põe outro).
        if (st.stack > 0) this.s.outbox.push(cashoutStmts(st.playerId, c, st.stack, `Bot levantou: ${c.name}`));
        this.event({ k: "info", text: `${st.nickname} levantou${st.stack > 0 ? ` e devolveu ${st.stack} fichas à Banca dos bots` : ""}.` });
        this.s.seats[i] = null;
      } else if (c.practice && isBot(st.playerId) && st.stack < c.bigBlind * 10) {
        st.stack = c.maxBuyIn;
        this.event({ k: "info", text: `${st.nickname} recomprou fichas de treino.` });
      } else if (c.practice && st.stack === 0) {
        st.stack = c.maxBuyIn;
        this.event({ k: "info", text: `${st.nickname} recebeu ${c.maxBuyIn} fichas de treino para continuar.` });
      }
    }
    await this.fillWithBots();
    await this.flushOutbox();
    if (this.s.status === "closed") {
      this.s.nextHandAt = null;
      for (const ws of this.ctx.getWebSockets()) {
        this.send(ws, { t: "event", e: { k: "info", text: "Mesa encerrada." } });
      }
    }
  }

  private async applyTopups() {
    const c = this.s.config;
    if (!c) return;
    await this.flushOutbox();
    for (const st of this.s.seats) {
      if (st && (st.pendingCashout ?? 0) > 0) {
        const amount = Math.min(st.pendingCashout!, st.stack);
        st.pendingCashout = 0;
        if (amount > 0 && !c.practice) {
          st.stack -= amount;
          this.s.outbox.push(cashoutStmts(st.playerId, c, amount, `Fichas guardadas na carteira: ${c.name}`));
          this.event({ k: "info", text: `${st.nickname} guardou ${amount} fichas na carteira.` });
        }
      }
      if (!st || st.pendingTopup <= 0) continue;
      const amount = st.pendingTopup;
      st.pendingTopup = 0;
      if (c.practice) {
        st.stack += amount;
        this.event({ k: "info", text: `${st.nickname} pegou mais ${amount} fichas de treino.` });
        continue;
      }
      const ok = await transfer(this.env.DB, {
        playerId: st.playerId, from: "wallet", to: `table:${c.id}`, amount, kind: "buyin", ref: c.id,
        reason: `Recarga na mesa: ${c.name}`, by: st.playerId,
      });
      if (ok) {
        st.stack += amount;
        this.event({ k: "info", text: `${st.nickname} recebeu ${amount} fichas na mesa.` });
      } else {
        this.event({ k: "info", text: `${st.nickname}: saldo insuficiente para recarga.` });
      }
    }
    await this.flushOutbox();
    this.queueNextHand(1500);
  }

  private async flushOutbox() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.s.outbox.length) {
        const batch = this.s.outbox[0];
        try {
          await this.env.DB.batch(batch.map((x) => this.env.DB.prepare(x.sql).bind(...x.params)));
        } catch (e) {
          console.error("Falha ao gravar no D1, nova tentativa em 5s", e);
          this.s.outboxRetryAt = Date.now() + 5000;
          return;
        }
        this.s.outbox.shift();
      }
      this.s.outboxRetryAt = null;
    } finally {
      this.flushing = false;
    }
  }

  async alarm() {
    const now = Date.now();
    if (this.s.outbox.length && (this.s.outboxRetryAt ?? 0) <= now) await this.flushOutbox();
    const h = this.s.hand;
    if (handActive(h) && h.toAct !== null && this.s.bankEndsAt !== null && now >= this.s.bankEndsAt - 50) {
      const st = this.s.seats[h.toAct];
      if (st && isBot(st.playerId) && !st.leaving) {
        let action: PlayerAction | "auto" = "auto";
        try {
          action = botDecide(h, h.toAct);
        } catch (e) {
          console.error("bot", e);
        }
        try {
          this.act(h.toAct, action, false);
        } catch {
          this.act(h.toAct, "auto", true);
        }
      } else {
        if (st) st.timeBank = this.s.turnEndsAt !== null && this.s.bankEndsAt > this.s.turnEndsAt ? 0 : st.timeBank;
        this.act(h.toAct, "auto", true);
      }
      this.runAutoTurns();
    }
    if (this.s.reveal && now >= this.s.reveal.at - 50) this.stepReveal();
    if (!this.busy() && this.s.nextHandAt !== null && now >= this.s.nextHandAt - 50) {
      this.s.nextHandAt = null;
      await this.betweenHands();
      if (this.s.status === "open") this.startNewHand();
    }
    await this.save();
    this.broadcast();
  }

  // ---------- Visões e envio ----------

  private event(e: TableEvent) {
    this.broadcastRaw({ t: "event", e });
  }

  private pushChat(m: ChatMsg) {
    this.recentChat.push(m);
    if (this.recentChat.length > 50) this.recentChat.shift();
    // Só os 3 áudios mais recentes ficam guardados; os antigos viram "áudio expirado".
    let voices = 0;
    for (let k = this.recentChat.length - 1; k >= 0; k--) {
      const x = this.recentChat[k];
      if (x.voice && ++voices > 3) this.recentChat[k] = { ...x, voice: undefined, text: "🎤 Áudio (expirado)" };
    }
    this.broadcastRaw({ t: "chat", ...m });
  }

  private broadcastRaw(m: ServerMsg) {
    const data = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(data);
      } catch {
        /* conexão fechando */
      }
    }
  }

  private send(ws: WebSocket, m: ServerMsg) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      /* ignore */
    }
  }

  private broadcast() {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Att | null;
      if (att) this.send(ws, { t: "state", view: this.viewFor(att.pid, att) });
    }
  }

  /** Visão da mesa para um jogador: nunca inclui cartas fechadas de outros. */
  viewFor(pid: string, att?: Att): TableView {
    const c = this.s.config!;
    const h = this.s.hand;
    const revealing = !!h && !!this.s.reveal;
    const showdownDone = !!h && h.street === "complete" && !revealing;
    const wonOf = (seat: number) => h?.results?.find((x) => x.seat === seat)?.won ?? 0;
    const seats: (SeatView | null)[] = this.s.seats.map((st, i) => {
      if (!st) return null;
      // Só associa a mão a quem estava sentado nela (lugar pode ter mudado de dono).
      const hp = h?.players.find((p) => p.seat === i && p.id === st.playerId);
      const isMine = st.playerId === pid;
      const revealed = !!hp && (showdownDone || revealing) && h!.shown.includes(i);
      return {
        seat: i,
        playerId: st.playerId,
        nickname: st.nickname,
        avatar: st.avatar,
        stack: hp && revealing ? hp.stack - wonOf(i) : hp && !showdownDone ? hp.stack : st.stack,
        bet: hp && !showdownDone && !revealing ? hp.bet : 0,
        inHand: !!hp && !showdownDone,
        folded: !!hp?.folded,
        allIn: !!hp?.allIn && !showdownDone,
        // (na revelação, quem ficou na mão segue marcado como all-in)
        connected: this.connected(st.playerId),
        sittingOut: st.sitOut || st.away,
        leaving: st.leaving,
        hasCards: !!hp && (!showdownDone || revealed || isMine),
        cards: hp && (isMine || revealed) ? hp.hole.slice() : null,
        timeBank: st.timeBank,
      };
    });
    const mySeat = this.seatOf(pid);
    const legal = handActive(h) && h.toAct !== null && h.toAct === mySeat ? legalActions(h) : null;
    // Potes das ruas já fechadas (as apostas da rodada atual aparecem na frente de cada um).
    const pots = h
      ? buildPots(h.players.map((p) => ({ seat: p.seat, committed: p.committed - p.bet, folded: p.folded }))).map((p) => p.amount)
      : [];
    return {
      tableId: c.id, name: c.name, status: this.s.status, smallBlind: c.smallBlind, bigBlind: c.bigBlind,
      maxSeats: c.maxSeats, minBuyIn: c.minBuyIn, maxBuyIn: c.maxBuyIn, actionSeconds: c.actionSeconds,
      practice: !!c.practice,
      fillBots: !!c.fillBots,
      allowBots: !!c.allowBots,
      canManageBots: att ? this.canManageBots(att) : false,
      seats,
      handNo: this.s.handNo,
      street: revealing ? "showdown" : h?.street ?? null,
      board: h ? h.board.slice(0, revealing ? this.s.reveal!.board : 5) : [],
      pots: showdownDone ? [] : pots,
      totalPot: h && !showdownDone ? totalPot(h) : 0,
      button: h?.button ?? this.s.button,
      sbSeat: h?.sbSeat ?? null,
      bbSeat: h?.bbSeat ?? null,
      toAct: handActive(h) ? h.toAct : null,
      turnEndsAt: handActive(h) ? this.s.turnEndsAt : null,
      bankEndsAt: handActive(h) ? this.s.bankEndsAt : null,
      lastResults: this.s.lastResults,
      you: {
        playerId: pid, seat: mySeat, legal,
        pendingTopup: mySeat !== null ? this.s.seats[mySeat]!.pendingTopup : 0,
        pendingCashout: mySeat !== null ? this.s.seats[mySeat]!.pendingCashout ?? 0 : 0,
      },
      serverTime: Date.now(),
    };
  }
}

class UserError extends Error {}

function ledgerInsert(e: { txId: string; playerId: string; account: string; delta: number; kind: string; ref: string | null; reason: string; by: string; at: number }): Stmt {
  // Idempotente: não duplica se a mesma linha (tx, conta, jogador) já existe.
  return {
    sql: `INSERT INTO ledger (tx_id, player_id, account, delta, kind, ref, reason, created_by, created_at)
          SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM ledger WHERE tx_id=? AND player_id=? AND account=?)`,
    params: [e.txId, e.playerId, e.account, e.delta, e.kind, e.ref, e.reason, e.by, e.at, e.txId, e.playerId, e.account],
  };
}

function cashoutStmts(playerId: string, c: Config, amount: number, reason = `Saída da mesa: ${c.name}`): Stmt[] {
  const txId = randomId();
  const at = Date.now();
  const base = { txId, playerId: ledgerId(playerId), kind: "cashout", ref: c.id, reason, by: "dealer", at };
  return [
    ledgerInsert({ ...base, account: `table:${c.id}`, delta: -amount }),
    ledgerInsert({ ...base, account: "wallet", delta: amount }),
  ];
}
