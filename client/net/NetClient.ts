import type { CompactPlayerTuple, CompactWorldDelta } from '@shared/net/deltaSnapshot';
import type {
  C2SMessage,
  ChapterId,
  EmoteType,
  InputState,
  Role,
  RoomStatePayload,
  S2CMessage,
  SimEvent,
  WorldState,
} from '@shared/types';

export interface NetCallbacks {
  onWelcome: (code: string, memberId: string, role: Role, room: RoomStatePayload) => void;
  onRoomState: (room: RoomStatePayload) => void;
  onSnapshot: (world: WorldState, serverTick: number, ackSeq: number) => void;
  onDelta: (delta: CompactWorldDelta, ackSeq: number) => void;
  onPeerPlayer: (tuple: CompactPlayerTuple) => void;
  onEvents: (events: SimEvent[]) => void;
  onError: (msg: string) => void;
  onStatusChange: (connected: boolean, rttMs: number) => void;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.qq.com:3478'] },
];

type PeerPacket =
  | { t: 'pp'; s: number; d: CompactPlayerTuple }
  | { t: 'ev'; e: SimEvent[] }
  | { t: 'ping'; ms: number }
  | { t: 'pong'; ms: number };

function makeLocalRoomCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 4; i++) code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  return code;
}

/**
 * Tri-Transport Resilient Multiplayer Client:
 * 1. Automatic WebRTC `RTCDataChannel` P2P Direct Mesh (~15-35ms UDP between friends in the same region!)
 * 2. Primary Server Relay: Low-latency WebSocket (`wss://.../ws/room/CODE`)
 * 3. Instant Fallback: Multiplexed HTTP/2 & HTTP/3 Fast-RPC (`POST /api/room-rpc/CODE`) with zero-loss background WS upgrade!
 */
export class NetClient {
  private ws: WebSocket | null = null;
  private pendingUpgradeWs: WebSocket | null = null;
  private transport: 'none' | 'ws' | 'http' = 'none';
  private callbacks: NetCallbacks;
  private pingTimer: number | null = null;
  private httpPollTimer: number | null = null;
  private httpInFlight = 0;
  private httpQueue: C2SMessage[] = [];
  private rttMs = 0;
  private p2pRttMs = 0;
  private roomCode = '';
  private token = '';
  private myRole: Role = 'p1';
  private phase: 'lobby' | 'playing' = 'lobby';
  private intentionalClose = false;
  private lastSentHash = '';
  private lastSendAtMs = 0;

  // WebRTC Peer-to-Peer Direct Fast-Path
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private p2pReady = false;
  private p2pPartnerId = '';
  private peerOutSeq = 0;
  private lastPeerInSeq = 0;
  private pendingIce: RTCIceCandidateInit[] = [];

  public connected = false;

  constructor(callbacks: NetCallbacks) {
    this.callbacks = callbacks;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getRtt(): number {
    return this.p2pReady && this.p2pRttMs > 0 ? this.p2pRttMs : this.rttMs;
  }

  public isP2PActive(): boolean {
    return this.p2pReady;
  }

  public getTransport(): 'none' | 'ws' | 'http' | 'p2p' {
    if (this.p2pReady) return 'p2p';
    return this.transport;
  }

  private dispatchIncoming(msg: S2CMessage): void {
    switch (msg.type) {
      case 'welcome':
        this.roomCode = msg.code;
        this.token = msg.token;
        this.myRole = msg.role;
        this.phase = msg.room.phase;
        if (this.pendingUpgradeWs && this.pendingUpgradeWs.readyState === WebSocket.OPEN) {
          this.pendingUpgradeWs.send(JSON.stringify({ type: 'reconnect', code: this.roomCode, token: this.token }));
        }
        this.callbacks.onWelcome(msg.code, msg.memberId, msg.role, msg.room);
        this.maybeNegotiateP2P(msg.room);
        break;
      case 'room_state': {
        this.phase = msg.room.phase;
        const me = msg.room.members.find((m) => m.role === this.myRole) ?? msg.room.members[0];
        if (me) this.myRole = me.role;
        this.callbacks.onRoomState(msg.room);
        this.maybeNegotiateP2P(msg.room);
        break;
      }
      case 'world_snapshot':
        this.callbacks.onSnapshot(msg.world, msg.serverTick, msg.seq);
        break;
      case 'world_delta':
        this.callbacks.onDelta(msg.d, msg.seq);
        break;
      case 'sim_events':
        this.callbacks.onEvents(msg.events);
        break;
      case 'rtc_signal':
        void this.handleRtcSignal(msg.payload);
        break;
      case 'pong':
        this.rttMs = Math.max(1, Math.round(performance.now() - msg.t));
        this.callbacks.onStatusChange(true, this.getRtt());
        break;
      case 'error':
        this.callbacks.onError(msg.message);
        break;
    }
  }

  private maybeNegotiateP2P(room: RoomStatePayload): void {
    if (typeof RTCPeerConnection === 'undefined') return;
    const activeMembers = room.members.filter((m) => m.connected);
    if (activeMembers.length < 2) {
      this.teardownP2P();
      return;
    }
    const partner = activeMembers.find((m) => m.role !== this.myRole);
    if (!partner) return;
    if (this.p2pPartnerId && this.p2pPartnerId !== partner.id) {
      this.teardownP2P();
    }
    this.p2pPartnerId = partner.id;
    // P1 deterministically initiates the WebRTC DataChannel offer!
    if (this.myRole === 'p1' && !this.pc) {
      void this.startRtcOffer();
    }
  }

  private ensurePeerConnection(): RTCPeerConnection {
    if (this.pc) return this.pc;
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });
    this.pc = pc;
    this.pendingIce = [];

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.send({ type: 'rtc_signal', payload: { candidate: ev.candidate.toJSON() } });
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        this.p2pReady = false;
      }
    };
    pc.ondatachannel = (ev) => {
      this.bindDataChannel(ev.channel);
    };
    return pc;
  }

  private bindDataChannel(ch: RTCDataChannel): void {
    this.dc = ch;
    ch.onopen = () => {
      this.p2pReady = true;
      this.sendPeerRaw({ t: 'ping', ms: performance.now() });
    };
    ch.onclose = () => {
      this.p2pReady = false;
    };
    ch.onerror = () => {
      this.p2pReady = false;
    };
    ch.onmessage = (ev) => {
      try {
        const pkt = JSON.parse(String(ev.data)) as PeerPacket;
        if (pkt.t === 'pp') {
          if (pkt.s <= this.lastPeerInSeq) return; // drop out-of-order UDP datagrams!
          this.lastPeerInSeq = pkt.s;
          this.callbacks.onPeerPlayer(pkt.d);
        } else if (pkt.t === 'ev') {
          this.callbacks.onEvents(pkt.e);
        } else if (pkt.t === 'ping') {
          this.sendPeerRaw({ t: 'pong', ms: pkt.ms });
        } else if (pkt.t === 'pong') {
          this.p2pRttMs = Math.max(1, Math.round(performance.now() - pkt.ms));
          this.callbacks.onStatusChange(true, this.getRtt());
        }
      } catch {
        // ignore malformed datagram
      }
    };
  }

  private async startRtcOffer(): Promise<void> {
    try {
      const pc = this.ensurePeerConnection();
      const ch = pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 });
      this.bindDataChannel(ch);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.send({ type: 'rtc_signal', payload: { sdp: pc.localDescription } });
    } catch {
      this.teardownP2P();
    }
  }

  private async handleRtcSignal(raw: unknown): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined' || !raw || typeof raw !== 'object') return;
    const data = raw as { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
    try {
      const pc = this.ensurePeerConnection();
      if (data.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        for (const c of this.pendingIce.splice(0, this.pendingIce.length)) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        if (data.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.send({ type: 'rtc_signal', payload: { sdp: pc.localDescription } });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
        } else {
          this.pendingIce.push(data.candidate);
        }
      }
    } catch {
      // keep relay channel active seamlessly
    }
  }

  private sendPeerRaw(pkt: PeerPacket): void {
    if (!this.p2pReady || !this.dc || this.dc.readyState !== 'open') return;
    try {
      this.dc.send(JSON.stringify(pkt));
    } catch {
      // ignore buffer full
    }
  }

  public sendPeerPlayer(tuple: CompactPlayerTuple): void {
    this.peerOutSeq += 1;
    this.sendPeerRaw({ t: 'pp', s: this.peerOutSeq, d: tuple });
  }

  public sendPeerEvents(events: SimEvent[]): void {
    if (events.length > 0) this.sendPeerRaw({ t: 'ev', e: events });
  }

  private teardownP2P(): void {
    this.p2pReady = false;
    this.p2pPartnerId = '';
    this.p2pRttMs = 0;
    this.peerOutSeq = 0;
    this.lastPeerInSeq = 0;
    this.pendingIce = [];
    if (this.dc) {
      this.dc.onopen = null;
      this.dc.onmessage = null;
      this.dc.onclose = null;
      this.dc.onerror = null;
      try {
        this.dc.close();
      } catch {
        // ignore
      }
      this.dc = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ondatachannel = null;
      this.pc.onconnectionstatechange = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
  }

  private ensureConnected(roomCode: string): Promise<void> {
    if (this.connected && this.roomCode === roomCode && (this.transport === 'ws' || this.transport === 'http')) {
      return Promise.resolve();
    }
    this.cleanupSocketsOnly();
    this.intentionalClose = false;
    this.roomCode = roomCode;

    return new Promise((resolve, reject) => {
      let settled = false;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${location.host}/ws/room/${roomCode}`;

      const activateHttpFallback = async () => {
        if (settled || this.intentionalClose) return;
        try {
          const t0 = performance.now();
          const res = await fetch(`/api/room-rpc/${roomCode}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: this.token || undefined, msgs: [{ type: 'ping', t: t0 }] }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as { messages?: S2CMessage[] };
          if (settled) return;
          settled = true;
          this.rttMs = Math.round(performance.now() - t0);
          this.transport = 'http';
          this.connected = true;
          this.callbacks.onStatusChange(true, this.getRtt());
          for (const m of data.messages ?? []) this.dispatchIncoming(m);
          this.startHttpLoop();
          resolve();
        } catch {
          if (!settled) {
            settled = true;
            reject(new Error('网络波动，请再点一次重试'));
          }
        }
      };

      const wsFallbackTimer = window.setTimeout(() => {
        if (!settled) void activateHttpFallback();
      }, 3400);

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        window.clearTimeout(wsFallbackTimer);
        void activateHttpFallback();
        return;
      }

      ws.onopen = () => {
        window.clearTimeout(wsFallbackTimer);
        if (!settled) {
          settled = true;
          this.ws = ws;
          this.stopHttpLoop();
          this.transport = 'ws';
          this.connected = true;
          this.callbacks.onStatusChange(true, this.getRtt());
          this.startPing();
          resolve();
        } else {
          // HTTP fallback won the initial race: authenticate this WS via reconnect BEFORE promoting it!
          this.pendingUpgradeWs = ws;
          if (this.token) {
            ws.send(JSON.stringify({ type: 'reconnect', code: this.roomCode, token: this.token }));
          }
        }
      };

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(String(e.data)) as S2CMessage;
          if (ws === this.pendingUpgradeWs && msg.type === 'welcome') {
            this.ws = ws;
            this.pendingUpgradeWs = null;
            this.stopHttpLoop();
            this.transport = 'ws';
            this.connected = true;
            this.startPing();
          }
          this.dispatchIncoming(msg);
        } catch {
          // ignore malformed frame
        }
      };

      ws.onerror = () => {
        window.clearTimeout(wsFallbackTimer);
        if (!settled) {
          void activateHttpFallback();
        }
      };

      ws.onclose = () => {
        window.clearTimeout(wsFallbackTimer);
        if (ws === this.pendingUpgradeWs) {
          this.pendingUpgradeWs = null;
          return;
        }
        if (this.transport === 'ws' && ws === this.ws) {
          this.connected = false;
          this.transport = 'none';
          this.stopPing();
          this.callbacks.onStatusChange(false, this.getRtt());
          if (!this.intentionalClose && this.roomCode && this.token) {
            window.setTimeout(() => {
              if (!this.intentionalClose && this.roomCode && this.token) {
                this.reconnect().catch(() => {});
              }
            }, 800);
          }
        } else if (!settled) {
          void activateHttpFallback();
        }
      };
    });
  }

  private startHttpLoop(): void {
    this.stopHttpLoop();
    const tick = () => {
      if (this.intentionalClose || this.transport !== 'http' || !this.roomCode) return;
      if (this.httpInFlight < 2) {
        void this.flushHttpRpc();
      }
      const nextDelay = this.phase === 'playing' ? 42 : 340;
      this.httpPollTimer = window.setTimeout(tick, nextDelay);
    };
    this.httpPollTimer = window.setTimeout(tick, 35);
  }

  private stopHttpLoop(): void {
    if (this.httpPollTimer !== null) {
      clearTimeout(this.httpPollTimer);
      this.httpPollTimer = null;
    }
  }

  private async flushHttpRpc(): Promise<void> {
    if (this.httpInFlight >= 2 || !this.roomCode || this.transport !== 'http') return;
    this.httpInFlight += 1;
    const batch = this.httpQueue.splice(0, this.httpQueue.length);
    const t0 = performance.now();
    try {
      const res = await fetch(`/api/room-rpc/${this.roomCode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: this.token || undefined, msgs: batch }),
      });
      if (res.ok) {
        this.rttMs = Math.round(performance.now() - t0);
        this.connected = true;
        this.callbacks.onStatusChange(true, this.getRtt());
        const data = (await res.json()) as { messages?: S2CMessage[] };
        for (const m of data.messages ?? []) this.dispatchIncoming(m);
      }
    } catch {
      // transient mobile packet drop; next poll recovers automatically
    } finally {
      this.httpInFlight = Math.max(0, this.httpInFlight - 1);
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      const now = performance.now();
      this.send({ type: 'ping', t: now });
      if (this.p2pReady) this.sendPeerRaw({ t: 'ping', ms: now });
    }, 2500);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  public send(msg: C2SMessage): void {
    if (this.transport === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (this.transport === 'http') {
      if (msg.type === 'input') {
        const prevIdx = this.httpQueue.findIndex((x) => x.type === 'input');
        if (prevIdx >= 0 && !msg.input.jumpPressed && !msg.input.skill1Pressed && !msg.input.skill2Pressed) {
          this.httpQueue[prevIdx] = msg;
          return;
        }
      }
      this.httpQueue.push(msg);
      if (msg.type !== 'input' && msg.type !== 'ping') {
        void this.flushHttpRpc();
      }
    }
  }

  public async createRoom(name?: string, chapterId?: ChapterId, preferredRole?: Role): Promise<void> {
    const code = makeLocalRoomCode();
    await this.ensureConnected(code);
    this.send({ type: 'create_room', name, chapterId, preferredRole });
  }

  public async joinRoom(code: string, name?: string): Promise<void> {
    const clean = code.trim().toUpperCase();
    await this.ensureConnected(clean);
    this.send({ type: 'join_room', code: clean, name });
  }

  public async reconnect(): Promise<void> {
    if (!this.roomCode || !this.token) return;
    await this.ensureConnected(this.roomCode);
    this.send({ type: 'reconnect', code: this.roomCode, token: this.token });
  }

  public sendInput(input: InputState, predTick: number, force = false): { sent: boolean; changed: boolean } {
    const r3 = (n: number) => Math.round(n * 1000) / 1000;
    const compact: InputState = {
      moveX: r3(input.moveX),
      moveZ: r3(input.moveZ),
      camYaw: r3(input.camYaw),
      camPitch: r3(input.camPitch),
      jump: input.jump,
      jumpPressed: input.jumpPressed,
      skill1: input.skill1,
      skill1Pressed: input.skill1Pressed,
      skill2: input.skill2,
      skill2Pressed: input.skill2Pressed,
    };
    const now = performance.now();
    const hasEdge = compact.jumpPressed || compact.skill1Pressed || compact.skill2Pressed;
    const isIdle =
      compact.moveX === 0 &&
      compact.moveZ === 0 &&
      !compact.jump &&
      !compact.skill1 &&
      !compact.skill2 &&
      !hasEdge;
    const hash = `${compact.moveX},${compact.moveZ},${compact.camYaw},${compact.jump ? 1 : 0},${compact.skill1 ? 1 : 0},${compact.skill2 ? 1 : 0}`;
    const changed = hash !== this.lastSentHash;

    // Send immediately on ANY input change or edge; keep 30Hz tick stream while actively moving; throttle only when stationary!
    if (!force && !hasEdge && !changed) {
      const minGap = isIdle ? 250 : 31;
      if (now - this.lastSendAtMs < minGap) {
        return { sent: false, changed: false };
      }
    }

    this.lastSentHash = hash;
    this.lastSendAtMs = now;
    this.send({ type: 'input', seq: predTick, input: compact });
    return { sent: true, changed };
  }

  public sendEmote(emote: EmoteType): void {
    this.send({ type: 'emote', emote });
  }

  private cleanupSocketsOnly(): void {
    this.stopPing();
    this.stopHttpLoop();
    this.teardownP2P();
    this.httpQueue.length = 0;
    for (const s of [this.ws, this.pendingUpgradeWs]) {
      if (s) {
        s.onopen = null;
        s.onmessage = null;
        s.onerror = null;
        s.onclose = null;
        try {
          s.close();
        } catch {
          // ignore
        }
      }
    }
    this.ws = null;
    this.pendingUpgradeWs = null;
    this.transport = 'none';
    this.connected = false;
  }

  public disconnect(): void {
    this.intentionalClose = true;
    this.roomCode = '';
    this.token = '';
    this.cleanupSocketsOnly();
  }
}
