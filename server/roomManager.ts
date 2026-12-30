import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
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

interface Room {
  code: string;
  chapterId: ChapterId;
  phase: 'lobby' | 'playing';
  hostId: string;
  members: Member[];
  world: WorldState | null;
  accumulator: number;
  snapshotTimer: number;
  lastTickAt: number;
  emptyAt: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  private rooms = new Map<string, Room>();
  private socketToMember = new Map<WebSocket, { room: Room; member: Member }>();
  private lanUrls: string[];
  private loopTimer: NodeJS.Timeout | null = null;
  private lastStepMs = Date.now();

  constructor(lanUrls: string[]) {
    this.lanUrls = lanUrls;
    this.startLoop();
  }

  public setLanUrls(urls: string[]): void {
    this.lanUrls = urls;
  }

  public destroy(): void {
    if (this.loopTimer) clearInterval(this.loopTimer);
    this.loopTimer = null;
  }

  public getStats(): { rooms: number; connections: number } {
    return { rooms: this.rooms.size, connections: this.socketToMember.size };
  }

  private generateCode(): string {
    for (let i = 0; i < 40; i++) {
      let c = '';
      for (let k = 0; k < 4; k++) {
        c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      }
      if (!this.rooms.has(c)) return c;
    }
    return crypto.randomBytes(2).toString('hex').toUpperCase();
  }

  private send(ws: WebSocket | null, msg: S2CMessage): void {
    if (!ws || ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket closing
    }
  }

  private roomPayload(room: Room): RoomStatePayload {
    return {
      code: room.code,
      chapterId: room.chapterId,
      phase: room.phase,
      hostId: room.hostId,
      lanUrls: this.lanUrls.map((u) => `${u}/?room=${room.code}`),
      members: room.members.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        connected: m.connected,
        ready: m.ready,
        isHost: m.id === room.hostId,
      })),
    };
  }

  private deliverToMember(m: Member, msg: S2CMessage): void {
    if (m.ws && m.ws.readyState === 1) {
      this.send(m.ws, msg);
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

  private broadcast(room: Room, msg: S2CMessage): void {
    for (const m of room.members) {
      if (m.connected) this.deliverToMember(m, msg);
    }
  }

  private makeMember(ws: WebSocket | null, name: string, role: Role, httpMode = false): Member {
    return {
      id: crypto.randomUUID().slice(0, 8),
      token: crypto.randomBytes(10).toString('hex'),
      name: name.trim().slice(0, 16) || (role === 'p1' ? '星凛' : '小梅'),
      role,
      ws,
      httpMode,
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
  }

  public handleHttpRpc(
    rawCode: string,
    token: string | undefined,
    msgs: C2SMessage[]
  ): { ok: true; token: string; messages: S2CMessage[] } {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    let member = token && room ? room.members.find((m) => m.token === token) ?? null : null;
    if (member) {
      member.httpMode = true;
      member.lastSeenAt = Date.now();
      member.connected = true;
      member.disconnectedAt = 0;
    }
    const directReplies: S2CMessage[] = [];
    for (const msg of msgs) {
      const res = this.processMessageCore(null, msg, code, member, (reply) => directReplies.push(reply), true);
      if (res) member = res;
    }
    if (member && member.outbox.length > 0) {
      directReplies.push(...member.outbox.splice(0, member.outbox.length));
    }
    return { ok: true, token: member?.token ?? token ?? '', messages: directReplies };
  }

  public handleMessage(ws: WebSocket, raw: string, preferredCode?: string): void {
    let msg: C2SMessage;
    try {
      msg = JSON.parse(raw) as C2SMessage;
    } catch {
      this.send(ws, { type: 'error', message: '无效的消息格式' });
      return;
    }
    const existing = this.socketToMember.get(ws)?.member ?? null;
    this.processMessageCore(ws, msg, preferredCode, existing, (reply) => this.send(ws, reply), false);
  }

  private processMessageCore(
    ws: WebSocket | null,
    msg: C2SMessage,
    preferredCode: string | undefined,
    currentMember: Member | null,
    replyFn: (msg: S2CMessage) => void,
    httpMode: boolean
  ): Member | null {
    if (msg.type === 'ping') {
      replyFn({ type: 'pong', t: msg.t, serverTime: Date.now() });
      return currentMember;
    }

    if (msg.type === 'create_room') {
      if (ws) this.detachSocket(ws);
      const cleanPref = (preferredCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const code = cleanPref.length >= 4 && !this.rooms.has(cleanPref) ? cleanPref : this.generateCode();
      const initRole: Role = msg.preferredRole === 'p2' ? 'p2' : 'p1';
      const member = this.makeMember(ws, msg.name || (initRole === 'p1' ? '星凛' : '小梅'), initRole, httpMode);
      const room: Room = {
        code,
        chapterId: msg.chapterId || 'ch1_shed',
        phase: 'lobby',
        hostId: member.id,
        members: [member],
        world: null,
        accumulator: 0,
        snapshotTimer: 0,
        lastTickAt: Date.now(),
        emptyAt: 0,
      };
      this.rooms.set(code, room);
      if (ws) this.socketToMember.set(ws, { room, member });
      replyFn({
        type: 'welcome',
        memberId: member.id,
        token: member.token,
        role: member.role,
        code,
        room: this.roomPayload(room),
      });
      return member;
    }

    if (msg.type === 'join_room') {
      const code = (msg.code || preferredCode || '').trim().toUpperCase();
      const room = this.rooms.get(code);
      if (!room) {
        replyFn({ type: 'error', message: `房间 ${code} 不存在或已过期` });
        return currentMember;
      }
      if (room.members.length >= 2) {
        const stale = room.members.find((m) => !m.connected);
        if (!stale) {
          replyFn({ type: 'error', message: `房间 ${code} 已满（2/2）` });
          return currentMember;
        }
        room.members = room.members.filter((m) => m.id !== stale.id);
      }
      if (ws) this.detachSocket(ws);
      const takenRole = room.members[0]?.role;
      const role: Role = takenRole === 'p1' ? 'p2' : 'p1';
      const member = this.makeMember(ws, msg.name || (role === 'p1' ? '星凛' : '小梅'), role, httpMode);
      room.members.push(member);
      room.emptyAt = 0;
      if (ws) this.socketToMember.set(ws, { room, member });
      replyFn({
        type: 'welcome',
        memberId: member.id,
        token: member.token,
        role: member.role,
        code,
        room: this.roomPayload(room),
      });
      this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
      if (room.phase === 'playing' && room.world) {
        replyFn({
          type: 'world_snapshot',
          seq: member.lastSeq,
          serverTick: room.world.tick,
          world: room.world,
        });
      }
      return member;
    }

    if (msg.type === 'reconnect') {
      const code = (msg.code || preferredCode || '').trim().toUpperCase();
      const room = this.rooms.get(code);
      const member = room?.members.find((m) => m.token === msg.token);
      if (!room || !member) {
        replyFn({ type: 'error', message: '重连令牌已失效，请重新加入房间' });
        return currentMember;
      }
      if (ws) {
        this.detachSocket(ws);
        member.ws = ws;
        member.httpMode = false;
        this.socketToMember.set(ws, { room, member });
      } else {
        member.httpMode = true;
        member.lastSeenAt = Date.now();
      }
      member.connected = true;
      member.disconnectedAt = 0;
      room.emptyAt = 0;
      replyFn({
        type: 'welcome',
        memberId: member.id,
        token: member.token,
        role: member.role,
        code,
        room: this.roomPayload(room),
      });
      this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
      if (room.phase === 'playing' && room.world) {
        replyFn({
          type: 'world_snapshot',
          seq: member.lastSeq,
          serverTick: room.world.tick,
          world: room.world,
        });
      }
      return member;
    }

    const room = ws
      ? this.socketToMember.get(ws)?.room
      : preferredCode
        ? this.rooms.get(preferredCode.trim().toUpperCase())
        : undefined;
    const member = ws ? this.socketToMember.get(ws)?.member ?? null : currentMember;
    if (!room || !member) return currentMember;

    switch (msg.type) {
      case 'swap_role': {
        if (room.members.length === 2) {
          const [a, b] = room.members;
          const tmp = a.role;
          a.role = b.role;
          b.role = tmp;
        } else {
          member.role = member.role === 'p1' ? 'p2' : 'p1';
        }
        this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
        break;
      }
      case 'select_chapter': {
        room.chapterId = msg.chapterId;
        if (room.phase === 'playing') {
          room.world = createWorld(room.chapterId);
          for (const m of room.members) {
            m.lastSeq = 0;
            m.pendingSeq = null;
          }
          this.broadcast(room, { type: 'world_snapshot', seq: 0, serverTick: 0, world: room.world });
        }
        this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
        break;
      }
      case 'set_ready': {
        member.ready = msg.ready;
        this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
        break;
      }
      case 'start_game': {
        room.phase = 'playing';
        room.world = createWorld(room.chapterId);
        room.accumulator = 0;
        room.snapshotTimer = 0;
        for (const m of room.members) {
          m.lastSeq = 0;
          m.pendingSeq = null;
        }
        this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
        this.broadcast(room, { type: 'world_snapshot', seq: 0, serverTick: 0, world: room.world });
        break;
      }
      case 'return_lobby': {
        room.phase = 'lobby';
        room.world = null;
        this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
        break;
      }
      case 'restart_checkpoint': {
        if (room.world) {
          if (room.world.status !== 'playing') {
            room.world = createWorld(room.chapterId);
          } else {
            resetToCheckpoint(room.world);
          }
          for (const m of room.members) {
            m.lastSeq = 0;
            m.pendingSeq = null;
          }
          this.broadcast(room, {
            type: 'world_snapshot',
            seq: 0,
            serverTick: room.world.tick,
            world: room.world,
          });
        }
        break;
      }
      case 'next_chapter': {
        const next = room.world?.clearStats?.nextChapter;
        if (next) {
          room.chapterId = next;
          room.world = createWorld(next);
          for (const m of room.members) {
            m.lastSeq = 0;
            m.pendingSeq = null;
          }
          this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
          this.broadcast(room, { type: 'world_snapshot', seq: 0, serverTick: 0, world: room.world });
        }
        break;
      }
      case 'input': {
        member.pendingSeq = msg.seq;
        member.input = msg.input;
        if (msg.input.jumpPressed) member.pendingJumpPressed = true;
        if (msg.input.skill1Pressed) member.pendingSkill1Pressed = true;
        if (msg.input.skill2Pressed) member.pendingSkill2Pressed = true;
        break;
      }
      case 'rtc_signal': {
        for (const other of room.members) {
          if (other.id !== member.id && other.connected) {
            this.deliverToMember(other, {
              type: 'rtc_signal',
              fromRole: member.role,
              payload: msg.payload,
            });
          }
        }
        break;
      }
      case 'emote': {
        if (room.world) {
          const p = room.world.players[member.role];
          p.emote = msg.emote;
          p.emoteTimer = 2.6;
          this.broadcast(room, {
            type: 'sim_events',
            events: [{ type: 'emote', x: p.x, y: p.y + 1.8, z: p.z, role: member.role, emote: msg.emote }],
          });
        }
        break;
      }
    }
    return member;
  }

  public handleDisconnect(ws: WebSocket): void {
    this.detachSocket(ws);
  }

  private detachSocket(ws: WebSocket): void {
    const entry = this.socketToMember.get(ws);
    if (!entry) return;
    const { room, member } = entry;
    this.socketToMember.delete(ws);
    if (member.ws === ws) {
      member.ws = null;
      member.connected = false;
      member.disconnectedAt = Date.now();
      member.input = { ...EMPTY_INPUT };
      // If everyone disconnected, mark room for cleanup
      if (room.members.every((m) => !m.connected)) {
        room.emptyAt = Date.now();
      }
      this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
    }
  }

  private startLoop(): void {
    const snapshotInterval = 1 / SERVER_SNAPSHOT_HZ;
    this.lastStepMs = Date.now();

    this.loopTimer = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.05, (now - this.lastStepMs) / 1000);
      this.lastStepMs = now;

      for (const [code, room] of this.rooms) {
        for (const m of room.members) {
          if (m.httpMode && m.connected && now - m.lastSeenAt > 12_000) {
            m.connected = false;
            m.disconnectedAt = now;
            m.input = { ...EMPTY_INPUT };
            if (room.members.every((x) => !x.connected)) room.emptyAt = now;
          }
        }
        // Cleanup rooms empty for > 90s
        if (room.emptyAt > 0 && now - room.emptyAt > 90_000) {
          this.rooms.delete(code);
          continue;
        }
        // Drop disconnected members after 30s grace window
        const before = room.members.length;
        room.members = room.members.filter((m) => m.connected || now - m.disconnectedAt < 30_000);
        if (room.members.length !== before && room.members.length > 0) {
          if (!room.members.some((m) => m.id === room.hostId)) {
            room.hostId = room.members[0].id;
          }
          this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
        }

        if (room.phase !== 'playing' || !room.world) continue;

        room.accumulator += dt;
        const p1m = room.members.find((m) => m.role === 'p1');
        const p2m = room.members.find((m) => m.role === 'p2');

        while (room.accumulator >= FIXED_DT) {
          room.accumulator -= FIXED_DT;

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

          stepSimulation(room.world, consume(p1m), consume(p2m), FIXED_DT);

          // Handle arcade portal transition automatically
          if (room.world.arcadeTriggerChapter) {
            const target = room.world.arcadeTriggerChapter;
            room.chapterId = target;
            room.world = createWorld(target);
            this.broadcast(room, { type: 'room_state', room: this.roomPayload(room) });
            this.broadcast(room, { type: 'world_snapshot', seq: 0, serverTick: 0, world: room.world });
            break;
          }
        }

        // Flush events immediately
        if (room.world.events.length > 0) {
          const evs = room.world.events.splice(0, room.world.events.length);
          this.broadcast(room, { type: 'sim_events', events: evs });
        }

        // Broadcast ultra-compact delta snapshots at 24Hz (~450 bytes instead of ~15 KB!)
        room.snapshotTimer += dt;
        if (room.snapshotTimer >= snapshotInterval) {
          room.snapshotTimer = 0;
          const delta = encodeWorldDelta(room.world);
          for (const m of room.members) {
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
    }, 16);
  }
}
