import {
  DUAL_DEATH_RESET_TIME,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  ROLE_META,
  clamp,
  dist2D,
} from '../constants';
import { getLevelDef } from '../levels';
import type {
  ChapterId,
  ClearRating,
  InputState,
  PlayerState,
  Role,
  SurfaceMaterial,
  Vec3,
  WorldState,
} from '../types';
import { stepAbilities } from './abilities';
import { createBoss, stepBoss } from './boss';
import { createRopeState, createWhackState, stepRopeMinigame, stepWhackMinigame } from './minigameSim';
import { stepPlayerPhysics, updateHazardsAndPickups, updatePlatforms } from './physics';

function makePlayer(role: Role, pos: Vec3, themeMaterial: SurfaceMaterial): PlayerState {
  return {
    role,
    name: ROLE_META[role].name,
    x: pos.x,
    y: pos.y,
    z: pos.z,
    radius: PLAYER_RADIUS,
    height: PLAYER_HEIGHT,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    camYaw: 0,
    grounded: false,
    groundMaterial: themeMaterial,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    jumpsLeft: 2,
    dashTimer: 0,
    dashCooldown: 0,
    dashDirX: 0,
    dashDirZ: -1,
    dead: false,
    respawnTimer: 0,
    invulnTimer: 0,
    stunTimer: 0,
    animTime: 0,
    squashX: 1,
    squashY: 1,
    footstepTimer: 0,
    skill1Cooldown: 0,
    skill2Cooldown: 0,
    hammerSwingTimer: 0,
    hammerCooldown: 0,
    hookedNailId: null,
    hookTimer: 0,
    hookLen: 3.2,
    hookDirX: 0,
    hookDirZ: -1,
    hookProgress: 0,
    polarity: role === 'p1' ? 'N' : 'S',
    magActive: false,
    magPulseTimer: 0,
    rewinding: false,
    freezePulseTimer: 0,
    swapCooldown: 0,
    emote: null,
    emoteTimer: 0,
    standingPlatformId: null,
    checkpoint: { x: pos.x, y: pos.y, z: pos.z },
    portalEntered: false,
    score: 0,
    combo: 0,
  };
}

export function createWorld(chapterId: ChapterId): WorldState {
  const def = getLevelDef(chapterId);
  const defaultMat: SurfaceMaterial =
    def.theme === 'snowglobe' ? 'snow' : def.theme === 'clockwork' ? 'brass' : 'wood';

  const world: WorldState = {
    chapterId: def.id,
    theme: def.theme,
    abilityKit: def.abilityKit,
    boundsX: def.boundsX,
    minZ: def.minZ,
    maxZ: def.maxZ,
    deathY: def.deathY,
    tick: 0,
    time: 0,
    elapsedSec: 0,
    deaths: 0,
    synergyCombos: 0,
    lastSynergyRole: null,
    lastSynergyTimer: 0,
    tensionLevel: def.isBoss ? 0.5 : 0.15,
    players: {
      p1: makePlayer('p1', def.spawnP1, defaultMat),
      p2: makePlayer('p2', def.spawnP2, defaultMat),
    },
    platforms: def.platforms.map((p) => ({
      ...p,
      baseX: p.x,
      baseY: p.y,
      baseZ: p.z,
      prevX: p.x,
      prevY: p.y,
      prevZ: p.z,
      vx: 0,
      vy: 0,
      vz: 0,
      intact: true,
      open: p.initialOpen ?? false,
      pinnedByNailId: null,
      progress: p.initialProgress ?? (p.initialOpen ? 1 : 0),
      frozenTimer: 0,
      magOffset: 0,
      magVel: 0,
      shakeTimer: 0,
    })),
    switches: def.switches.map((s) => ({
      ...s,
      active: false,
      cooldown: 0,
      pressDepth: 0,
    })),
    hazards: def.hazards.map((h) => ({
      ...h,
      baseX: h.x,
      baseY: h.y,
      baseZ: h.z,
      angle: 0,
      active: h.kind !== 'laser',
      telegraph: 0,
      frozenTimer: 0,
      icicleState: h.kind === 'icicle' ? 'idle' : undefined,
      icicleTimer: 0,
      beamLen: h.maxLen,
      beamBlockedBy: null,
    })),
    checkpoints: def.checkpoints.map((c) => ({ ...c, activated: false, activatedP1: false, activatedP2: false })),
    activeCheckpoint: {
      x: (def.spawnP1.x + def.spawnP2.x) * 0.5,
      y: def.spawnP1.y,
      z: def.spawnP1.z,
    },
    collectibles: def.collectibles.map((c, idx) => ({
      ...c,
      collected: false,
      bobPhase: idx * 0.9,
    })),
    hints: def.hints,
    portals: def.portals,
    nails: [],
    clone: null,
    boss: def.isBoss ? createBoss() : null,
    ropeGame: def.minigameKind === 'rope' ? createRopeState() : null,
    whackGame: def.minigameKind === 'whack' ? createWhackState() : null,
    status: 'playing',
    clearStats: null,
    dualDeathTimer: 0,
    exitHoldTimer: 0,
    arcadeTriggerChapter: null,
    events: [],
    hitstopTimer: 0,
    shakeMag: 0,
    rngState: 20261226 ^ (def.id.length * 7919),
  };

  if (def.minigameKind === 'rope') {
    world.players.p1.yaw = -Math.PI / 2;
    world.players.p2.yaw = Math.PI / 2;
  }

  return world;
}

export function resetToCheckpoint(world: WorldState): void {
  for (const p of [world.players.p1, world.players.p2]) {
    if (p.portalEntered) continue;
    p.dead = false;
    p.x = clamp(p.checkpoint.x, -world.boundsX + 1, world.boundsX - 1);
    p.y = p.checkpoint.y + 0.5;
    p.z = clamp(p.checkpoint.z, world.minZ + 1, world.maxZ - 1);
    p.vx = p.vy = p.vz = 0;
    p.hookedNailId = null;
    p.hookTimer = 0;
    p.invulnTimer = 1.0;
    p.jumpsLeft = 2;
    p.stunTimer = 0;
  }
  world.dualDeathTimer = 0;
}

function computeRating(world: WorldState): ClearRating {
  const stars = world.collectibles.filter((c) => c.kind === 'star_gear' && c.collected).length;
  const totalStars = world.collectibles.filter((c) => c.kind === 'star_gear').length;
  if (world.chapterId === 'ch4_boss') {
    if (world.deaths <= 3 && world.elapsedSec <= 120) return 'S';
    if (world.deaths <= 7) return 'A';
    return 'B';
  }
  if (stars >= Math.max(1, totalStars - 1) && world.deaths <= 3) return 'S';
  if (world.deaths <= 6 || stars >= 1) return 'A';
  return 'B';
}

export function stepSimulation(
  world: WorldState,
  in1: InputState,
  in2: InputState,
  dt: number
): void {
  if (world.shakeMag > 0) world.shakeMag = Math.max(0, world.shakeMag - dt * 28);

  if (world.hitstopTimer > 0) {
    world.hitstopTimer = Math.max(0, world.hitstopTimer - dt);
    return;
  }

  world.tick += 1;
  world.time += dt;

  if (world.status !== 'playing') return;

  world.elapsedSec += dt;
  if (world.lastSynergyTimer > 0) world.lastSynergyTimer = Math.max(0, world.lastSynergyTimer - dt);

  if (world.ropeGame) {
    stepRopeMinigame(world, in1, in2, dt);
    world.players.p1.animTime += dt;
    world.players.p2.animTime += dt;
    return;
  }

  if (world.whackGame) {
    stepPlayerPhysics(world, world.players.p1, in1, dt);
    stepPlayerPhysics(world, world.players.p2, in2, dt);
    stepWhackMinigame(world, in1, in2, dt);
    return;
  }

  updatePlatforms(world, dt);
  stepAbilities(world, in1, in2, dt);
  stepPlayerPhysics(world, world.players.p1, in1, dt);
  stepPlayerPhysics(world, world.players.p2, in2, dt);

  // Soft 3D player-to-player capsule separation so Cody & May never clip inside each other!
  const pl1 = world.players.p1;
  const pl2 = world.players.p2;
  if (!pl1.dead && !pl2.dead && !pl1.hookedNailId && !pl2.hookedNailId && Math.abs(pl1.y - pl2.y) < 1.35) {
    const dx = pl2.x - pl1.x;
    const dz = pl2.z - pl1.z;
    const d = Math.hypot(dx, dz);
    const minSep = 0.78;
    if (d > 0.001 && d < minSep) {
      const push = (minSep - d) * 0.5;
      const ux = dx / d;
      const uz = dz / d;
      pl1.x -= ux * push;
      pl1.z -= uz * push;
      pl2.x += ux * push;
      pl2.z += uz * push;
    }
  }

  updateHazardsAndPickups(world, dt);

  if (!world.boss) {
    const midY = (world.players.p1.y + world.players.p2.y) / 2;
    const progress = clamp(midY / 15.0, 0, 1);
    world.tensionLevel = 0.18 + progress * 0.65;
  }

  if (world.boss) {
    stepBoss(world, dt);
    if (world.boss.state === 'defeated') {
      const def = getLevelDef(world.chapterId);
      world.status = 'victory';
      world.clearStats = {
        chapterId: world.chapterId,
        timeSec: Math.round(world.elapsedSec),
        deaths: world.deaths,
        starGears: 3,
        totalStarGears: 3,
        synergyCombos: world.synergyCombos,
        rating: computeRating(world),
        nextChapter: def.nextChapter,
      };
      world.events.push({ type: 'chapter_clear', x: 0, y: 1, z: 0 });
      return;
    }
  }

  // Dual-death checkpoint reset
  if (world.players.p1.dead && world.players.p2.dead) {
    world.dualDeathTimer += dt;
    if (world.dualDeathTimer >= DUAL_DEATH_RESET_TIME) resetToCheckpoint(world);
  } else {
    world.dualDeathTimer = 0;
  }

  // 3D Portals
  const p1 = world.players.p1;
  const p2 = world.players.p2;
  world.arcadeTriggerChapter = null;

  for (const portal of world.portals) {
    const p1In = !p1.dead && dist2D(p1.x, p1.z, portal.x, portal.z) <= portal.radius && Math.abs(p1.y - portal.y) < 2.0;
    const p2In = !p2.dead && dist2D(p2.x, p2.z, portal.x, portal.z) <= portal.radius && Math.abs(p2.y - portal.y) < 2.0;

    if (portal.kind === 'exit') {
      if (p1In && !p1.portalEntered) {
        p1.portalEntered = true;
        p1.x = portal.x;
        p1.y = portal.y;
        p1.z = portal.z;
        p1.vx = p1.vy = p1.vz = 0;
        p1.hookedNailId = null;
        p1.invulnTimer = 999;
        world.events.push({ type: 'portal_enter', x: portal.x, y: portal.y + 1.2, z: portal.z, role: 'p1' });
      }
      if (p2In && !p2.portalEntered) {
        p2.portalEntered = true;
        p2.x = portal.x;
        p2.y = portal.y;
        p2.z = portal.z;
        p2.vx = p2.vy = p2.vz = 0;
        p2.hookedNailId = null;
        p2.invulnTimer = 999;
        world.events.push({ type: 'portal_enter', x: portal.x, y: portal.y + 1.2, z: portal.z, role: 'p2' });
      }
      if (p1.portalEntered && p2.portalEntered) {
        world.exitHoldTimer += dt;
        if (world.exitHoldTimer >= 0.35) {
          const def = getLevelDef(world.chapterId);
          world.status = 'cleared';
          world.clearStats = {
            chapterId: world.chapterId,
            timeSec: Math.round(world.elapsedSec),
            deaths: world.deaths,
            starGears: world.collectibles.filter((c) => c.kind === 'star_gear' && c.collected).length,
            totalStarGears: world.collectibles.filter((c) => c.kind === 'star_gear').length,
            synergyCombos: world.synergyCombos,
            rating: computeRating(world),
            nextChapter: def.nextChapter,
          };
          world.events.push({ type: 'chapter_clear', x: portal.x, y: portal.y + 1, z: portal.z });
        }
      }
    } else if (portal.kind === 'arcade' && portal.targetChapter) {
      if ((p1In && in1.skill2Pressed) || (p2In && in2.skill2Pressed)) {
        world.arcadeTriggerChapter = portal.targetChapter;
      }
    }
  }
}
