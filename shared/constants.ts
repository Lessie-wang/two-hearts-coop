import type { ChapterId, InputState } from './types';

export const FIXED_DT = 1 / 60;
export const SERVER_SNAPSHOT_HZ = 30;

// 3D Player capsule in meters
export const PLAYER_RADIUS = 0.42;
export const PLAYER_HEIGHT = 1.65;

// Tuned 3D Third-Person Platformer Physics (meters & seconds)
export const MOVE_SPEED = 7.8;
export const GROUND_ACCEL = 58;
export const GROUND_DECEL = 48;
export const AIR_ACCEL = 38;
export const AIR_DECEL = 22;
export const GRAVITY = -28.0; // Y is UP!
export const MAX_FALL_SPEED = -22.0;
export const JUMP_VEL = 11.4; // ~2.32m single jump height
export const DOUBLE_JUMP_VEL = 10.2; // ~4.1m combined double-jump height
export const COYOTE_TIME = 0.15;
export const JUMP_BUFFER_TIME = 0.15;

// 3D Dash
export const DASH_SPEED = 16.5;
export const DASH_DURATION = 0.17;
export const DASH_COOLDOWN = 0.85;

// Forgiving Co-op Respawn
export const BUBBLE_RESPAWN_TIME = 1.05;
export const DUAL_DEATH_RESET_TIME = 0.55;
export const INVULN_TIME = 0.9;

// Chapter 1: 3D Nailgun & Giant Hammer
export const MAX_NAILS = 3;
export const NAIL_SPEED = 28.0;
export const NAIL_MAX_RANGE = 18.0;
export const NAIL_LIFE = 30.0;
export const NAIL_PLATFORM_W = 1.55;
export const NAIL_PLATFORM_H = 0.32;
export const NAIL_PLATFORM_D = 1.55;
export const HOOK_RANGE = 6.8;
export const HAMMER_RADIUS = 2.6;
export const HAMMER_DURATION = 0.32;
export const HAMMER_COOLDOWN = 0.38;

// Chapter 2: 3D Magnet Poles
export const MAG_RANGE = 9.0;
export const MAG_BLOCK_RANGE = 10.5;
export const MAG_REPEL_IMPULSE_Y = 15.8; // launches 4.4m+ high!
export const MAG_REPEL_IMPULSE_XZ = 7.5;
export const POLARITY_FLIP_COOLDOWN = 0.4;

// Chapter 3: 3D Time & Clone
export const REWIND_RANGE = 11.5;
export const REWIND_SPEED = 0.9;
export const REWIND_DECAY = 0.18;
export const FREEZE_RANGE = 12.0;
export const FREEZE_DURATION = 4.0;
export const FREEZE_COOLDOWN = 4.2;
export const CLONE_SWAP_COOLDOWN = 0.32;

// Boss
export const BOSS_MAX_HP = 300;

export const CHAPTER_ORDER: ChapterId[] = [
  'ch1_shed',
  'ch2_snowglobe',
  'ch3_clockwork',
  'ch4_boss',
  'mg_rope',
  'mg_whack',
];

export const EMPTY_INPUT: InputState = {
  moveX: 0,
  moveZ: 0,
  camYaw: 0,
  camPitch: 0.32,
  jump: false,
  jumpPressed: false,
  skill1: false,
  skill1Pressed: false,
  skill2: false,
  skill2Pressed: false,
};

export const ROLE_META = {
  p1: { name: '星凛', tool: '钉枪', color: '#35d0dc', secondary: '#2f6d80' },
  p2: { name: '小梅', tool: '爱心巨锤', color: '#ff6b8b', secondary: '#b83b5e' },
} as const;

export function getSkillLabels(chapterId: ChapterId, role: 'p1' | 'p2'): { s1: string; s2: string } {
  if (chapterId === 'mg_rope') {
    return { s1: '拉绳', s2: '冲刺' };
  }
  if (chapterId === 'mg_whack') {
    return role === 'p1' ? { s1: '射钉', s2: '冲刺' } : { s1: '巨锤', s2: '冲刺' };
  }
  if (chapterId === 'ch2_snowglobe') {
    return { s1: '磁力', s2: '换极' };
  }
  if (chapterId === 'ch3_clockwork') {
    return role === 'p1' ? { s1: '回溯', s2: '时停' } : { s1: '分身', s2: '收回' };
  }
  return role === 'p1' ? { s1: '钉枪', s2: '召回' } : { s1: '巨锤', s2: '冲刺' };
}

export function seededRandom(state: number): [number, number] {
  let x = state | 0;
  if (x === 0) x = 123456789;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const next = x >>> 0;
  return [next / 4294967296, next];
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function dist2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

export function dist3D(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  return Math.hypot(bx - ax, by - ay, bz - az);
}
