import { DurableObject } from 'cloudflare:workers';
import { EMPTY_INPUT, FIXED_DT, SERVER_SNAPSHOT_HZ } from '../shared/constants';
import { encodeWorldDelta } from '../shared/net/deltaSnapshot';
import { createWorld, resetToCheckpoint, stepSimulation } from '../shared/sim/simulation';
import type {
  C2SMessage,
  ChapterId,
  InputState,
  Role,
  RoomStatePayload,
  S2CMessage,
  WorldState,
} from '../shared/types';

export interface Env {
  ASSETS: Fetcher;
  GAME_ROOMS: DurableObjectNamespace<GameRoom>;
}

interface Member {
  id: string;
  token: string;
  name: string;
  role: Role;
  ws: WebSocket | null;
  httpMode: boolean;
  lastSeenAt: number;
  outbox: S2CMessage[];
  connected: boolean;
  ready: boolean;
  disconnectedAt: number;
  lastSeq: number;
  pendingSeq: number | null;
  input: InputState;
  pendingJumpPressed: boolean;
  pendingSkill1Pressed: boolean;
  pendingSkill2Pressed: boolean;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class GameRoom extends DurableObject<Env> {
  private code = '';
  private chapterId: ChapterId = 'ch1_shed';
  private phase: 'lobby' | 'playing' = 'lobby';
  private hostId = '';
  private members: Member[] = [];
  private wsToMember = new Map<WebSocket, Member>();
  private world: WorldState | null = null;
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private lastStepMs = 0;
  private accumulator = 0;
  private snapshotTimer = 0;
  private origin = '';

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          key TEXT PRIMARY KEY,
          val TEXT NOT NULL
        )
      `);
      const rows = this.ctx.storage.sql
        .exec<{ key: string; val: string }>('SELECT key, val FROM room_meta')
        .toArray();
      for (const r of rows) {
        if (r.key === 'code') this.code = r.val;
        if (r.key === 'chapterId') this.chapterId = r.val as ChapterId;
      }
    });
  }

  private persistMeta(): void {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO room_meta (key, val) VALUES (?, ?), (?, ?)',
      'code',
      this.code,
      'chapterId',
      this.chapterId
    );
  }

  private sendWs(ws: WebSocket | null, msg: S2CMessage): void {
    if (!ws) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket closing
    }
  }

  private deliverToMember(m: Member, msg: S2CMessage): void {
    if (m.ws) {
      this.sendWs(m.ws, msg);
      return;
    }
    if (m.httpMode && m.connected) {
      if (msg.type === 'world_delta') {
        const idx = m.outbox.findIndex((x) => x.type === 'world_delta');
        if (idx >= 0) {
          m.outbox[idx] = msg;
          return;
        }
      }
      m.outbox.push(msg);
      if (m.outbox.length > 20) m.outbox.shift();
    }
  }

  private roomPayload(): RoomStatePayload {
    const shareUrls = this.origin && this.code ? [`${this.origin}/?room=${this.code}`] : [];
    return {
      code: this.code,
      chapterId: this.chapterId,
      phase: this.phase,
      hostId: this.hostId,
      lanUrls: shareUrls,
      members: this.members.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        connected: m.connected,
        ready: m.ready,
        isHost: m.id === this.hostId,
      })),
    };
  }

  private broadcast(msg: S2CMessage): void {
    for (const m of this.members) {
      if (m.connected) this.deliverToMember(m, msg);
    }
  }

  private advanceSimulation(): void {
    const now = Date.now();
    if (!this.lastStepMs) this.lastStepMs = now;
    const dt = Math.min(0.06, Math.max(0, (now - this.lastStepMs) / 1000));
    this.lastStepMs = now;

    // Expire HTTP-polled members silent for >12s & drop stale disconnected members after 30s
    for (const m of this.members) {
      if (m.httpMode && m.connected && now - m.lastSeenAt > 12_000) {
        m.connected = false;
        m.disconnectedAt = now;
        m.input = { ...EMPTY_INPUT };
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
      }
    }

    const before = this.members.length;
    this.members = this.members.filter((m) => m.connected || now - m.disconnectedAt < 30_000);
    if (this.members.length !== before && this.members.length > 0) {
      if (!this.members.some((m) => m.id === this.hostId)) {
        this.hostId = this.members[0].id;
      }
      this.broadcast({ type: 'room_state', room: this.roomPayload() });
    }

    if (this.phase !== 'playing' || !this.world || this.members.every((m) => !m.connected)) {
      this.stopLoop();
      return;
    }

    if (dt <= 0.001) return;

    const snapshotInterval = 1 / SERVER_SNAPSHOT_HZ;
    this.accumulator = Math.min(0.12, this.accumulator + dt);
    const p1m = this.members.find((m) => m.role === 'p1');
    const p2m = this.members.find((m) => m.role === 'p2');

    while (this.accumulator >= FIXED_DT) {
      this.accumulator -= FIXED_DT;
      const consume = (m: Member | undefined): InputState => {
        if (!m || !m.connected) return { ...EMPTY_INPUT };
        if (m.pendingSeq !== null) {
          m.lastSeq = m.pendingSeq;
          m.pendingSeq = null;
        } else if (m.lastSeq > 0) {
          m.lastSeq += 1;
        }
        const out: InputState = {
          ...m.input,
          jumpPressed: m.pendingJumpPressed,
          skill1Pressed: m.pendingSkill1Pressed,
          skill2Pressed: m.pendingSkill2Pressed,
        };
        m.pendingJumpPressed = false;
        m.pendingSkill1Pressed = false;
        m.pendingSkill2Pressed = false;
        return out;
      };

      stepSimulation(this.world, consume(p1m), consume(p2m), FIXED_DT);

      if (this.world.arcadeTriggerChapter) {
        this.chapterId = this.world.arcadeTriggerChapter;
        this.world = createWorld(this.chapterId);
        this.persistMeta();
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
        this.broadcast({ type: 'world_snapshot', seq: 0, serverTick: 0, world: this.world });
        break;
      }
    }

    if (this.world.events.length > 0) {
      const evs = this.world.events.splice(0, this.world.events.length);
      this.broadcast({ type: 'sim_events', events: evs });
    }

    this.snapshotTimer += dt;
    if (this.snapshotTimer >= snapshotInterval) {
      this.snapshotTimer = 0;
      const delta = encodeWorldDelta(this.world);
      for (const m of this.members) {
        if (m.connected) {
          this.deliverToMember(m, {
            type: 'world_delta',
            seq: m.lastSeq,
            d: delta,
          });
        }
      }
    }
  }

  private ensureLoop(): void {
    if (this.phase !== 'playing' || !this.world || this.members.every((m) => !m.connected)) {
      this.stopLoop();
      return;
    }
    if (this.loopTimer !== null) return;
    this.lastStepMs = Date.now();
    this.loopTimer = setInterval(() => this.advanceSimulation(), 16);
  }

  private stopLoop(): void {
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.origin = url.origin;

    const codeFromPath = url.pathname.split('/').pop()?.toUpperCase() || '';
    if (codeFromPath && codeFromPath.length === 4 && !this.code) {
      this.code = codeFromPath;
      this.persistMeta();
    }

    // Universal HTTP/2 & HTTP/3 Fast-RPC Fallback (100% immune to carrier/WebView WebSocket blocking & China evening-peak WS drops!)
    if (url.pathname.startsWith('/api/room-rpc/') && request.method === 'POST') {
      let body: { token?: string; msgs?: C2SMessage[] };
      try {
        body = (await request.json()) as { token?: string; msgs?: C2SMessage[] };
      } catch {
        return Response.json({ messages: [{ type: 'error', message: '无效请求' }] }, { status: 400 });
      }

      const directReplies: S2CMessage[] = [];
      let member = body.token ? this.members.find((m) => m.token === body.token) ?? null : null;
      if (member) {
        member.httpMode = true;
        member.connected = true;
        member.disconnectedAt = 0;
        member.lastSeenAt = Date.now();
      }

      for (const msg of body.msgs ?? []) {
        member = this.handleClientMessage(msg, null, member, (reply) => directReplies.push(reply));
      }

      this.advanceSimulation();

      if (member && member.outbox.length > 0) {
        directReplies.push(...member.outbox.splice(0, member.outbox.length));
      } else if (member && this.phase === 'playing' && this.world && !directReplies.some((r) => r.type === 'world_delta' || r.type === 'world_snapshot')) {
        directReplies.push({
          type: 'world_delta',
          seq: member.lastSeq,
          d: encodeWorldDelta(this.world),
        });
      }

      return Response.json({ messages: directReplies });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return Response.json({ ok: true, code: this.code, members: this.members.length, phase: this.phase });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    let msg: C2SMessage;
    try {
      msg = JSON.parse(text) as C2SMessage;
    } catch {
      this.sendWs(ws, { type: 'error', message: '无效的消息格式' });
      return;
    }
    const existing = this.wsToMember.get(ws) ?? null;
    if (existing) existing.lastSeenAt = Date.now();
    this.handleClientMessage(msg, ws, existing, (reply) => this.sendWs(ws, reply));
  }

  private handleClientMessage(
    msg: C2SMessage,
    ws: WebSocket | null,
    currentMember: Member | null,
    replyDirect: (m: S2CMessage) => void
  ): Member | null {
    if (msg.type === 'ping') {
      replyDirect({ type: 'pong', t: msg.t, serverTime: Date.now() });
      return currentMember;
    }

    if (msg.type === 'create_room') {
      if (!this.code) this.code = generateCode();
      this.chapterId = msg.chapterId || this.chapterId || 'ch1_shed';
      const requestedRole: Role = msg.preferredRole === 'p2' ? 'p2' : 'p1';
      const existingRole =
        this.members.length > 0 ? (this.members[0].role === 'p1' ? 'p2' : 'p1') : requestedRole;
      if (this.members.length >= 2) {
        const stale = this.members.find((m) => !m.connected);
        if (!stale) {
          replyDirect({ type: 'error', message: `房间 ${this.code} 已满（2/2）` });
          return currentMember;
        }
        this.members = this.members.filter((m) => m.id !== stale.id);
      }
      const member: Member = {
        id: randomHex(4),
        token: randomHex(10),
        name: (msg.name || (existingRole === 'p1' ? '星凛' : '小梅')).trim().slice(0, 16),
        role: existingRole,
        ws,
        httpMode: ws === null,
        lastSeenAt: Date.now(),
        outbox: [],
        connected: true,
        ready: true,
        disconnectedAt: 0,
        lastSeq: 0,
        pendingSeq: null,
        input: { ...EMPTY_INPUT },
        pendingJumpPressed: false,
        pendingSkill1Pressed: false,
        pendingSkill2Pressed: false,
      };
      this.members.push(member);
      if (!this.hostId || !this.members.some((m) => m.id === this.hostId)) {
        this.hostId = member.id;
      }
      if (ws) this.wsToMember.set(ws, member);
      this.persistMeta();
      replyDirect({
        type: 'welcome',
        memberId: member.id,
        token: member.token,
        role: member.role,
        code: this.code,
        room: this.roomPayload(),
      });
      this.broadcast({ type: 'room_state', room: this.roomPayload() });
      return member;
    }

    if (msg.type === 'join_room') {
      const code = (msg.code || this.code || '').trim().toUpperCase();
      if (!this.code) this.code = code;
      if (this.members.length === 0) {
        const member: Member = {
          id: randomHex(4),
          token: randomHex(10),
          name: (msg.name || '星凛').trim().slice(0, 16),
          role: 'p1',
          ws,
          httpMode: ws === null,
          lastSeenAt: Date.now(),
          outbox: [],
          connected: true,
          ready: true,
          disconnectedAt: 0,
          lastSeq: 0,
          pendingSeq: null,
          input: { ...EMPTY_INPUT },
          pendingJumpPressed: false,
          pendingSkill1Pressed: false,
          pendingSkill2Pressed: false,
        };
        this.members = [member];
        this.hostId = member.id;
        if (ws) this.wsToMember.set(ws, member);
        this.persistMeta();
        replyDirect({
          type: 'welcome',
          memberId: member.id,
          token: member.token,
          role: member.role,
          code: this.code,
          room: this.roomPayload(),
        });
        return member;
      }
      if (this.members.length >= 2) {
        const stale = this.members.find((m) => !m.connected);
        if (!stale) {
          replyDirect({ type: 'error', message: `房间 ${this.code} 已满（2/2）` });
          return currentMember;
        }
        this.members = this.members.filter((m) => m.id !== stale.id);
      }
      const role: Role = this.members[0]?.role === 'p1' ? 'p2' : 'p1';
      const member: Member = {
        id: randomHex(4),
        token: randomHex(10),
        name: (msg.name || (role === 'p1' ? '星凛' : '小梅')).trim().slice(0, 16),
        role,
        ws,
        httpMode: ws === null,
        lastSeenAt: Date.now(),
        outbox: [],
        connected: true,
        ready: true,
        disconnectedAt: 0,
        lastSeq: 0,
        pendingSeq: null,
        input: { ...EMPTY_INPUT },
        pendingJumpPressed: false,
        pendingSkill1Pressed: false,
        pendingSkill2Pressed: false,
      };
      this.members.push(member);
      if (ws) this.wsToMember.set(ws, member);
      replyDirect({
        type: 'welcome',
        memberId: member.id,
        token: member.token,
        role: member.role,
        code: this.code,
        room: this.roomPayload(),
      });
      this.broadcast({ type: 'room_state', room: this.roomPayload() });
      if (this.phase === 'playing' && this.world) {
        replyDirect({ type: 'world_snapshot', seq: 0, serverTick: this.world.tick, world: this.world });
        this.ensureLoop();
      }
      return member;
    }

    if (msg.type === 'reconnect') {
      const member = this.members.find((m) => m.token === msg.token);
      if (!member) {
        replyDirect({ type: 'error', message: '重连令牌已失效，请重新加入房间' });
        return null;
      }
      member.ws = ws;
      member.httpMode = ws === null;
      member.lastSeenAt = Date.now();
      member.connected = true;
      member.disconnectedAt = 0;
      if (ws) this.wsToMember.set(ws, member);
      replyDirect({
        type: 'welcome',
        memberId: member.id,
        token: member.token,
        role: member.role,
        code: this.code,
        room: this.roomPayload(),
      });
      this.broadcast({ type: 'room_state', room: this.roomPayload() });
      if (this.phase === 'playing' && this.world) {
        replyDirect({ type: 'world_snapshot', seq: member.lastSeq, serverTick: this.world.tick, world: this.world });
        this.ensureLoop();
      }
      return member;
    }

    if (!currentMember) return null;

    switch (msg.type) {
      case 'swap_role': {
        if (this.members.length === 2) {
          const tmp = this.members[0].role;
          this.members[0].role = this.members[1].role;
          this.members[1].role = tmp;
        } else {
          currentMember.role = currentMember.role === 'p1' ? 'p2' : 'p1';
        }
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
        break;
      }
      case 'select_chapter': {
        this.chapterId = msg.chapterId;
        this.persistMeta();
        if (this.phase === 'playing') {
          this.world = createWorld(this.chapterId);
          for (const m of this.members) {
            m.lastSeq = 0;
            m.pendingSeq = null;
          }
          this.broadcast({ type: 'world_snapshot', seq: 0, serverTick: 0, world: this.world });
        }
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
        break;
      }
      case 'set_ready': {
        currentMember.ready = msg.ready;
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
        break;
      }
      case 'start_game': {
        this.phase = 'playing';
        this.world = createWorld(this.chapterId);
        this.accumulator = 0;
        this.snapshotTimer = 0;
        this.lastStepMs = Date.now();
        for (const m of this.members) {
          m.lastSeq = 0;
          m.pendingSeq = null;
        }
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
        this.broadcast({ type: 'world_snapshot', seq: 0, serverTick: 0, world: this.world });
        this.ensureLoop();
        break;
      }
      case 'return_lobby': {
        this.phase = 'lobby';
        this.world = null;
        this.stopLoop();
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
        break;
      }
      case 'restart_checkpoint': {
        if (this.world) {
          if (this.world.status !== 'playing') this.world = createWorld(this.chapterId);
          else resetToCheckpoint(this.world);
          for (const m of this.members) {
            m.lastSeq = 0;
            m.pendingSeq = null;
          }
          this.broadcast({ type: 'world_snapshot', seq: 0, serverTick: this.world.tick, world: this.world });
        }
        break;
      }
      case 'next_chapter': {
        const next = this.world?.clearStats?.nextChapter;
        if (next) {
          this.chapterId = next;
          this.world = createWorld(next);
          this.persistMeta();
          for (const m of this.members) {
            m.lastSeq = 0;
            m.pendingSeq = null;
          }
          this.broadcast({ type: 'room_state', room: this.roomPayload() });
          this.broadcast({ type: 'world_snapshot', seq: 0, serverTick: 0, world: this.world });
        }
        break;
      }
      case 'input': {
        currentMember.pendingSeq = msg.seq;
        currentMember.input = msg.input;
        if (msg.input.jumpPressed) currentMember.pendingJumpPressed = true;
        if (msg.input.skill1Pressed) currentMember.pendingSkill1Pressed = true;
        if (msg.input.skill2Pressed) currentMember.pendingSkill2Pressed = true;
        break;
      }
      case 'rtc_signal': {
        for (const other of this.members) {
          if (other.id !== currentMember.id && other.connected) {
            this.deliverToMember(other, {
              type: 'rtc_signal',
              fromRole: currentMember.role,
              payload: msg.payload,
            });
          }
        }
        break;
      }
      case 'emote': {
        if (this.world) {
          const p = this.world.players[currentMember.role];
          p.emote = msg.emote;
          p.emoteTimer = 2.6;
          this.broadcast({
            type: 'sim_events',
            events: [{ type: 'emote', x: p.x, y: p.y + 1.8, z: p.z, role: currentMember.role, emote: msg.emote }],
          });
        }
        break;
      }
    }
    return currentMember;
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.detach(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.detach(ws);
  }

  private detach(ws: WebSocket): void {
    const member = this.wsToMember.get(ws);
    if (!member) return;
    this.wsToMember.delete(ws);
    if (member.ws === ws) {
      member.ws = null;
      if (!member.httpMode) {
        member.connected = false;
        member.disconnectedAt = Date.now();
        member.input = { ...EMPTY_INPUT };
        if (this.members.every((m) => !m.connected)) {
          this.stopLoop();
        }
        this.broadcast({ type: 'room_state', room: this.roomPayload() });
      }
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, runtime: 'cloudflare-workers' });
    }

    if (url.pathname === '/api/lan-info') {
      return Response.json({ urls: [] });
    }

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      const code = generateCode();
      return Response.json({ code });
    }

    if (url.pathname.startsWith('/ws/room/') || url.pathname.startsWith('/api/room-rpc/')) {
      const code = (url.pathname.split('/').pop() || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(code)) {
        return new Response('Invalid room code', { status: 400 });
      }
      const stub = env.GAME_ROOMS.getByName(code);
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
