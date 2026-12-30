import {
  CLONE_SWAP_COOLDOWN,
  FREEZE_COOLDOWN,
  FREEZE_DURATION,
  FREEZE_RANGE,
  HAMMER_COOLDOWN,
  HAMMER_DURATION,
  HAMMER_RADIUS,
  HOOK_RANGE,
  MAG_BLOCK_RANGE,
  MAG_RANGE,
  MAG_REPEL_IMPULSE_XZ,
  MAG_REPEL_IMPULSE_Y,
  MAX_NAILS,
  NAIL_LIFE,
  NAIL_MAX_RANGE,
  NAIL_SPEED,
  POLARITY_FLIP_COOLDOWN,
  REWIND_DECAY,
  REWIND_RANGE,
  REWIND_SPEED,
  clamp,
  dist2D,
  dist3D,
} from '../constants';
import type { InputState, NailState, PlayerState, Vec3, WorldState } from '../types';
import { awardSynergy, boxOverlaps, platformToBox, triggerDash } from './physics';
import { hitBossValve } from './boss';

export function stepAbilities(
  world: WorldState,
  in1: InputState,
  in2: InputState,
  dt: number
): void {
  const p1 = world.players.p1;
  const p2 = world.players.p2;

  if (world.abilityKit === 'nail_hammer') {
    stepNailAbility(world, p1, in1);
    stepHammerAbility(world, p2, in2);
    stepNails(world, dt);
    stepGrappleSwing3D(world, p2, in2, dt);
  } else if (world.abilityKit === 'magnet') {
    stepMagnetAbility(world, p1, p2, in1, in2, dt);
  } else if (world.abilityKit === 'time_clone') {
    stepTimeAbility(world, p1, in1, dt);
    stepCloneAbility(world, p2, in2, dt);
  }

  // Escapement levers & Bell switches activate on touch OR hammer/nail!
  for (const sw of world.switches) {
    if (sw.kind === 'escapement_lever' || sw.kind === 'bell_switch') {
      const touchR = sw.kind === 'escapement_lever' ? 1.18 : sw.radius + 0.65;
      const touched = [p1, p2].some(
        (p) => !p.dead && !p.portalEntered && dist2D(p.x, p.z, sw.x, sw.z) <= touchR && Math.abs(p.y - sw.y) < 1.5
      );
      if (touched && !sw.active && sw.cooldown <= 0) {
        sw.active = true;
        sw.cooldown = 0.4;
        world.shakeMag = Math.max(world.shakeMag, 5.5);
        world.events.push({ type: 'switch_hit', x: sw.x, y: sw.y + 0.4, z: sw.z });
        awardSynergy(world, 'p1');
      }
    }
  }
}

/**
 * Finds Cody's 3D Nailgun aim direction + optional locked 3D target point
 * (used BOTH by simulation firing AND by the 3D renderer's cyan laser reticle!).
 */
export function findNailAim3D(
  world: WorldState,
  p: PlayerState,
  useCamYaw = true,
  camPitch = 0.32
): { dir: Vec3; target: Vec3 | null } {
  const ox = p.x;
  const oy = p.y + 1.05;
  const oz = p.z;
  const yaw = useCamYaw ? p.camYaw : p.yaw;
  const fwdX = -Math.sin(yaw);
  const fwdZ = -Math.cos(yaw);

  let bestScore = NAIL_MAX_RANGE;
  let bestPt: Vec3 | null = null;

  const consider = (tx: number, ty: number, tz: number, bonus = 1.0) => {
    const dx = tx - ox;
    const dy = ty - oy;
    const dz = tz - oz;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.7 || d > NAIL_MAX_RANGE) return;
    const horizD = Math.hypot(dx, dz) || 0.001;
    const dot = (dx * fwdX + dz * fwdZ) / horizD;
    if (dot < 0.34) return; // responsive ~70° forward camera cone for 3D vertical arenas
    const score = (d / bonus) * (1.35 - dot * 0.45);
    if (score < bestScore) {
      bestScore = score;
      bestPt = { x: tx, y: ty, z: tz };
    }
  };

  if (world.boss && world.boss.state !== 'defeated') {
    const b = world.boss;
    if (!b.nozzleJammed) consider(b.nozzleX, b.nozzleY, b.nozzleZ, 1.5);
    if (b.phase === 3) {
      const cos = Math.cos(b.yaw);
      const sin = Math.sin(b.yaw);
      if (!b.ventLJammed) consider(b.x - cos * 1.85, b.y + 1.8, b.z + sin * 1.85, 1.4);
      if (!b.ventRJammed) consider(b.x + cos * 1.85, b.y + 1.8, b.z - sin * 1.85, 1.4);
    }
  }

  for (const sw of world.switches) {
    if (!sw.active && sw.kind === 'nail_target') {
      consider(sw.x, sw.y, sw.z, 1.55);
    } else if (!sw.active && (sw.kind === 'escapement_lever' || sw.kind === 'bell_switch')) {
      consider(sw.x, sw.y + 0.85, sw.z, 1.25);
    }
  }

  for (const plat of world.platforms) {
    if (!plat.intact) continue;
    if (
      plat.kind !== 'wood_wall' &&
      plat.kind !== 'wood_beam' &&
      plat.kind !== 'wood_slider' &&
      plat.kind !== 'boss_board'
    ) {
      continue;
    }
    const tx = clamp(ox + fwdX * 4, plat.x - plat.w * 0.38, plat.x + plat.w * 0.38);
    const ty =
      plat.kind === 'wood_beam'
        ? plat.y - plat.h * 0.55
        : plat.kind === 'wood_slider'
          ? plat.y - Math.min(0.35, plat.h * 0.5)
          : clamp(oy + 1.2, plat.y - plat.h + 0.5, plat.y - 0.35);
    const tz = clamp(oz + fwdZ * 4, plat.z - plat.d * 0.38, plat.z + plat.d * 0.38);
    consider(tx, ty, tz, plat.kind === 'wood_beam' || plat.kind === 'wood_slider' ? 1.3 : 1.0);
  }

  if (bestPt !== null) {
    const pt: Vec3 = bestPt;
    const dx = pt.x - ox;
    const dy = pt.y - oy;
    const dz = pt.z - oz;
    const l = Math.hypot(dx, dy, dz) || 1;
    return { dir: { x: dx / l, y: dy / l, z: dz / l }, target: pt };
  }

  const freePitch = clamp(0.36 - camPitch, -0.28, 0.52);
  const cp = Math.cos(freePitch);
  return { dir: { x: fwdX * cp, y: Math.sin(freePitch), z: fwdZ * cp }, target: null };
}

function stepNailAbility(world: WorldState, p: PlayerState, input: InputState): void {
  if (p.dead || p.portalEntered) return;

  // Skill 2: Recall nails (+ fluid 3D Dash when actively steering!)
  if (input.skill2Pressed && p.skill2Cooldown <= 0) {
    const active = world.nails.filter((n) => !n.recalling);
    if (active.length > 0) {
      for (const n of active) {
        if (n.stuckPlatformId) {
          const plat = world.platforms.find((pl) => pl.id === n.stuckPlatformId);
          if (plat && plat.pinnedByNailId === n.id) plat.pinnedByNailId = null;
        }
        if (n.stuckBossPart && world.boss) {
          if (n.stuckBossPart === 'nozzle') world.boss.nozzleJammed = false;
          if (n.stuckBossPart === 'vent_l') world.boss.ventLJammed = false;
          if (n.stuckBossPart === 'vent_r') world.boss.ventRJammed = false;
        }
        n.recalling = true;
        n.embedded = false;
      }
      p.skill2Cooldown = 0.25;
      world.events.push({ type: 'nail_recall', x: p.x, y: p.y + 1, z: p.z, role: 'p1' });
      if (Math.hypot(input.moveX, input.moveZ) > 0.45 && p.dashCooldown <= 0) {
        triggerDash(p, input, world);
      }
    } else {
      triggerDash(p, input, world);
    }
  }

  // Skill 1: Fire 3D Nail
  if (input.skill1Pressed && p.skill1Cooldown <= 0) {
    const nonRecalling = world.nails.filter((n) => !n.recalling);
    if (nonRecalling.length >= MAX_NAILS) {
      const oldest = nonRecalling[0];
      if (oldest.stuckPlatformId) {
        const plat = world.platforms.find((pl) => pl.id === oldest.stuckPlatformId);
        if (plat && plat.pinnedByNailId === oldest.id) plat.pinnedByNailId = null;
      }
      oldest.recalling = true;
      oldest.embedded = false;
    }

    const { dir } = findNailAim3D(world, p, true, input.camPitch);
    p.yaw = Math.atan2(-dir.x, -dir.z);
    const id = `n_${world.tick}_${world.nails.length}`;
    const nail: NailState = {
      id,
      x: p.x + dir.x * 0.55,
      y: p.y + 1.05 + dir.y * 0.55,
      z: p.z + dir.z * 0.55,
      vx: dir.x * NAIL_SPEED,
      vy: dir.y * NAIL_SPEED,
      vz: dir.z * NAIL_SPEED,
      dirX: dir.x,
      dirY: dir.y,
      dirZ: dir.z,
      embedded: false,
      stuckPlatformId: null,
      stuckBossPart: null,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      life: NAIL_LIFE,
      recalling: false,
    };
    world.nails.push(nail);
    p.skill1Cooldown = 0.22;
    p.squashX = 0.88;
    p.squashY = 1.12;
    world.events.push({ type: 'nail_fire', x: nail.x, y: nail.y, z: nail.z, role: 'p1' });
  }
}

function stepNails(world: WorldState, dt: number): void {
  const p1 = world.players.p1;
  const keep: NailState[] = [];

  for (const n of world.nails) {
    if (n.recalling) {
      const dx = p1.x - n.x;
      const dy = p1.y + 1.0 - n.y;
      const dz = p1.z - n.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 0.75) continue;
      const spd = 34 * dt;
      n.x += (dx / d) * spd;
      n.y += (dy / d) * spd;
      n.z += (dz / d) * spd;
      keep.push(n);
      continue;
    }

    n.life -= dt;
    if (n.life <= 0) {
      if (n.stuckPlatformId) {
        const plat = world.platforms.find((pl) => pl.id === n.stuckPlatformId);
        if (plat && plat.pinnedByNailId === n.id) plat.pinnedByNailId = null;
      }
      continue;
    }

    if (n.embedded) {
      if (n.stuckPlatformId) {
        const plat = world.platforms.find((pl) => pl.id === n.stuckPlatformId);
        if (!plat || !plat.intact) continue;
        n.x = plat.x + n.offsetX;
        n.y = plat.y + n.offsetY;
        n.z = plat.z + n.offsetZ;
      } else if (n.stuckBossPart && world.boss) {
        const b = world.boss;
        const cos = Math.cos(b.yaw);
        const sin = Math.sin(b.yaw);
        if (n.stuckBossPart === 'nozzle') {
          n.x = b.nozzleX;
          n.y = b.nozzleY;
          n.z = b.nozzleZ;
        } else if (n.stuckBossPart === 'vent_l') {
          n.x = b.x - cos * 1.85;
          n.y = b.y + 1.8;
          n.z = b.z + sin * 1.85;
        } else {
          n.x = b.x + cos * 1.85;
          n.y = b.y + 1.8;
          n.z = b.z - sin * 1.85;
        }
      }
      keep.push(n);
      continue;
    }

    // In-flight 3D nail
    const prevX = n.x;
    const prevY = n.y;
    const prevZ = n.z;
    n.x += n.vx * dt;
    n.y += n.vy * dt;
    n.z += n.vz * dt;

    if (dist3D(p1.x, p1.y + 1, p1.z, n.x, n.y, n.z) > NAIL_MAX_RANGE) {
      n.recalling = true;
      keep.push(n);
      continue;
    }

    // Boss weakpoints
    if (world.boss && world.boss.state !== 'defeated') {
      const b = world.boss;
      if (!b.nozzleJammed && dist3D(n.x, n.y, n.z, b.nozzleX, b.nozzleY, b.nozzleZ) < 1.45) {
        n.embedded = true;
        n.stuckBossPart = 'nozzle';
        b.nozzleJammed = true;
        b.valveExposed = true;
        b.state = 'overheated';
        b.stateTimer = 5.0;
        b.eyeMood = 'dizzy';
        awardSynergy(world, 'p1');
        world.shakeMag = Math.max(world.shakeMag, 9);
        world.events.push({ type: 'nail_pin', x: b.nozzleX, y: b.nozzleY, z: b.nozzleZ, role: 'p1' });
        keep.push(n);
        continue;
      }
      if (b.phase === 3) {
        const cos = Math.cos(b.yaw);
        const sin = Math.sin(b.yaw);
        const vl = { x: b.x - cos * 1.85, y: b.y + 1.8, z: b.z + sin * 1.85 };
        const vr = { x: b.x + cos * 1.85, y: b.y + 1.8, z: b.z - sin * 1.85 };
        if (!b.ventLJammed && dist3D(n.x, n.y, n.z, vl.x, vl.y, vl.z) < 1.35) {
          n.embedded = true;
          n.stuckBossPart = 'vent_l';
          b.ventLJammed = true;
          awardSynergy(world, 'p1');
          world.events.push({ type: 'nail_pin', x: vl.x, y: vl.y, z: vl.z, role: 'p1' });
          keep.push(n);
          continue;
        }
        if (!b.ventRJammed && dist3D(n.x, n.y, n.z, vr.x, vr.y, vr.z) < 1.35) {
          n.embedded = true;
          n.stuckBossPart = 'vent_r';
          b.ventRJammed = true;
          awardSynergy(world, 'p1');
          world.events.push({ type: 'nail_pin', x: vr.x, y: vr.y, z: vr.z, role: 'p1' });
          keep.push(n);
          continue;
        }
      }
    }

    // Nail Target / Lever / Bell switch hits by 3D Nailgun
    let hitSwitch = false;
    for (const sw of world.switches) {
      if (
        sw.active ||
        (sw.kind !== 'nail_target' && sw.kind !== 'escapement_lever' && sw.kind !== 'bell_switch')
      ) {
        continue;
      }
      const targetY = sw.kind === 'nail_target' ? sw.y : sw.y + 0.75;
      const hitRad = sw.kind === 'nail_target' ? sw.radius + 0.45 : sw.radius + 0.35;
      if (dist3D(n.x, n.y, n.z, sw.x, targetY, sw.z) < hitRad) {
        sw.active = true;
        sw.cooldown = 0.4;
        n.recalling = true;
        world.shakeMag = Math.max(world.shakeMag, 6.8);
        awardSynergy(world, 'p1');
        world.events.push({ type: 'switch_hit', x: sw.x, y: targetY, z: sw.z, role: 'p1' });
        hitSwitch = true;
        break;
      }
    }
    if (hitSwitch) {
      keep.push(n);
      continue;
    }

    // Platform hits (4 sub-steps along segment to prevent tunneling)
    let hit = false;
    for (const plat of world.platforms) {
      if (!plat.intact || (plat.kind === 'gate' && plat.open)) continue;
      const b = platformToBox(plat);
      let hitPt: Vec3 | null = null;
      for (let s = 1; s <= 4; s++) {
        const t = s / 4;
        const sx = prevX + (n.x - prevX) * t;
        const sy = prevY + (n.y - prevY) * t;
        const sz = prevZ + (n.z - prevZ) * t;
        if (
          sx >= b.minX - 0.18 &&
          sx <= b.maxX + 0.18 &&
          sy >= b.minY - 0.18 &&
          sy <= b.maxY + 0.18 &&
          sz >= b.minZ - 0.18 &&
          sz <= b.maxZ + 0.18
        ) {
          hitPt = { x: sx, y: sy, z: sz };
          break;
        }
      }
      if (!hitPt) continue;

      if (
        plat.kind === 'wood_wall' ||
        plat.kind === 'wood_beam' ||
        plat.kind === 'wood_slider' ||
        plat.kind === 'boss_board'
      ) {
        n.embedded = true;
        n.vx = n.vy = n.vz = 0;
        n.stuckPlatformId = plat.id;
        n.offsetX = clamp(hitPt.x - plat.x, -plat.w / 2, plat.w / 2);
        n.offsetY = clamp(hitPt.y - plat.y, -plat.h, 0);
        n.offsetZ = clamp(hitPt.z - plat.z, -plat.d / 2, plat.d / 2);
        n.x = plat.x + n.offsetX;
        n.y = plat.y + n.offsetY;
        n.z = plat.z + n.offsetZ;
        if (plat.kind === 'wood_slider') {
          plat.pinnedByNailId = n.id;
          plat.shakeTimer = 0.25;
          world.events.push({ type: 'nail_pin', x: n.x, y: n.y, z: n.z, role: 'p1', material: 'wood' });
        } else {
          world.events.push({ type: 'nail_stick', x: n.x, y: n.y, z: n.z, role: 'p1', material: 'wood' });
        }
        awardSynergy(world, 'p1');
        hit = true;
        break;
      } else {
        n.recalling = true;
        world.events.push({ type: 'nail_stick', x: hitPt.x, y: hitPt.y, z: hitPt.z, role: 'p1', material: 'iron', intensity: 0.4 });
        hit = true;
        break;
      }
    }

    if (hit) {
      keep.push(n);
      continue;
    }
    keep.push(n);
  }

  world.nails = keep;
}

export function findNearestHookableNail3D(world: WorldState, p: PlayerState): NailState | null {
  let best: NailState | null = null;
  let bestD = HOOK_RANGE;
  const fwdX = -Math.sin(p.yaw);
  const fwdZ = -Math.cos(p.yaw);
  for (const n of world.nails) {
    if (!n.embedded || n.recalling || n.stuckBossPart) continue;
    if (n.y < p.y + 1.0) continue;
    const dx = n.x - p.x;
    const dz = n.z - p.z;
    const hDist = Math.hypot(dx, dz);
    // Do not re-latch onto a nail already well behind May's facing direction!
    if (hDist > 0.8 && (dx * fwdX + dz * fwdZ) / hDist < -0.15) continue;
    const d = dist3D(p.x, p.y + 1.0, p.z, n.x, n.y, n.z);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

function stepHammerAbility(world: WorldState, p: PlayerState, input: InputState): void {
  if (p.dead || p.portalEntered) return;

  // Skill 2: 3D Dash
  if (input.skill2Pressed) {
    triggerDash(p, input, world);
  }

  // Skill 1:
  // - When AIRBORNE near an overhead Nail in front: latch & 3D Grapple Swing!
  // - When GROUNDED (or no overhead Nail): ALWAYS unleash May's Giant Warhammer Slam!
  if (input.skill1Pressed && !p.hookedNailId) {
    const hookNail = !p.grounded && p.magPulseTimer <= 0.15 ? findNearestHookableNail3D(world, p) : null;
    if (hookNail) {
      const dx = hookNail.x - p.x;
      const dz = hookNail.z - p.z;
      const hLen = Math.hypot(dx, dz);
      const dirX = hLen > 0.25 ? dx / hLen : -Math.sin(p.yaw);
      const dirZ = hLen > 0.25 ? dz / hLen : -Math.cos(p.yaw);
      p.hookedNailId = hookNail.id;
      p.hookTimer = 0;
      p.hookLen = clamp(dist3D(p.x, p.y + 1.0, p.z, hookNail.x, hookNail.y, hookNail.z), 2.2, 3.4);
      p.hookDirX = dirX;
      p.hookDirZ = dirZ;
      p.hookProgress = -0.85;
      p.yaw = Math.atan2(-dirX, -dirZ);
      p.grounded = false;
      p.standingPlatformId = null;
      awardSynergy(world, 'p2');
      world.events.push({ type: 'hook_latch', x: hookNail.x, y: hookNail.y, z: hookNail.z, role: 'p2' });
      return;
    }

    if (p.hammerCooldown <= 0) {
      p.hammerSwingTimer = HAMMER_DURATION;
      p.hammerCooldown = HAMMER_COOLDOWN;
      p.squashX = 1.28;
      p.squashY = 0.78;
      const fwdX = -Math.sin(p.yaw);
      const fwdZ = -Math.cos(p.yaw);
      const hitX = p.x + fwdX * 1.15;
      const hitY = p.y + 0.6;
      const hitZ = p.z + fwdZ * 1.15;

      // ALWAYS emit big visible 3D golden hammer swing + shockwave ring!
      world.events.push({ type: 'hammer_swing', x: hitX, y: p.y + 0.12, z: hitZ, role: 'p2' });
      world.shakeMag = Math.max(world.shakeMag, 4.5);

      const strikeBox = {
        minX: hitX - HAMMER_RADIUS,
        maxX: hitX + HAMMER_RADIUS,
        minY: p.y - 0.8,
        maxY: p.y + 2.6,
        minZ: hitZ - HAMMER_RADIUS,
        maxZ: hitZ + HAMMER_RADIUS,
      };

      let hitSomething = false;

      // 1. Shatter 3D Cracked Glass barriers
      for (const plat of world.platforms) {
        if (plat.kind === 'cracked_glass' && plat.intact && boxOverlaps(strikeBox, platformToBox(plat))) {
          plat.intact = false;
          world.hitstopTimer = 0.05;
          world.shakeMag = Math.max(world.shakeMag, 10);
          awardSynergy(world, 'p2');
          hitSomething = true;
          world.events.push({
            type: 'glass_shatter',
            x: plat.x,
            y: plat.y - plat.h / 2,
            z: plat.z,
            role: 'p2',
            intensity: 1,
          });
        }
      }

      // 2. Slam 3D Floor Switches, Overload Buttons & Spring Launch Catapults
      for (const sw of world.switches) {
        const padX = sw.launchPadX ?? sw.x + 4.8;
        const padZ = sw.launchPadZ ?? sw.z;
        const dSw = Math.min(dist2D(hitX, hitZ, sw.x, sw.z), dist2D(p.x, p.z, sw.x, sw.z));
        const dPad = sw.kind === 'seesaw' ? Math.min(dist2D(hitX, hitZ, padX, padZ), dist2D(p.x, p.z, padX, padZ)) : 999;
        const d = Math.min(dSw, dPad);
        if (d > sw.radius + HAMMER_RADIUS * 0.75 || Math.abs(p.y - sw.y) > 2.2) continue;

        if (
          sw.kind === 'hammer_switch' ||
          sw.kind === 'overload_switch' ||
          sw.kind === 'bell_switch' ||
          sw.kind === 'escapement_lever'
        ) {
          if (sw.cooldown > 0) continue;
          sw.active = true;
          sw.cooldown = 0.4;
          hitSomething = true;
          world.hitstopTimer = 0.04;
          world.shakeMag = Math.max(world.shakeMag, 8);
          awardSynergy(world, 'p2');
          world.events.push({ type: 'switch_hit', x: sw.x, y: sw.y + 0.3, z: sw.z, role: 'p2' });
        } else if (sw.kind === 'seesaw') {
          // Slamming EITHER the Red Charge Button OR directly on the Blue Spring Pad Super-Charges & Catapults!
          sw.active = true;
          sw.cooldown = 0.35;
          hitSomething = true;
          world.shakeMag = Math.max(world.shakeMag, 8.5);
          let launchedSomeone = false;
          for (const rider of [world.players.p1, world.players.p2]) {
            if (!rider.dead && dist2D(rider.x, rider.z, padX, padZ) < 2.4 && Math.abs(rider.y - sw.y) < 2.8) {
              rider.vx = sw.launchVx ?? 0;
              rider.vy = sw.launchVy ?? 15.8;
              rider.vz = sw.launchVz ?? -4.8;
              rider.grounded = false;
              rider.standingPlatformId = null;
              rider.jumpsLeft = 2;
              rider.magPulseTimer = 0.78;
              rider.squashX = 0.72;
              rider.squashY = 1.36;
              launchedSomeone = true;
              awardSynergy(world, 'p2');
              world.events.push({ type: 'seesaw_launch', x: rider.x, y: rider.y, z: rider.z, role: rider.role });
            }
          }
          if (!launchedSomeone) {
            world.events.push({ type: 'switch_hit', x: sw.x, y: sw.y + 0.3, z: sw.z, role: 'p2' });
          }
        }
      }

      // 3. Smash 3D Vacuum Boss exposed valve / stunned core!
      if (world.boss && world.boss.state !== 'defeated') {
        const b = world.boss;
        const valveD = dist3D(hitX, hitY, hitZ, b.valveX, b.valveY, b.valveZ);
        const coreD = dist2D(hitX, hitZ, b.x, b.z);
        if ((b.valveExposed && valveD < 3.4) || ((b.state === 'overheated' || b.state === 'stunned') && coreD < 4.2)) {
          hitBossValve(world, !p.grounded ? 60 : 40);
          hitSomething = true;
        }
      }

      if (hitSomething) {
        world.events.push({ type: 'hammer_smash', x: hitX, y: hitY, z: hitZ, role: 'p2' });
      }
    }
  }
}

function stepGrappleSwing3D(world: WorldState, p: PlayerState, input: InputState, dt: number): void {
  if (!p.hookedNailId) return;
  const nail = world.nails.find((n) => n.id === p.hookedNailId && !n.recalling);
  if (!nail || p.dead || p.portalEntered) {
    p.hookedNailId = null;
    p.hookTimer = 0;
    return;
  }

  p.hookTimer += dt;
  // Advance smooth 3D pendulum arc from -0.85 rad to +0.88 rad (~0.52s cross-chasm swing!)
  p.hookProgress = Math.min(0.95, p.hookProgress + dt * 3.3);
  const angle = p.hookProgress * 0.95; // radians from vertical

  const horizOffset = Math.sin(angle) * p.hookLen;
  const vertDrop = Math.cos(angle) * p.hookLen;
  p.x = nail.x + p.hookDirX * horizOffset;
  p.z = nail.z + p.hookDirZ * horizOffset;
  p.y = nail.y - vertDrop - 0.9;
  p.vx = p.hookDirX * 10.2;
  p.vz = p.hookDirZ * 10.2;
  p.vy = Math.sin(angle) * 7.5;
  p.yaw = Math.atan2(-p.hookDirX, -p.hookDirZ);

  const manualRelease = input.jumpPressed || (p.hookTimer >= 0.18 && input.skill1Pressed);
  const autoForwardRelease = p.hookProgress >= 0.78 && (!input.skill1 || p.hookProgress >= 0.92);

  if (manualRelease || autoForwardRelease) {
    p.hookedNailId = null;
    p.hookTimer = 0;
    p.vx = p.hookDirX * 11.2;
    p.vz = p.hookDirZ * 11.2;
    p.vy = 12.0;
    p.magPulseTimer = 0.75;
    p.jumpsLeft = 1;
    p.squashX = 0.76;
    p.squashY = 1.3;
    world.events.push({ type: 'hook_release', x: p.x, y: p.y + 0.8, z: p.z, role: 'p2' });
  }
}

// ---------- Chapter 2: 3D Magnetic Poles ----------
function stepMagnetAbility(
  world: WorldState,
  p1: PlayerState,
  p2: PlayerState,
  in1: InputState,
  in2: InputState,
  dt: number
): void {
  const pairs: Array<[PlayerState, InputState]> = [
    [p1, in1],
    [p2, in2],
  ];

  for (const [p, inp] of pairs) {
    if (p.dead || p.portalEntered) {
      p.magActive = false;
      continue;
    }
    p.magActive = inp.skill1;
    if (inp.skill2Pressed && p.skill2Cooldown <= 0) {
      p.polarity = p.polarity === 'N' ? 'S' : 'N';
      p.skill2Cooldown = POLARITY_FLIP_COOLDOWN;
      world.events.push({ type: 'polarity_flip', x: p.x, y: p.y + 1, z: p.z, role: p.role });
    }
  }

  const d = dist3D(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
  if (!p1.dead && !p2.dead && !p1.portalEntered && !p2.portalEntered && d < MAG_RANGE && (p1.magActive || p2.magActive)) {
    const samePole = p1.polarity === p2.polarity;
    if (samePole) {
      // Same-Pole 3D Repel Super-Launch!
      if ((in1.skill1Pressed && p1.skill1Cooldown <= 0) || (in2.skill1Pressed && p2.skill1Cooldown <= 0)) {
        const flyer = p1.y > p2.y + 0.25 ? p1 : p2.y > p1.y + 0.25 ? p2 : p2.z <= p1.z ? p2 : p1;
        const anchor = flyer === p1 ? p2 : p1;
        let dx = flyer.x - anchor.x;
        let dz = flyer.z - anchor.z;
        const hl = Math.hypot(dx, dz);
        if (hl < 0.2) {
          dx = -Math.sin(flyer.yaw);
          dz = -Math.cos(flyer.yaw);
        } else {
          dx /= hl;
          dz /= hl;
        }
        flyer.vx = dx * MAG_REPEL_IMPULSE_XZ;
        flyer.vz = dz * MAG_REPEL_IMPULSE_XZ;
        flyer.vy = MAG_REPEL_IMPULSE_Y + 0.8;
        flyer.grounded = false;
        flyer.jumpsLeft = 1;
        p1.skill1Cooldown = 0.45;
        p2.skill1Cooldown = 0.45;
        p1.magPulseTimer = 0.75;
        p2.magPulseTimer = 0.75;
        world.shakeMag = Math.max(world.shakeMag, 8);
        awardSynergy(world, in1.skill1Pressed ? 'p1' : 'p2');
        world.events.push({
          type: 'magnet_launch',
          x: (p1.x + p2.x) / 2,
          y: (p1.y + p2.y) / 2 + 0.8,
          z: (p1.z + p2.z) / 2,
        });
      }
    } else {
      // Opposite-Pole 3D Attract — Grounded upper anchor hoists lower partner up cliffs!
      const upper = p1.y >= p2.y ? p1 : p2;
      const lower = upper === p1 ? p2 : p1;
      if (upper.grounded && upper.y - lower.y > 0.3) {
        const dx = upper.x - lower.x;
        const dz = upper.z - lower.z;
        const hl = Math.hypot(dx, dz) || 1;
        lower.vy = Math.min(13.8, Math.max(lower.vy, 3.8) + 58 * dt);
        lower.vx = (dx / hl) * 7.2;
        lower.vz = (dz / hl) * 7.2;
        lower.grounded = false;
        lower.magPulseTimer = 0.25;
      } else if (d > 1.3) {
        const dx = (p2.x - p1.x) / d;
        const dz = (p2.z - p1.z) / d;
        p1.vx += dx * 16 * dt;
        p1.vz += dz * 16 * dt;
        p2.vx -= dx * 16 * dt;
        p2.vz -= dz * 16 * dt;
      }
      if (in1.skill1Pressed || in2.skill1Pressed) {
        world.events.push({ type: 'magnet_pulse', x: (p1.x + p2.x) / 2, y: p1.y + 1, z: (p1.z + p2.z) / 2 });
      }
    }
  }

  // Player-to-3D Magnetic Bridges, Gondolas, Gates & Lifts
  for (const [p, inp] of pairs) {
    if (p.dead || p.portalEntered || !inp.skill1) continue;
    for (const plat of world.platforms) {
      if (plat.kind !== 'mag_block' && plat.kind !== 'mag_gate') continue;
      if (dist3D(p.x, p.y, p.z, plat.x, plat.y, plat.z) > MAG_BLOCK_RANGE) continue;

      const same = p.polarity === (plat.polarity ?? 'N');
      if (plat.kind === 'mag_gate') {
        plat.magVel += (same ? 18 : -6) * dt;
      } else if (plat.axis === 'y') {
        // Vertical lift: same-pole repels UPWARD (+Y), opposite lowers
        plat.magVel += (same ? 18 : -12) * dt;
      } else if (plat.axis === 'z') {
        const riding = p.standingPlatformId === plat.id;
        const dir = riding ? (same ? -Math.cos(p.yaw) : Math.cos(p.yaw)) : same ? -Math.sign(p.z - plat.z || 1) : Math.sign(p.z - plat.z || -1);
        plat.magVel += dir * 24 * dt;
      } else {
        const riding = p.standingPlatformId === plat.id;
        const dir = riding ? (same ? -Math.sin(p.yaw) : Math.sin(p.yaw)) : same ? -Math.sign(p.x - plat.x || 1) : Math.sign(p.x - plat.x || -1);
        plat.magVel += dir * 24 * dt;
      }
      if (inp.skill1Pressed) {
        awardSynergy(world, p.role);
        world.events.push({ type: 'magnet_pulse', x: plat.x, y: plat.y, z: plat.z, role: p.role });
      }
    }
  }
}

// ---------- Chapter 3: 3D Time Rewind & Holographic Clone ----------
function stepTimeAbility(world: WorldState, p: PlayerState, input: InputState, dt: number): void {
  p.rewinding = !p.dead && !p.portalEntered && input.skill1;
  if (p.rewinding && input.skill1Pressed) {
    world.events.push({ type: 'time_rewind', x: p.x, y: p.y + 1, z: p.z, role: 'p1' });
    awardSynergy(world, 'p1');
  }

  for (const plat of world.platforms) {
    if (plat.kind !== 'clock_bridge' && plat.kind !== 'clock_lift') continue;
    if (plat.frozenTimer > 0) continue;
    const inRange = !p.dead && dist3D(p.x, p.y, p.z, plat.x, plat.y, plat.z) < REWIND_RANGE;
    if (p.rewinding && inRange) {
      plat.progress = Math.min(1, plat.progress + REWIND_SPEED * dt);
    } else {
      const target = plat.initialProgress ?? 0;
      if (plat.progress > target) {
        plat.progress = Math.max(target, plat.progress - REWIND_DECAY * dt);
      }
    }
  }

  if (!p.dead && input.skill2Pressed && p.skill2Cooldown <= 0) {
    p.skill2Cooldown = FREEZE_COOLDOWN;
    p.freezePulseTimer = 0.55;
    for (const plat of world.platforms) {
      if (dist3D(p.x, p.y, p.z, plat.x, plat.y, plat.z) < FREEZE_RANGE) plat.frozenTimer = FREEZE_DURATION;
    }
    for (const h of world.hazards) {
      if (dist3D(p.x, p.y, p.z, h.x, h.y, h.z) < FREEZE_RANGE) h.frozenTimer = FREEZE_DURATION;
    }
    world.events.push({ type: 'time_freeze', x: p.x, y: p.y + 1, z: p.z, role: 'p1' });
    awardSynergy(world, 'p1');
  }
}

function stepCloneAbility(world: WorldState, p: PlayerState, input: InputState, dt: number): void {
  if (world.clone) world.clone.pulse += dt * 4.5;
  if (p.dead || p.portalEntered) return;

  if (input.skill2Pressed) {
    if (world.clone) {
      world.events.push({ type: 'clone_recall', x: world.clone.x, y: world.clone.y + 0.8, z: world.clone.z, role: 'p2' });
      world.clone = null;
    } else {
      triggerDash(p, input, world);
    }
  }

  if (input.skill1Pressed && p.swapCooldown <= 0) {
    p.swapCooldown = CLONE_SWAP_COOLDOWN;
    if (!world.clone) {
      world.clone = {
        owner: 'p2',
        x: p.x,
        y: p.y,
        z: p.z,
        radius: p.radius,
        height: p.height,
        yaw: p.yaw,
        pulse: 0,
      };
      awardSynergy(world, 'p2');
      world.events.push({ type: 'clone_spawn', x: p.x, y: p.y + 0.8, z: p.z, role: 'p2' });
    } else {
      const ox = p.x;
      const oy = p.y;
      const oz = p.z;
      p.x = world.clone.x;
      p.y = world.clone.y + 0.05;
      p.z = world.clone.z;
      p.vx = p.vz = 0;
      p.vy = 1.5;
      p.jumpsLeft = 2;
      world.clone.x = ox;
      world.clone.y = oy;
      world.clone.z = oz;
      world.events.push({ type: 'clone_swap', x: p.x, y: p.y + 0.8, z: p.z, role: 'p2' });
    }
  }
}
