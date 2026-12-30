export type Role = 'p1' | 'p2';

export type ChapterId =
  | 'ch1_shed'
  | 'ch2_snowglobe'
  | 'ch3_clockwork'
  | 'ch4_boss'
  | 'mg_rope'
  | 'mg_whack';

export type ChapterTheme = 'shed' | 'snowglobe' | 'clockwork' | 'boss';

export type AbilityKit = 'nail_hammer' | 'magnet' | 'time_clone';

export type Polarity = 'N' | 'S';

export type SurfaceMaterial = 'wood' | 'snow' | 'brass' | 'stone' | 'glass' | 'iron';

export type EmoteType = 'here' | 'ready' | 'help' | 'nice';

export type ClearRating = 'S' | 'A' | 'B';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface InputState {
  moveX: number; // -1 (left) .. +1 (right) in camera-local space
  moveZ: number; // -1 (forward) .. +1 (backward) in camera-local space
  camYaw: number; // radians: 0 = looking along -Z
  camPitch: number; // radians
  jump: boolean;
  jumpPressed: boolean;
  skill1: boolean;
  skill1Pressed: boolean;
  skill2: boolean;
  skill2Pressed: boolean;
}

/**
 * 3D Platform box in meters:
 * - (x, z) is the horizontal center: spans [x - w/2, x + w/2] x [z - d/2, z + d/2]
 * - y is the TOP walkable surface: spans [y - h, y] vertically!
 */
export interface PlatformDef {
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  kind:
    | 'solid'
    | 'wood_wall'
    | 'wood_beam'
    | 'wood_slider'
    | 'cracked_glass'
    | 'gate'
    | 'drawbridge'
    | 'mag_block'
    | 'mag_gate'
    | 'clock_bridge'
    | 'clock_lift'
    | 'boss_board';
  material?: SurfaceMaterial;
  axis?: 'x' | 'y' | 'z';
  range?: number;
  speed?: number;
  phase?: number;
  polarity?: Polarity;
  linkedSwitchId?: string;
  initialOpen?: boolean;
  initialProgress?: number;
  label?: string;
}

export interface PlatformState extends PlatformDef {
  baseX: number;
  baseY: number;
  baseZ: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  intact: boolean;
  open: boolean;
  pinnedByNailId: string | null;
  progress: number; // 0..1
  frozenTimer: number;
  magOffset: number;
  magVel: number;
  shakeTimer: number;
}

export interface SwitchDef {
  id: string;
  x: number;
  y: number; // sits on top surface y
  z: number;
  radius: number;
  kind:
    | 'hammer_switch'
    | 'seesaw'
    | 'pressure_plate'
    | 'escapement_lever'
    | 'overload_switch'
    | 'bell_switch'
    | 'nail_target';
  targetIds: string[];
  sticky?: boolean;
  // For 3D seesaw catapulting partner standing on the launch pad end
  launchPadX?: number;
  launchPadZ?: number;
  launchVx?: number;
  launchVy?: number;
  launchVz?: number;
  pairId?: string;
  label?: string;
}

export interface SwitchState extends SwitchDef {
  active: boolean;
  cooldown: number;
  pressDepth: number;
}

export interface HazardDef {
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  kind: 'sawblade' | 'icicle' | 'laser' | 'frost_drone';
  axis?: 'x' | 'y' | 'z';
  range?: number;
  speed?: number;
  phase?: number;
  // 3D Laser beam direction & max length
  dirX?: number;
  dirY?: number;
  dirZ?: number;
  maxLen?: number;
  cyclePeriod?: number;
  activeRatio?: number;
  dropRange?: number;
}

export interface HazardState extends HazardDef {
  baseX: number;
  baseY: number;
  baseZ: number;
  angle: number;
  active: boolean;
  telegraph: number;
  frozenTimer: number;
  icicleState?: 'idle' | 'telegraph' | 'falling' | 'broken';
  icicleTimer?: number;
  beamLen?: number;
  beamBlockedBy?: string | null;
}

export interface CheckpointDef {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface CheckpointState extends CheckpointDef {
  activated: boolean; // true only when BOTH players have activated this flag
  activatedP1: boolean;
  activatedP2: boolean;
}

export interface CollectibleDef {
  id: string;
  x: number;
  y: number;
  z: number;
  kind: 'star_gear' | 'spark';
}

export interface CollectibleState extends CollectibleDef {
  collected: boolean;
  bobPhase: number;
}

export interface SignHintDef {
  id: string;
  x: number;
  y: number;
  z: number;
  text: string;
  subtext?: string;
  role?: Role | 'both';
}

export interface PortalDef {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  kind: 'exit' | 'arcade';
  targetChapter?: ChapterId;
  label: string;
}

export interface LevelDef {
  id: ChapterId;
  title: string;
  subtitle: string;
  theme: ChapterTheme;
  abilityKit: AbilityKit;
  boundsX: number; // [-boundsX, +boundsX]
  minZ: number;
  maxZ: number;
  deathY: number;
  spawnP1: Vec3;
  spawnP2: Vec3;
  platforms: PlatformDef[];
  switches: SwitchDef[];
  hazards: HazardDef[];
  checkpoints: CheckpointDef[];
  collectibles: CollectibleDef[];
  hints: SignHintDef[];
  portals: PortalDef[];
  isBoss?: boolean;
  isMinigame?: boolean;
  minigameKind?: 'rope' | 'whack';
  nextChapter?: ChapterId;
}

export interface NailState {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  embedded: boolean;
  stuckPlatformId: string | null;
  stuckBossPart: 'nozzle' | 'vent_l' | 'vent_r' | null;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  life: number;
  recalling: boolean;
}

export interface CloneState {
  owner: Role;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  yaw: number;
  pulse: number;
}

export interface PlayerState {
  role: Role;
  name: string;
  x: number;
  y: number; // feet elevation in meters!
  z: number;
  radius: number;
  height: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number; // character facing angle in radians (0 = facing -Z)
  camYaw: number;
  grounded: boolean;
  groundMaterial: SurfaceMaterial;
  coyoteTimer: number;
  jumpBufferTimer: number;
  jumpsLeft: number;
  dashTimer: number;
  dashCooldown: number;
  dashDirX: number;
  dashDirZ: number;
  dead: boolean;
  respawnTimer: number;
  invulnTimer: number;
  stunTimer: number;
  animTime: number;
  squashX: number;
  squashY: number;
  footstepTimer: number;
  skill1Cooldown: number;
  skill2Cooldown: number;
  hammerSwingTimer: number;
  hammerCooldown: number;
  // 3D Grapple Pendulum Swing
  hookedNailId: string | null;
  hookTimer: number;
  hookLen: number;
  hookDirX: number;
  hookDirZ: number;
  hookProgress: number; // -1 (entry) .. +1 (exit launch)
  // Ch2 Magnet
  polarity: Polarity;
  magActive: boolean;
  magPulseTimer: number;
  // Ch3 Time & Clone
  rewinding: boolean;
  freezePulseTimer: number;
  swapCooldown: number;
  // Emote
  emote: EmoteType | null;
  emoteTimer: number;
  standingPlatformId: string | null;
  checkpoint: Vec3;
  portalEntered: boolean;
  score: number;
  combo: number;
}

export interface BossShockwave3D {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  maxRadius: number;
  speed: number;
}

export interface BossProjectile3D {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  life: number;
}

export interface BossState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  phase: 1 | 2 | 3;
  state: 'idle' | 'telegraph_suck' | 'sucking' | 'telegraph_wave' | 'shockwave' | 'overheated' | 'stunned' | 'phase_transition' | 'defeated';
  stateTimer: number;
  nozzleJammed: boolean;
  nozzleX: number;
  nozzleY: number;
  nozzleZ: number;
  ventLJammed: boolean;
  ventRJammed: boolean;
  valveExposed: boolean;
  valveX: number;
  valveY: number;
  valveZ: number;
  hitFlash: number;
  eyeMood: 'angry' | 'suck' | 'dizzy' | 'hurt' | 'defeated';
  attackCounter: number;
  shockwaves: BossShockwave3D[];
  projectiles: BossProjectile3D[];
}

export interface RopeMinigameState {
  ropePos: number; // -100 .. +100
  round: number;
  p1Rounds: number;
  p2Rounds: number;
  cursor: number;
  cursorDir: 1 | -1;
  sweetStart: number;
  sweetWidth: number;
  speed: number;
  p1Lockout: number;
  p2Lockout: number;
  lastHitRole: Role | null;
  lastHitQuality: 'perfect' | 'good' | 'miss' | null;
  lastHitTimer: number;
  roundOverTimer: number;
  matchWinner: Role | null;
}

export interface WhackHoleState {
  index: number;
  x: number;
  z: number;
  kind: 'empty' | 'bolt' | 'rainbow' | 'bomb';
  timer: number;
  pop: number;
}

export interface WhackMinigameState {
  timeLeft: number;
  duration: number;
  spawnTimer: number;
  holes: WhackHoleState[];
  matchWinner: Role | 'draw' | null;
}

export interface ClearStats {
  chapterId: ChapterId;
  timeSec: number;
  deaths: number;
  starGears: number;
  totalStarGears: number;
  synergyCombos: number;
  rating: ClearRating;
  nextChapter?: ChapterId;
}

export type SimEventType =
  | 'jump'
  | 'double_jump'
  | 'land'
  | 'footstep'
  | 'dash'
  | 'nail_fire'
  | 'nail_stick'
  | 'nail_pin'
  | 'nail_recall'
  | 'hammer_swing'
  | 'hammer_smash'
  | 'glass_shatter'
  | 'hook_latch'
  | 'hook_release'
  | 'switch_hit'
  | 'seesaw_launch'
  | 'magnet_pulse'
  | 'magnet_launch'
  | 'polarity_flip'
  | 'time_rewind'
  | 'time_freeze'
  | 'clone_spawn'
  | 'clone_swap'
  | 'clone_recall'
  | 'icicle_drop'
  | 'checkpoint'
  | 'collect_spark'
  | 'collect_star'
  | 'player_death'
  | 'bubble_respawn'
  | 'boss_roar'
  | 'boss_hit'
  | 'boss_stun'
  | 'boss_phase'
  | 'boss_defeat'
  | 'shockwave'
  | 'emote'
  | 'portal_enter'
  | 'chapter_clear'
  | 'mg_hit'
  | 'mg_miss'
  | 'mg_round';

export interface SimEvent {
  type: SimEventType;
  x?: number;
  y?: number;
  z?: number;
  role?: Role;
  material?: SurfaceMaterial;
  intensity?: number;
  emote?: EmoteType;
}

export interface WorldState {
  chapterId: ChapterId;
  theme: ChapterTheme;
  abilityKit: AbilityKit;
  boundsX: number;
  minZ: number;
  maxZ: number;
  deathY: number;
  tick: number;
  time: number;
  elapsedSec: number;
  deaths: number;
  synergyCombos: number;
  lastSynergyRole: Role | null;
  lastSynergyTimer: number;
  tensionLevel: number;
  players: { p1: PlayerState; p2: PlayerState };
  platforms: PlatformState[];
  switches: SwitchState[];
  hazards: HazardState[];
  checkpoints: CheckpointState[];
  activeCheckpoint: Vec3;
  collectibles: CollectibleState[];
  hints: SignHintDef[];
  portals: PortalDef[];
  nails: NailState[];
  clone: CloneState | null;
  boss: BossState | null;
  ropeGame: RopeMinigameState | null;
  whackGame: WhackMinigameState | null;
  status: 'playing' | 'cleared' | 'victory';
  clearStats: ClearStats | null;
  dualDeathTimer: number;
  exitHoldTimer: number;
  arcadeTriggerChapter: ChapterId | null;
  events: SimEvent[];
  hitstopTimer: number;
  shakeMag: number;
  rngState: number;
}

export interface RoomMemberInfo {
  id: string;
  name: string;
  role: Role;
  connected: boolean;
  ready: boolean;
  isHost: boolean;
}

export interface RoomStatePayload {
  code: string;
  chapterId: ChapterId;
  phase: 'lobby' | 'playing';
  members: RoomMemberInfo[];
  hostId: string;
  lanUrls: string[];
}

export type C2SMessage =
  | { type: 'create_room'; name?: string; chapterId?: ChapterId; preferredRole?: Role }
  | { type: 'join_room'; code: string; name?: string }
  | { type: 'reconnect'; code: string; token: string }
  | { type: 'swap_role' }
  | { type: 'select_chapter'; chapterId: ChapterId }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'start_game' }
  | { type: 'return_lobby' }
  | { type: 'restart_checkpoint' }
  | { type: 'next_chapter' }
  | { type: 'input'; seq: number; input: InputState }
  | { type: 'emote'; emote: EmoteType }
  | { type: 'rtc_signal'; payload: unknown }
  | { type: 'ping'; t: number };

import type { CompactWorldDelta } from './net/deltaSnapshot';

export type S2CMessage =
  | { type: 'welcome'; memberId: string; token: string; role: Role; code: string; room: RoomStatePayload }
  | { type: 'room_state'; room: RoomStatePayload }
  | { type: 'world_snapshot'; seq: number; serverTick: number; world: WorldState }
  | { type: 'world_delta'; seq: number; d: CompactWorldDelta }
  | { type: 'sim_events'; events: SimEvent[] }
  | { type: 'rtc_signal'; fromRole: Role; payload: unknown }
  | { type: 'pong'; t: number; serverTime: number }
  | { type: 'error'; message: string };
