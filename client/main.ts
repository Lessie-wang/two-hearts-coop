import { EMPTY_INPUT, FIXED_DT, clamp, lerpAngle } from '@shared/constants';
import {
  applyWorldDeltaToNonPlayers,
  packPlayer,
  reconcileOnlinePlayers,
  unpackPlayerTuple,
  type CompactPlayerTuple,
} from '@shared/net/deltaSnapshot';
import { isPlatformSolid, platformToBox, rayIntersectBox3D } from '@shared/sim/physics';
import { createWorld, resetToCheckpoint, stepSimulation } from '@shared/sim/simulation';
import type { ChapterId, EmoteType, InputState, Role, RoomStatePayload, SimEventType, WorldState } from '@shared/types';
import { SoundEngine } from './audio/SoundEngine';
import { InputManager } from './input/InputManager';
import { NetClient } from './net/NetClient';
import { Renderer3D, type CameraViewMode } from './render3d/Renderer3D';
import { OrientationManager } from './ui/OrientationManager';
import { UIController } from './ui/UIController';
import './style.css';

type GameMode = 'title' | 'online' | 'solo_switch' | 'local_dual';

const EMOTES: EmoteType[] = ['here', 'ready', 'help', 'nice'];

const LOCAL_PREDICTED_FOLEY = new Set<SimEventType>([
  'footstep',
  'jump',
  'double_jump',
  'land',
  'dash',
  'hammer_swing',
  'nail_fire',
]);

class TwoHeartsApp {
  private orientation: OrientationManager;
  private renderer: Renderer3D;
  private sound: SoundEngine;
  private input: InputManager;
  private net: NetClient;
  private ui: UIController;

  private mode: GameMode = 'title';
  private localRole: Role = 'p1';
  private localMemberId = '';
  private world: WorldState = createWorld('ch1_shed');
  private currentRoom: RoomStatePayload | null = null;
  private paused = false;
  private clearShown = false;
  private touchVisible =
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    Math.min(window.innerWidth, window.innerHeight) <= 560;

  private accumulator = 0;
  private lastTimeMs = performance.now();
  private inputSendTimer = 0;
  private hudUpdateTimer = 0;

  // 60Hz Tick-Exact Client-Side Prediction & Monotonic Partner Snapshot Interpolation Buffer
  private predTick = 0;
  private predHistory: Array<{ seq: number; x: number; y: number; z: number }> = [];
  private reconPendX = 0;
  private reconPendY = 0;
  private reconPendZ = 0;
  private partnerSnaps: Array<{ t: number; tup: CompactPlayerTuple; p2p: boolean }> = [];
  private partnerSmoothX = 0;
  private partnerSmoothY = 0;
  private partnerSmoothZ = 0;
  private lastP2PPeerAt = 0;
  private lastMoveHash = '';
  private lastWorldEventAt = new Map<string, number>();

  constructor() {
    const appEl = document.getElementById('app') as HTMLElement;
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const overlayCanvas = document.getElementById('overlay-canvas') as HTMLCanvasElement;
    const uiRoot = document.getElementById('ui-root') as HTMLElement;

    this.orientation = new OrientationManager(appEl, () => {
      if (this.renderer) this.renderer.resize();
    });
    this.renderer = new Renderer3D(canvas, overlayCanvas);
    this.sound = new SoundEngine();
    this.input = new InputManager(canvas);
    this.input.mapPointer = (cx, cy) => this.orientation.toLogicalPoint(cx, cy);

    this.net = new NetClient({
      onWelcome: (_code, memberId, role, room) => {
        this.localMemberId = memberId;
        this.localRole = role;
        this.currentRoom = room;
        this.mode = 'online';
        // Online mode defaults to each player's own full-screen 3rd-person follow camera (toggleable to split-screen anytime!)
        this.setViewMode('single');
        this.input.resetCameras();
        this.ui.updateLobby(room, role);
        this.ui.setScreen(room.phase === 'playing' ? 'playing' : 'lobby', this.touchVisible);
      },
      onRoomState: (room) => {
        const me = room.members.find((m) => m.id === this.localMemberId);
        if (me) this.localRole = me.role;
        this.currentRoom = room;
        this.ui.updateLobby(room, this.localRole);
        if (room.phase === 'playing') {
          if (this.paused) return;
          if (!this.clearShown) this.ui.setScreen('playing', this.touchVisible);
        } else {
          this.clearShown = false;
          this.ui.setScreen('lobby');
        }
      },
      onSnapshot: (world) => {
        if (this.mode !== 'online') return;
        const keepYaw = this.world.players[this.localRole].camYaw;
        this.world = world;
        this.world.players[this.localRole].camYaw = keepYaw;
        this.predTick = 0;
        this.reconPendX = this.reconPendY = this.reconPendZ = 0;
        this.predHistory.length = 0;
        this.partnerSnaps.length = 0;
        this.partnerSmoothX = this.partnerSmoothY = this.partnerSmoothZ = 0;
        if (world.status !== 'playing' && !this.clearShown) {
          this.clearShown = true;
          this.ui.showClear(world, world.clearStats);
        } else if (world.status === 'playing' && this.clearShown) {
          this.clearShown = false;
          this.ui.setScreen('playing', this.touchVisible);
        }
      },
      onDelta: (delta, ackSeq) => {
        if (this.mode !== 'online') return;
        if (this.world.chapterId !== (this.currentRoom?.chapterId ?? this.world.chapterId)) {
          this.world = createWorld(this.currentRoom!.chapterId);
          this.predTick = 0;
          this.predHistory.length = 0;
          this.partnerSnaps.length = 0;
        }
        applyWorldDeltaToNonPlayers(this.world, delta);

        const now = performance.now();
        if (now - this.lastP2PPeerAt > 180) {
          const partnerTuple = this.localRole === 'p1' ? delta.p2 : delta.p1;
          this.pushPartnerSnap(now, partnerTuple, false);
        }

        let ackHist: { x: number; y: number; z: number } | null = null;
        if (ackSeq > 0 && this.predHistory.length > 0) {
          const idx = this.predHistory.findIndex((h) => h.seq === ackSeq);
          if (idx >= 0) {
            ackHist = this.predHistory[idx];
            this.predHistory.splice(0, idx + 1);
          } else if (ackSeq > this.predHistory[this.predHistory.length - 1].seq) {
            this.predHistory.length = 0;
          }
        }

        const me = this.world.players[this.localRole];
        const prevX = me.x;
        const prevY = me.y;
        const prevZ = me.z;
        const shift = reconcileOnlinePlayers(this.world, delta, this.localRole, ackHist, true);
        if (shift.shiftX !== 0 || shift.shiftY !== 0 || shift.shiftZ !== 0) {
          // Defer soft shift into per-frame exponential glide so local player NEVER snaps in 1 frame!
          me.x = prevX;
          me.y = prevY;
          me.z = prevZ;
          this.reconPendX += shift.shiftX;
          this.reconPendY += shift.shiftY;
          this.reconPendZ += shift.shiftZ;
        }

        if (this.world.status !== 'playing' && !this.clearShown) {
          this.clearShown = true;
          this.ui.showClear(this.world, this.world.clearStats);
        } else if (this.world.status === 'playing' && this.clearShown) {
          this.clearShown = false;
          this.ui.setScreen('playing', this.touchVisible);
        }
      },
      onPeerPlayer: (tuple) => {
        if (this.mode !== 'online') return;
        const now = performance.now();
        this.lastP2PPeerAt = now;
        this.pushPartnerSnap(now, tuple, true);
      },
      onEvents: (events) => {
        const now = performance.now();
        for (const ev of events) {
          // Local movement/swing foley already played with 0ms lag via 60Hz client prediction!
          if (ev.role === this.localRole && LOCAL_PREDICTED_FOLEY.has(ev.type)) continue;
          const dedupKey = `${ev.type}:${Math.round((ev.x ?? 0) * 0.5)}:${Math.round((ev.z ?? 0) * 0.5)}`;
          const prevAt = this.lastWorldEventAt.get(dedupKey) ?? -9999;
          if (now - prevAt < 180) continue;
          this.lastWorldEventAt.set(dedupKey, now);
          this.sound.playEvent(ev);
          this.renderer.emitEvent(ev);
        }
      },
      onError: (msg) => this.ui.showToast(msg),
      onStatusChange: () => {},
    });

    this.ui = new UIController(uiRoot, {
      onCreateRoom: (name, preferredRole) => {
        this.sound.unlock();
        this.ui.showToast('创建中...');
        this.net
          .createRoom(name, 'ch1_shed', preferredRole)
          .catch((err) => this.ui.showToast(String(err.message || err)));
      },
      onJoinRoom: (code, name) => {
        this.sound.unlock();
        this.ui.showToast(`连接 ${code}...`);
        this.net.joinRoom(code, name).catch((err) => this.ui.showToast(String(err.message || err)));
      },
      onStartLocalSolo: (preferredRole) => {
        this.sound.unlock();
        this.net.disconnect();
        this.mode = 'solo_switch';
        this.localRole = preferredRole;
        this.world = createWorld('ch1_shed');
        this.input.resetCameras();
        // Default to It-Takes-Two Dual Split-Screen on wide screens, or Single Follow on compact phones!
        const logicalW = this.orientation.getLogicalSize().width;
        this.setViewMode(!this.touchVisible && logicalW >= 680 ? 'split' : 'single');
        this.paused = false;
        this.clearShown = false;
        this.ui.setScreen('playing', this.touchVisible);
      },
      onStartLocalDual: () => {
        this.sound.unlock();
        this.net.disconnect();
        this.mode = 'local_dual';
        this.localRole = 'p1';
        this.world = createWorld('ch1_shed');
        this.input.resetCameras();
        this.setViewMode('split');
        this.paused = false;
        this.clearShown = false;
        this.ui.setScreen('playing', false);
      },
      onSwapRole: () => {
        if (this.mode === 'online') {
          this.net.send({ type: 'swap_role' });
          this.localRole = this.localRole === 'p1' ? 'p2' : 'p1';
          if (this.currentRoom) this.ui.updateLobby(this.currentRoom, this.localRole);
        }
      },
      onSelectChapter: (id) => {
        this.input.resetCameras();
        if (this.mode === 'online') {
          this.net.send({ type: 'select_chapter', chapterId: id });
        } else {
          this.world = createWorld(id);
        }
      },
      onStartGame: () => {
        this.sound.unlock();
        if (this.mode === 'online') {
          this.clearShown = false;
          this.paused = false;
          this.input.resetCameras();
          this.net.send({ type: 'start_game' });
        }
      },
      onToggleMute: () => {
        const next = !this.sound.isMuted();
        this.sound.setMuted(next);
        this.ui.setMuteIcon(next);
      },
      onToggleViewMode: () => {
        const next = this.renderer.toggleViewMode();
        this.ui.setViewModeLabel(next);
        this.ui.showToast(next === 'split' ? '双屏视角' : '单屏视角');
      },
      onCycleOrientation: () => {
        const msg = this.orientation.cycleOrientation();
        this.ui.showToast(msg);
      },
      onSwitchActiveRole: () => this.switchSoloRole(),
      onSummonPartner: () => this.summonSoloPartner(),
      onEmote: (emote) => {
        this.sound.unlock();
        if (this.mode === 'online') {
          this.net.sendEmote(emote);
        } else {
          const p = this.world.players[this.localRole];
          p.emote = emote;
          p.emoteTimer = 2.6;
          this.sound.playEvent({ type: 'emote', role: this.localRole, emote });
        }
      },
      onPause: () => {
        this.paused = true;
        this.ui.setScreen('paused');
      },
      onResume: () => {
        this.paused = false;
        this.ui.setScreen('playing', this.touchVisible && this.mode !== 'local_dual');
      },
      onRestartCheckpoint: () => {
        this.paused = false;
        this.clearShown = false;
        if (this.mode === 'online') {
          this.net.send({ type: 'restart_checkpoint' });
        } else if (this.world.status !== 'playing') {
          this.world = createWorld(this.world.chapterId);
        } else {
          resetToCheckpoint(this.world);
        }
        this.ui.setScreen('playing', this.touchVisible && this.mode !== 'local_dual');
      },
      onReturnLobby: () => {
        this.paused = false;
        this.clearShown = false;
        if (this.mode === 'online') {
          this.net.send({ type: 'return_lobby' });
        } else {
          this.mode = 'title';
          this.ui.setScreen('title');
        }
      },
      onReturnTitle: () => {
        this.paused = false;
        this.clearShown = false;
        this.net.disconnect();
        this.mode = 'title';
        this.currentRoom = null;
        this.world = createWorld('ch1_shed');
        this.ui.setScreen('title');
      },
      onNextChapter: () => {
        this.clearShown = false;
        this.input.resetCameras();
        if (this.mode === 'online') {
          this.net.send({ type: 'next_chapter' });
        } else {
          const next = this.world.clearStats?.nextChapter;
          if (next) this.world = createWorld(next);
          this.ui.setScreen('playing', this.touchVisible && this.mode !== 'local_dual');
        }
      },
    });

    this.input.bindTouchElements(
      this.ui.joyBaseEl,
      this.ui.joyKnobEl,
      this.ui.camLookPadEl,
      this.ui.btnJumpEl,
      this.ui.btnS1El,
      this.ui.btnS2El
    );
    this.input.onAnyGesture = () => this.sound.unlock();
    this.input.onSwitchRole = () => this.switchSoloRole();
    this.input.onSummonPartner = () => this.summonSoloPartner();
    this.input.onToggleViewMode = () => {
      if (this.mode === 'title') return;
      const next = this.renderer.toggleViewMode();
      this.ui.setViewModeLabel(next);
      this.ui.showToast(next === 'split' ? '双屏视角' : '单屏视角');
    };
    this.input.onEmote = (idx) => {
      const em = EMOTES[idx];
      if (!em) return;
      if (this.mode === 'online') this.net.sendEmote(em);
      else {
        this.world.players[this.localRole].emote = em;
        this.world.players[this.localRole].emoteTimer = 2.6;
      }
    };

    window.addEventListener('resize', () => this.renderer.resize());
    this.exposeDebugHooks();
    this.ui.setScreen('title');
    requestAnimationFrame(this.loop);
  }

  private setViewMode(mode: CameraViewMode): void {
    this.renderer.setViewMode(mode);
    this.ui.setViewModeLabel(mode);
  }

  private pushPartnerSnap(nowMs: number, tup: CompactPlayerTuple, p2p: boolean): void {
    const prev = this.partnerSnaps[this.partnerSnaps.length - 1];
    // Seamless Relay -> P2P phase handover: absorb latency difference into smooth decaying offset!
    if (prev && prev.p2p !== p2p) {
      const partnerRole: Role = this.localRole === 'p1' ? 'p2' : 'p1';
      const partner = this.world.players[partnerRole];
      this.partnerSmoothX = clamp(partner.x - tup[0], -2.5, 2.5);
      this.partnerSmoothY = clamp(partner.y - tup[1], -2.5, 2.5);
      this.partnerSmoothZ = clamp(partner.z - tup[2], -2.5, 2.5);
      this.partnerSnaps.length = 0;
      this.partnerSnaps.push({ t: nowMs, tup, p2p });
      return;
    }
    const t = prev ? Math.max(nowMs, prev.t + 6) : nowMs;
    this.partnerSnaps.push({ t, tup, p2p });
    if (this.partnerSnaps.length > 16) {
      this.partnerSnaps.splice(0, this.partnerSnaps.length - 16);
    }
  }

  private samplePartnerSmooth(nowMs: number, dt: number): void {
    if (this.partnerSnaps.length === 0) return;
    const partnerRole: Role = this.localRole === 'p1' ? 'p2' : 'p1';
    const partner = this.world.players[partnerRole];
    const delayMs = this.net.isP2PActive() ? 46 : 74;
    const renderT = nowMs - delayMs;

    const decay = Math.exp(-dt * 9.0);
    this.partnerSmoothX *= decay;
    this.partnerSmoothY *= decay;
    this.partnerSmoothZ *= decay;

    const first = this.partnerSnaps[0];
    const last = this.partnerSnaps[this.partnerSnaps.length - 1];

    if (this.partnerSnaps.length === 1 || renderT <= first.t) {
      unpackPlayerTuple(first.tup, partner, 1.0, false);
      partner.x += this.partnerSmoothX;
      partner.y += this.partnerSmoothY;
      partner.z += this.partnerSmoothZ;
      return;
    }

    if (renderT >= last.t) {
      const extSec = Math.min(0.085, (renderT - last.t) / 1000);
      unpackPlayerTuple(last.tup, partner, 0, false);
      const tx = last.tup[0] + last.tup[3] * extSec + this.partnerSmoothX;
      const ty = last.tup[1] + (Boolean(last.tup[8] & 1) ? 0 : last.tup[4] * extSec) + this.partnerSmoothY;
      const tz = last.tup[2] + last.tup[5] * extSec + this.partnerSmoothZ;
      if (Math.hypot(tx - partner.x, ty - partner.y, tz - partner.z) > 4.2) {
        partner.x = tx;
        partner.y = ty;
        partner.z = tz;
      } else {
        partner.x += (tx - partner.x) * 0.45;
        partner.y += (ty - partner.y) * 0.45;
        partner.z += (tz - partner.z) * 0.45;
      }
      return;
    }

    for (let i = 0; i < this.partnerSnaps.length - 1; i++) {
      const s0 = this.partnerSnaps[i];
      const s1 = this.partnerSnaps[i + 1];
      if (renderT >= s0.t && renderT <= s1.t) {
        const span = Math.max(1, s1.t - s0.t);
        const alpha = clamp((renderT - s0.t) / span, 0, 1);
        unpackPlayerTuple(s1.tup, partner, 0, false);
        if (Math.hypot(s1.tup[0] - s0.tup[0], s1.tup[1] - s0.tup[1], s1.tup[2] - s0.tup[2]) > 4.2) {
          partner.x = s1.tup[0];
          partner.y = s1.tup[1];
          partner.z = s1.tup[2];
        } else {
          partner.x = s0.tup[0] + (s1.tup[0] - s0.tup[0]) * alpha + this.partnerSmoothX;
          partner.y = s0.tup[1] + (s1.tup[1] - s0.tup[1]) * alpha + this.partnerSmoothY;
          partner.z = s0.tup[2] + (s1.tup[2] - s0.tup[2]) * alpha + this.partnerSmoothZ;
        }
        partner.yaw = lerpAngle(s0.tup[6], s1.tup[6], alpha);
        partner.camYaw = lerpAngle(s0.tup[7], s1.tup[7], alpha);
        if (i > 1) this.partnerSnaps.splice(0, i - 1);
        return;
      }
    }
  }

  private switchSoloRole(): void {
    if (this.mode !== 'solo_switch') return;
    this.localRole = this.localRole === 'p1' ? 'p2' : 'p1';
    this.input.setActiveCameraRole(this.localRole);
    this.ui.showToast(this.localRole === 'p1' ? '星凛' : '小梅');
  }

  private summonSoloPartner(): void {
    if (this.mode !== 'solo_switch') return;
    const leader = this.world.players[this.localRole];
    const followerRole: Role = this.localRole === 'p1' ? 'p2' : 'p1';
    const follower = this.world.players[followerRole];
    if (leader.dead || !leader.grounded) {
      this.ui.showToast('请先站稳再集合');
      return;
    }

    // Ensure a closed gate or intact glass wall isn't blocking the path between partners!
    const dx = leader.x - follower.x;
    const dy = leader.y + 0.9 - (follower.y + 0.9);
    const dz = leader.z - follower.z;
    const dist = Math.hypot(dx, dy, dz) || 1;
    for (const plat of this.world.platforms) {
      if (!isPlatformSolid(plat)) continue;
      if (plat.kind !== 'gate' && plat.kind !== 'mag_gate' && plat.kind !== 'cracked_glass') continue;
      const hit = rayIntersectBox3D(
        follower.x,
        follower.y + 0.9,
        follower.z,
        dx / dist,
        dy / dist,
        dz / dist,
        dist,
        platformToBox(plat)
      );
      if (hit !== null) {
        this.ui.showToast('前方机关未解开');
        return;
      }
    }

    follower.dead = false;
    follower.x = clamp(leader.x + (followerRole === 'p1' ? -1.1 : 1.1), -this.world.boundsX + 1, this.world.boundsX - 1);
    follower.y = leader.y + 0.15;
    follower.z = leader.z + 0.4;
    follower.vx = follower.vy = follower.vz = 0;
    follower.hookedNailId = null;
    this.ui.showToast('已集合');
  }

  private exposeDebugHooks(): void {
    (window as unknown as { __GAME_DEBUG__: unknown }).__GAME_DEBUG__ = {
      getState: () => ({
        webgl: this.renderer.isWebGLActive(),
        mode: this.mode,
        role: this.localRole,
        chapterId: this.world.chapterId,
        tick: this.world.tick,
        status: this.world.status,
        orientation: {
          rotDeg: this.orientation.getRotationDeg(),
          ...this.orientation.getLogicalSize(),
        },
        camera: this.renderer.getCameraSnapshot(),
        p1: {
          x: Number(this.world.players.p1.x.toFixed(2)),
          y: Number(this.world.players.p1.y.toFixed(2)),
          z: Number(this.world.players.p1.z.toFixed(2)),
          camYaw: Number(this.world.players.p1.camYaw.toFixed(2)),
          polarity: this.world.players.p1.polarity,
          emote: this.world.players.p1.emote,
        },
        p2: {
          x: Number(this.world.players.p2.x.toFixed(2)),
          y: Number(this.world.players.p2.y.toFixed(2)),
          z: Number(this.world.players.p2.z.toFixed(2)),
          camYaw: Number(this.world.players.p2.camYaw.toFixed(2)),
          hammerSwingTimer: Number(this.world.players.p2.hammerSwingTimer.toFixed(2)),
          polarity: this.world.players.p2.polarity,
          emote: this.world.players.p2.emote,
        },
        nails: this.world.nails.length,
        intactGlass: this.world.platforms.filter((p) => p.kind === 'cracked_glass' && p.intact).length,
        hasClone: Boolean(this.world.clone),
        bossHp: this.world.boss?.hp ?? null,
        ropePos: this.world.ropeGame?.ropePos ?? null,
      }),
      getNetStatus: () => ({
        connected: this.net.connected,
        transport: this.net.getTransport(),
        rtt: this.net.getRtt(),
        code: this.net.getRoomCode(),
      }),
      getRoomCode: () => this.net.getRoomCode(),
      setViewMode: (m: CameraViewMode) => this.setViewMode(m),
      setCameraAngles: (role: Role, yaw: number, pitch: number) => {
        this.input.setCameraAngles(role, yaw, pitch);
        this.world.players[role].camYaw = yaw;
      },
      placePlayer: (role: Role, x: number, y: number, z: number) => {
        if (this.mode === 'online') return;
        const p = this.world.players[role];
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = p.vy = p.vz = 0;
      },
      jumpToChapter: (id: ChapterId) => {
        this.input.resetCameras();
        if (this.mode === 'online') {
          this.net.send({ type: 'select_chapter', chapterId: id });
        } else {
          this.world = createWorld(id);
          this.clearShown = false;
          this.ui.setScreen('playing', this.touchVisible && this.mode !== 'local_dual');
        }
      },
      setTouchVisible: (v: boolean) => {
        this.touchVisible = v;
        this.ui.setTouchVisible(v);
      },
    };
  }

  private loop = (nowMs: number): void => {
    const dt = Math.min(0.05, (nowMs - this.lastTimeMs) / 1000);
    this.lastTimeMs = nowMs;

    if (this.mode === 'title') {
      this.world.time += dt;
      this.world.players.p1.x = -3.15;
      this.world.players.p2.x = 3.15;
      this.world.players.p1.grounded = true;
      this.world.players.p2.grounded = true;
      this.world.players.p1.animTime += dt;
      this.world.players.p2.animTime += dt;
      this.sound.setContext(this.world.theme, 0.1, false);
    } else if (this.mode === 'online') {
      this.sound.setContext(
        this.world.theme,
        this.world.tensionLevel,
        this.world.status === 'playing' && !this.paused
      );
      if (this.currentRoom?.phase === 'playing') {
        // 1. Smoothly interpolate remote partner along monotonic timestamped snapshot buffer (0 backward snaps!)
        const nowFrameMs = performance.now();
        this.samplePartnerSmooth(nowFrameMs, dt);

        // 2. 60Hz Tick-Exact Local Client-Side Prediction + Instant P2P / Server Dispatch!
        this.accumulator = Math.min(0.1, this.accumulator + dt);
        const partnerRole: Role = this.localRole === 'p1' ? 'p2' : 'p1';
        const partner = this.world.players[partnerRole];
        const pSnap = {
          x: partner.x,
          y: partner.y,
          z: partner.z,
          vx: partner.vx,
          vy: partner.vy,
          vz: partner.vz,
          yaw: partner.yaw,
          camYaw: partner.camYaw,
          grounded: partner.grounded,
          dead: partner.dead,
        };
        const p2pOutEvents = [];

        while (this.accumulator >= FIXED_DT) {
          this.accumulator -= FIXED_DT;
          this.predTick += 1;

          const inp = this.paused
            ? { ...EMPTY_INPUT, camYaw: this.world.players[this.localRole].camYaw }
            : this.input.samplePrimary(this.localRole, true, FIXED_DT);

          const hasEdge = inp.jumpPressed || inp.skill1Pressed || inp.skill2Pressed;
          const moveHash = `${Math.round(inp.moveX * 20)},${Math.round(inp.moveZ * 20)},${inp.jump ? 1 : 0},${inp.skill1 ? 1 : 0},${inp.skill2 ? 1 : 0}`;
          const moveChanged = moveHash !== this.lastMoveHash;
          this.lastMoveHash = moveHash;

          const partnerInp: InputState = {
            ...EMPTY_INPUT,
            camYaw: pSnap.camYaw,
            skill1: partner.magActive || partner.rewinding,
          };

          const in1 = this.localRole === 'p1' ? inp : partnerInp;
          const in2 = this.localRole === 'p2' ? inp : partnerInp;
          stepSimulation(this.world, in1, in2, FIXED_DT);

          // Restore interpolated remote partner pose so local physics never double-steps or pulls partner!
          partner.x = pSnap.x;
          partner.y = pSnap.y;
          partner.z = pSnap.z;
          partner.vx = pSnap.vx;
          partner.vy = pSnap.vy;
          partner.vz = pSnap.vz;
          partner.yaw = pSnap.yaw;
          partner.camYaw = pSnap.camYaw;
          partner.grounded = pSnap.grounded;
          partner.dead = pSnap.dead;

          const me = this.world.players[this.localRole];
          if (
            Math.abs(this.reconPendX) > 0.001 ||
            Math.abs(this.reconPendY) > 0.001 ||
            Math.abs(this.reconPendZ) > 0.001
          ) {
            const dx = clamp(this.reconPendX * 0.22, -0.02, 0.02);
            const dy = clamp(this.reconPendY * 0.22, -0.025, 0.025);
            const dz = clamp(this.reconPendZ * 0.22, -0.02, 0.02);
            me.x += dx;
            me.y += dy;
            me.z += dz;
            this.reconPendX -= dx;
            this.reconPendY -= dy;
            this.reconPendZ -= dz;
            for (const h of this.predHistory) {
              h.x += dx;
              h.y += dy;
              h.z += dz;
            }
          }
          me.camYaw = inp.camYaw;
          this.predHistory.push({ seq: this.predTick, x: me.x, y: me.y, z: me.z });
          if (this.predHistory.length > 180) this.predHistory.shift();

          // Dispatch IMMEDIATELY on input change or edge, or at 30Hz steady cadence while moving!
          this.inputSendTimer += FIXED_DT;
          if (moveChanged || hasEdge || this.inputSendTimer >= 1 / 30) {
            this.inputSendTimer = 0;
            this.net.sendInput(inp, this.predTick, moveChanged || hasEdge);
          }

          const now = performance.now();
          while (this.world.events.length > 0) {
            const ev = this.world.events.shift()!;
            if (!ev.role || ev.role === this.localRole) {
              const dedupKey = `${ev.type}:${Math.round((ev.x ?? 0) * 0.5)}:${Math.round((ev.z ?? 0) * 0.5)}`;
              this.lastWorldEventAt.set(dedupKey, now);
              this.sound.playEvent(ev);
              this.renderer.emitEvent(ev);
              if (ev.role === this.localRole && this.net.isP2PActive()) {
                p2pOutEvents.push(ev);
              }
            }
          }
        }

        if (this.net.isP2PActive()) {
          this.net.sendPeerPlayer(packPlayer(this.world.players[this.localRole]));
        }
        if (p2pOutEvents.length > 0) {
          this.net.sendPeerEvents(p2pOutEvents);
        }

        this.hudUpdateTimer += dt;
        if (this.hudUpdateTimer >= 0.1) {
          this.hudUpdateTimer = 0;
          this.ui.updateHud(
            this.world,
            this.localRole,
            'online',
            this.net.getRtt(),
            this.net.connected,
            this.net.isP2PActive()
          );
        }
      }
    } else if (!this.paused) {
      this.sound.setContext(this.world.theme, this.world.tensionLevel, this.world.status === 'playing');
      this.accumulator += dt;
      while (this.accumulator >= FIXED_DT) {
        this.accumulator -= FIXED_DT;
        let in1 = this.input.samplePrimary(
          this.mode === 'solo_switch' ? this.localRole : 'p1',
          this.mode === 'solo_switch',
          FIXED_DT
        );
        let in2 =
          this.mode === 'local_dual'
            ? this.input.sampleSecondaryP2(FIXED_DT)
            : {
                ...EMPTY_INPUT,
                camYaw: this.world.players[this.localRole === 'p1' ? 'p2' : 'p1'].camYaw,
              };
        if (this.mode === 'solo_switch' && this.localRole === 'p2') {
          const tmp = in1;
          in1 = in2;
          in2 = tmp;
        }
        stepSimulation(this.world, in1, in2, FIXED_DT);

        if (this.mode === 'solo_switch') {
          const cur = this.world.players[this.localRole];
          const otherRole: Role = this.localRole === 'p1' ? 'p2' : 'p1';
          if (cur.portalEntered && !this.world.players[otherRole].portalEntered) {
            this.localRole = otherRole;
            this.input.setActiveCameraRole(otherRole);
            this.ui.showToast(otherRole === 'p2' ? '星凛已进门 · 切换小梅' : '小梅已进门 · 切换星凛');
          }
        }

        if (this.world.arcadeTriggerChapter) {
          this.input.resetCameras();
          this.world = createWorld(this.world.arcadeTriggerChapter);
          break;
        }

        while (this.world.events.length > 0) {
          const ev = this.world.events.shift()!;
          this.sound.playEvent(ev);
          this.renderer.emitEvent(ev);
        }
      }

      if (this.world.status !== 'playing' && !this.clearShown) {
        this.clearShown = true;
        this.ui.showClear(this.world, this.world.clearStats);
      }
      this.hudUpdateTimer += dt;
      if (this.hudUpdateTimer >= 0.1) {
        this.hudUpdateTimer = 0;
        this.ui.updateHud(this.world, this.localRole, this.mode, 0, true);
      }
    }

    const isHeroBackdrop =
      this.mode === 'title' || (this.mode === 'online' && this.currentRoom?.phase !== 'playing');
    if (isHeroBackdrop) {
      // Face both characters toward the title/lobby hero camera in relaxed Idle pose!
      this.world.players.p1.grounded = true;
      this.world.players.p2.grounded = true;
      this.world.players.p1.yaw = Math.PI;
      this.world.players.p2.yaw = Math.PI;
      this.world.players.p1.animTime += dt;
      this.world.players.p2.animTime += dt;
    }
    this.renderer.render(
      this.world,
      this.localRole,
      dt,
      isHeroBackdrop,
      this.input.getPitch('p1'),
      this.input.getPitch('p2')
    );
    requestAnimationFrame(this.loop);
  };
}

new TwoHeartsApp();
