import {
  AIR_ACCEL,
  AIR_DECEL,
  BUBBLE_RESPAWN_TIME,
  COYOTE_TIME,
  DASH_COOLDOWN,
  DASH_DURATION,
  DASH_SPEED,
  DOUBLE_JUMP_VEL,
  GRAVITY,
  GROUND_ACCEL,
  GROUND_DECEL,
  INVULN_TIME,
  JUMP_BUFFER_TIME,
  JUMP_VEL,
  MAX_FALL_SPEED,
  MOVE_SPEED,
  NAIL_PLATFORM_D,
  NAIL_PLATFORM_H,
  NAIL_PLATFORM_W,
  clamp,
  dist2D,
  dist3D,
  lerpAngle,
} from '../constants';
import type {
  InputState,
  PlatformState,
  PlayerState,
  Role,
  SurfaceMaterial,
  WorldState,
} from '../types';

export interface Box3D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  id: string;
  material: SurfaceMaterial;
  platform?: PlatformState;
}

export function boxOverlaps(a: Omit<Box3D, 'id' | 'material'>, b: Omit<Box3D, 'id' | 'material'>): boolean {
  return (
    a.minX < b.maxX &&
    a.maxX > b.minX &&
    a.minY < b.maxY &&
    a.maxY > b.minY &&
    a.minZ < b.maxZ &&
    a.maxZ > b.minZ
  );
}

export function platformToBox(p: PlatformState): Box3D {
  const mat: SurfaceMaterial =
    p.material ??
    (p.kind === 'cracked_glass'
      ? 'glass'
      : p.kind === 'mag_block' || p.kind === 'mag_gate' || p.kind === 'gate'
        ? 'iron'
        : p.kind === 'clock_bridge' || p.kind === 'clock_lift'
          ? 'brass'
          : 'wood');
  return {
    minX: p.x - p.w / 2,
    maxX: p.x + p.w / 2,
    minY: p.y - p.h,
    maxY: p.y,
    minZ: p.z - p.d / 2,
    maxZ: p.z + p.d / 2,
    id: p.id,
    material: mat,
    platform: p,
  };
}

export function playerToBox(p: { x: number; y: number; z: number; radius: number; height: number }) {
  return {
    minX: p.x - p.radius,
    maxX: p.x + p.radius,
    minY: p.y,
    maxY: p.y + p.height,
    minZ: p.z - p.radius,
    maxZ: p.z + p.radius,
  };
}

export function isPlatformSolid(p: PlatformState): boolean {
  if (!p.intact) return false;
  if (p.kind === 'gate' || p.kind === 'mag_gate') {
    return !p.open && p.progress < 0.72;
  }
  if (p.kind === 'drawbridge') {
    return p.open || p.progress > 0.35;
  }
  if (p.kind === 'clock_bridge') {
    return p.progress > 0.45;
  }
  return true;
}

export function getActiveSolidBoxes(world: WorldState): Box3D[] {
  const boxes: Box3D[] = [];
  for (const p of world.platforms) {
    if (isPlatformSolid(p)) {
      boxes.push(platformToBox(p));
    }
  }
  // Embedded nails act as climbable 3D stepping-stone platforms!
  for (const n of world.nails) {
    if (n.embedded && !n.recalling && !n.stuckBossPart) {
      boxes.push({
        minX: n.x - NAIL_PLATFORM_W / 2,
        maxX: n.x + NAIL_PLATFORM_W / 2,
        minY: n.y - NAIL_PLATFORM_H,
        maxY: n.y,
        minZ: n.z - NAIL_PLATFORM_D / 2,
        maxZ: n.z + NAIL_PLATFORM_D / 2,
        id: `nail:${n.id}`,
        material: 'iron',
      });
    }
  }
  // Solid 3D collision pedestals for interactive switches & spring launch pads (eliminates all prop clipping!)
  for (const sw of world.switches) {
    if (sw.kind === 'seesaw') {
      const btnH = sw.active ? 0.14 : 0.24;
      boxes.push({
        minX: sw.x - 0.82,
        maxX: sw.x + 0.82,
        minY: sw.y - 0.2,
        maxY: sw.y + btnH,
        minZ: sw.z - 0.82,
        maxZ: sw.z + 0.82,
        id: `sw:${sw.id}`,
        material: 'iron',
      });
      const padX = sw.launchPadX ?? sw.x + 4.8;
      const padZ = sw.launchPadZ ?? sw.z;
      boxes.push({
        minX: padX - 0.92,
        maxX: padX + 0.92,
        minY: sw.y - 0.2,
        maxY: sw.y + 0.5,
        minZ: padZ - 0.92,
        maxZ: padZ + 0.92,
        id: `pad:${sw.id}`,
        material: 'iron',
      });
    } else if (sw.kind === 'escapement_lever') {
      boxes.push({
        minX: sw.x - 0.36,
        maxX: sw.x + 0.36,
        minY: sw.y - 0.2,
        maxY: sw.y + 0.34,
        minZ: sw.z - 0.52,
        maxZ: sw.z + 0.52,
        id: `sw:${sw.id}`,
        material: 'iron',
      });
    } else if (sw.kind === 'hammer_switch' || sw.kind === 'overload_switch' || sw.kind === 'pressure_plate') {
      const r = sw.radius * 0.72;
      const h = sw.active ? 0.08 : 0.18;
      boxes.push({
        minX: sw.x - r,
        maxX: sw.x + r,
        minY: sw.y - 0.2,
        maxY: sw.y + h,
        minZ: sw.z - r,
        maxZ: sw.z + r,
        id: `sw:${sw.id}`,
        material: 'brass',
      });
    }
  }
  // Solid 3D hull collision for Vacuum Overlord Boss so players never clip inside Boss mesh!
  if (world.boss && world.boss.state !== 'defeated') {
    const b = world.boss;
    boxes.push({
      minX: b.x - 1.68,
      maxX: b.x + 1.68,
      minY: b.y - 0.5,
      maxY: b.y + 3.25,
      minZ: b.z - 1.68,
      maxZ: b.z + 1.68,
      id: 'boss:hull',
      material: 'iron',
    });
  }
  return boxes;
}

export function updatePlatforms(world: WorldState, dt: number): void {
  for (const p of world.platforms) {
    p.prevX = p.x;
    p.prevY = p.y;
    p.prevZ = p.z;
    if (p.shakeTimer > 0) p.shakeTimer = Math.max(0, p.shakeTimer - dt);

    if (p.frozenTimer > 0) {
      p.frozenTimer = Math.max(0, p.frozenTimer - dt);
      p.vx = p.vy = p.vz = 0;
      continue;
    }

    if (p.kind === 'wood_slider' && p.axis && p.range) {
      if (p.pinnedByNailId) {
        p.vx = p.vy = p.vz = 0;
      } else {
        const offset = Math.sin(world.time * (p.speed ?? 1.2) + (p.phase ?? 0)) * p.range;
        if (p.axis === 'x') p.x = p.baseX + offset;
        else if (p.axis === 'y') p.y = p.baseY + offset;
        else p.z = p.baseZ + offset;
        p.vx = (p.x - p.prevX) / dt;
        p.vy = (p.y - p.prevY) / dt;
        p.vz = (p.z - p.prevZ) / dt;
      }
      continue;
    }

    if (p.kind === 'gate') {
      const target = p.open ? 1 : 0;
      const step = 3.2 * dt;
      p.progress = target > p.progress ? Math.min(1, p.progress + step) : Math.max(0, p.progress - step);
      p.y = p.baseY + p.progress * (p.h + 3.8);
      p.vy = (p.y - p.prevY) / dt;
      continue;
    }

    if (p.kind === 'mag_gate') {
      p.magVel *= Math.pow(0.08, dt);
      const maxR = p.range ?? 4.2;
      p.magOffset = clamp(p.magOffset + p.magVel * dt, 0, maxR);
      if (p.magOffset >= maxR * 0.82) p.magOffset = maxR;
      p.y = p.baseY + p.magOffset;
      p.open = p.magOffset > maxR * 0.65;
      p.progress = clamp(p.magOffset / maxR, 0, 1);
      p.vy = (p.y - p.prevY) / dt;
      continue;
    }

    if (p.kind === 'mag_block') {
      const maxR = p.range ?? 4.5;
      if (p.axis === 'y') {
        p.magVel *= Math.pow(0.04, dt);
        p.magOffset = clamp(p.magOffset + p.magVel * dt, 0, maxR);
        p.y = p.baseY + p.magOffset;
      } else if (p.axis === 'x') {
        p.magVel *= Math.pow(0.14, dt);
        p.magOffset = clamp(p.magOffset + p.magVel * dt, -maxR, maxR);
        p.x = p.baseX + p.magOffset;
      } else {
        p.magVel *= Math.pow(0.14, dt);
        p.magOffset = clamp(p.magOffset + p.magVel * dt, -maxR, maxR);
        p.z = p.baseZ + p.magOffset;
      }
      p.vx = (p.x - p.prevX) / dt;
      p.vy = (p.y - p.prevY) / dt;
      p.vz = (p.z - p.prevZ) / dt;
      continue;
    }

    if (p.kind === 'drawbridge') {
      const target = p.open ? 1 : 0;
      p.progress = target > p.progress ? Math.min(1, p.progress + 3.0 * dt) : Math.max(0, p.progress - 3.0 * dt);
      continue;
    }

    if (p.kind === 'clock_lift' || p.kind === 'clock_bridge') {
      if (p.kind === 'clock_lift') {
        p.y = p.baseY + p.progress * (p.range ?? 4.2);
        p.vy = (p.y - p.prevY) / dt;
      }
      continue;
    }

    if (p.axis && p.range) {
      const offset = Math.sin(world.time * (p.speed ?? 1.0) + (p.phase ?? 0)) * p.range;
      if (p.axis === 'x') p.x = p.baseX + offset;
      else if (p.axis === 'y') p.y = p.baseY + offset;
      else p.z = p.baseZ + offset;
      p.vx = (p.x - p.prevX) / dt;
      p.vy = (p.y - p.prevY) / dt;
      p.vz = (p.z - p.prevZ) / dt;
    }
  }

  // Carry standing players smoothly in 3D!
  for (const player of [world.players.p1, world.players.p2]) {
    if (player.dead || !player.standingPlatformId || player.hookedNailId) continue;
    const plat = world.platforms.find((x) => x.id === player.standingPlatformId);
    if (!plat || !isPlatformSolid(plat)) {
      player.standingPlatformId = null;
      continue;
    }
    player.x += plat.x - plat.prevX;
    player.y += plat.y - plat.prevY;
    player.z += plat.z - plat.prevZ;
  }
}

export function computeWishDir3D(input: InputState): { x: number; z: number; mag: number } {
  const mx = clamp(input.moveX, -1, 1);
  const mz = clamp(input.moveZ, -1, 1);
  const mag = Math.min(1, Math.hypot(mx, mz));
  if (mag < 0.08) return { x: 0, z: 0, mag: 0 };

  // Camera basis: yaw = 0 faces -Z; +X is right
  const sin = Math.sin(input.camYaw);
  const cos = Math.cos(input.camYaw);
  const fwdX = -sin;
  const fwdZ = -cos;
  const rightX = cos;
  const rightZ = -sin;

  // mz < 0 means pushing forward (W / up on stick)!
  const wx = rightX * mx + fwdX * (-mz);
  const wz = rightZ * mx + fwdZ * (-mz);
  const len = Math.hypot(wx, wz) || 1;
  return { x: (wx / len) * mag, z: (wz / len) * mag, mag };
}

export function triggerDash(player: PlayerState, input: InputState, world: WorldState): void {
  if (player.dashCooldown > 0 || player.dead || player.stunTimer > 0) return;
  const wish = computeWishDir3D(input);
  let dx = wish.x;
  let dz = wish.z;
  if (wish.mag < 0.12) {
    dx = -Math.sin(player.yaw);
    dz = -Math.cos(player.yaw);
  } else {
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    player.yaw = Math.atan2(-dx, -dz);
  }
  player.dashDirX = dx;
  player.dashDirZ = dz;
  player.dashTimer = DASH_DURATION;
  player.dashCooldown = DASH_COOLDOWN;
  player.vy = Math.max(player.vy, 0);
  player.squashX = 1.32;
  player.squashY = 0.75;
  world.events.push({ type: 'dash', x: player.x, y: player.y + 0.8, z: player.z, role: player.role });
}

export function killPlayer(world: WorldState, player: PlayerState, ignoreInvuln = false): void {
  if (player.dead || (!ignoreInvuln && player.invulnTimer > 0)) return;
  player.dead = true;
  player.vx = player.vy = player.vz = 0;
  player.hookedNailId = null;
  player.hookTimer = 0;
  player.standingPlatformId = null;
  player.respawnTimer = BUBBLE_RESPAWN_TIME;
  world.deaths += 1;
  world.shakeMag = Math.max(world.shakeMag, 8);
  world.events.push({
    type: 'player_death',
    x: player.x,
    y: player.y + 0.8,
    z: player.z,
    role: player.role,
  });
}

export function stepPlayerPhysics(
  world: WorldState,
  player: PlayerState,
  input: InputState,
  dt: number
): void {
  player.animTime += dt;
  if (player.portalEntered) {
    player.vx = 0;
    player.vy = 0;
    player.vz = 0;
    player.grounded = true;
    player.dead = false;
    return;
  }
  player.camYaw = input.camYaw;
  player.squashX += (1 - player.squashX) * Math.min(1, 14 * dt);
  player.squashY += (1 - player.squashY) * Math.min(1, 14 * dt);

  if (player.invulnTimer > 0) player.invulnTimer = Math.max(0, player.invulnTimer - dt);
  if (player.dashCooldown > 0) player.dashCooldown = Math.max(0, player.dashCooldown - dt);
  if (player.skill1Cooldown > 0) player.skill1Cooldown = Math.max(0, player.skill1Cooldown - dt);
  if (player.skill2Cooldown > 0) player.skill2Cooldown = Math.max(0, player.skill2Cooldown - dt);
  if (player.hammerCooldown > 0) player.hammerCooldown = Math.max(0, player.hammerCooldown - dt);
  if (player.hammerSwingTimer > 0) player.hammerSwingTimer = Math.max(0, player.hammerSwingTimer - dt);
  if (player.magPulseTimer > 0) player.magPulseTimer = Math.max(0, player.magPulseTimer - dt);
  if (player.freezePulseTimer > 0) player.freezePulseTimer = Math.max(0, player.freezePulseTimer - dt);
  if (player.swapCooldown > 0) player.swapCooldown = Math.max(0, player.swapCooldown - dt);
  if (player.emoteTimer > 0) {
    player.emoteTimer = Math.max(0, player.emoteTimer - dt);
    if (player.emoteTimer <= 0) player.emote = null;
  }

  // Respawn directly at this player's own activated Checkpoint Flag (`player.checkpoint`)!
  if (player.dead) {
    const partner = player.role === 'p1' ? world.players.p2 : world.players.p1;
    if (!partner.dead) {
      player.respawnTimer -= dt;
      if (player.respawnTimer <= 0) {
        const cp = player.checkpoint;
        player.dead = false;
        player.x = clamp(cp.x, -world.boundsX + 1, world.boundsX - 1);
        player.y = cp.y + 0.65;
        player.z = clamp(cp.z, world.minZ + 1, world.maxZ - 1);
        player.vx = player.vz = 0;
        player.vy = 1.5;
        player.invulnTimer = INVULN_TIME;
        player.jumpsLeft = 2;
        world.events.push({
          type: 'bubble_respawn',
          x: player.x,
          y: player.y + 0.8,
          z: player.z,
          role: player.role,
        });
      }
    }
    return;
  }

  // Active grapple swing overrides standard motion
  if (player.hookedNailId) return;

  if (player.stunTimer > 0) player.stunTimer = Math.max(0, player.stunTimer - dt);
  const canMove = player.stunTimer <= 0;
  const wish = canMove ? computeWishDir3D(input) : { x: 0, z: 0, mag: 0 };

  if (wish.mag > 0.12 && player.dashTimer <= 0) {
    const targetYaw = Math.atan2(-wish.x, -wish.z);
    player.yaw = lerpAngle(player.yaw, targetYaw, Math.min(1, 16 * dt));
  }

  if (player.dashTimer > 0) {
    player.dashTimer = Math.max(0, player.dashTimer - dt);
    player.vx = player.dashDirX * DASH_SPEED;
    player.vz = player.dashDirZ * DASH_SPEED;
    player.vy = 0;
  } else {
    const speedMul = world.lastSynergyTimer > 1.5 ? 1.09 : 1.0;
    const targetVx = wish.x * MOVE_SPEED * speedMul;
    const targetVz = wish.z * MOVE_SPEED * speedMul;
    const accel = player.grounded
      ? wish.mag > 0.08
        ? GROUND_ACCEL
        : GROUND_DECEL
      : player.magPulseTimer > 0.2
        ? 4.2
        : wish.mag > 0.08
          ? AIR_ACCEL
          : player.magPulseTimer > 0
            ? 2.5
            : AIR_DECEL;
    const dvx = targetVx - player.vx;
    const dvz = targetVz - player.vz;
    const dLen = Math.hypot(dvx, dvz);
    const maxStep = accel * dt;
    if (dLen <= maxStep) {
      player.vx = targetVx;
      player.vz = targetVz;
    } else {
      player.vx += (dvx / dLen) * maxStep;
      player.vz += (dvz / dLen) * maxStep;
    }

    player.vy += GRAVITY * dt;
    if (player.vy < MAX_FALL_SPEED) player.vy = MAX_FALL_SPEED;
  }

  // Coyote & Jump Buffer
  if (player.grounded) {
    player.coyoteTimer = COYOTE_TIME;
    player.jumpsLeft = 2;
  } else {
    player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
  }

  if (canMove && input.jumpPressed) {
    player.jumpBufferTimer = JUMP_BUFFER_TIME;
  } else {
    player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - dt);
  }

  if (player.jumpBufferTimer > 0 && canMove) {
    if (player.coyoteTimer > 0) {
      player.vy = JUMP_VEL;
      player.grounded = false;
      player.coyoteTimer = 0;
      player.jumpBufferTimer = 0;
      player.jumpsLeft = 1;
      player.standingPlatformId = null;
      player.squashX = 0.78;
      player.squashY = 1.28;
      world.events.push({
        type: 'jump',
        x: player.x,
        y: player.y,
        z: player.z,
        role: player.role,
        material: player.groundMaterial,
      });
    } else if (player.jumpsLeft > 0) {
      player.vy = DOUBLE_JUMP_VEL;
      player.jumpsLeft -= 1;
      player.jumpBufferTimer = 0;
      player.squashX = 0.75;
      player.squashY = 1.3;
      world.events.push({
        type: 'double_jump',
        x: player.x,
        y: player.y,
        z: player.z,
        role: player.role,
      });
    }
  }

  // Variable jump cut (skip for external high launches)
  if (!input.jump && player.vy > 3.5 && player.vy <= JUMP_VEL + 0.3 && player.dashTimer <= 0 && player.magPulseTimer <= 0) {
    player.vy *= Math.pow(0.5, dt * 8);
  }

  const wasGrounded = player.grounded;
  const prevVy = player.vy;
  const prevY = player.y;
  const solids = getActiveSolidBoxes(world);

  // Move X + step-up / ledge-mantle / wall collision (zero ledge-mantle on tall barriers!)
  player.x += player.vx * dt;
  let pb = playerToBox(player);
  for (const s of solids) {
    if (!boxOverlaps(pb, s)) continue;
    const stepDiff = s.maxY - player.y;
    const isBarrier = Boolean(
      s.platform &&
        (s.platform.kind === 'cracked_glass' || s.platform.kind === 'gate' || s.platform.kind === 'mag_gate')
    );
    const maxStepH = isBarrier ? 0 : s.id.startsWith('pad:') ? 0.55 : player.grounded ? 0.38 : player.vy > -4.0 ? 0.68 : 0;
    if (stepDiff > 0 && stepDiff <= maxStepH) {
      player.y = s.maxY;
      pb = playerToBox(player);
      continue;
    }
    if (player.vx > 0) player.x = s.minX - player.radius;
    else if (player.vx < 0) player.x = s.maxX + player.radius;
    player.vx = 0;
    pb = playerToBox(player);
  }
  player.x = clamp(player.x, -world.boundsX + player.radius, world.boundsX - player.radius);

  // Move Z + step-up / ledge-mantle / wall collision (zero ledge-mantle on tall barriers!)
  player.z += player.vz * dt;
  pb = playerToBox(player);
  for (const s of solids) {
    if (!boxOverlaps(pb, s)) continue;
    const stepDiff = s.maxY - player.y;
    const isBarrier = Boolean(
      s.platform &&
        (s.platform.kind === 'cracked_glass' || s.platform.kind === 'gate' || s.platform.kind === 'mag_gate')
    );
    const maxStepH = isBarrier ? 0 : s.id.startsWith('pad:') ? 0.55 : player.grounded ? 0.38 : player.vy > -4.0 ? 0.68 : 0;
    if (stepDiff > 0 && stepDiff <= maxStepH) {
      player.y = s.maxY;
      pb = playerToBox(player);
      continue;
    }
    if (player.vz > 0) player.z = s.minZ - player.radius;
    else if (player.vz < 0) player.z = s.maxZ + player.radius;
    if (player.magPulseTimer <= 0 || player.y < s.maxY - 1.2) {
      player.vz = 0;
    }
    pb = playerToBox(player);
  }
  player.z = clamp(player.z, world.minZ + player.radius, world.maxZ - player.radius);

  // Move Y + floor / ceiling collision
  player.y += player.vy * dt;
  player.grounded = false;
  player.standingPlatformId = null;
  pb = playerToBox(player);

  for (const s of solids) {
    if (!boxOverlaps(pb, s)) continue;
    if (player.vy <= 0 && prevY >= s.maxY - 0.38) {
      player.y = s.maxY;
      player.vy = 0;
      player.grounded = true;
      player.groundMaterial = s.material;
      player.standingPlatformId = s.platform ? s.id : null;
      pb = playerToBox(player);
    } else if (player.vy > 0 && prevY + player.height <= s.minY + 0.42) {
      player.y = s.minY - player.height;
      player.vy = 0;
      pb = playerToBox(player);
    }
  }

  // Landing squash & sound
  if (!wasGrounded && player.grounded && prevVy < -3.2) {
    player.squashX = 1.22;
    player.squashY = 0.78;
    world.events.push({
      type: 'land',
      x: player.x,
      y: player.y,
      z: player.z,
      role: player.role,
      material: player.groundMaterial,
      intensity: clamp(-prevVy / 14, 0.2, 1),
    });
  }

  // Footsteps
  const hSpeed = Math.hypot(player.vx, player.vz);
  if (player.grounded && hSpeed > 1.4) {
    player.footstepTimer -= dt;
    if (player.footstepTimer <= 0) {
      player.footstepTimer = 0.25;
      world.events.push({
        type: 'footstep',
        x: player.x,
        y: player.y,
        z: player.z,
        role: player.role,
        material: player.groundMaterial,
      });
    }
  } else {
    player.footstepTimer = 0.08;
  }

  if (player.y < world.deathY) {
    killPlayer(world, player, true);
  }
}

export function rayIntersectBox3D(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxLen: number,
  b: Omit<Box3D, 'id' | 'material'>
): number | null {
  let tmin = 0;
  let tmax = maxLen;
  const axes: Array<[number, number, number, number]> = [
    [ox, dx, b.minX, b.maxX],
    [oy, dy, b.minY, b.maxY],
    [oz, dz, b.minZ, b.maxZ],
  ];
  for (const [o, d, mn, mx] of axes) {
    if (Math.abs(d) < 1e-6) {
      if (o < mn || o > mx) return null;
    } else {
      const t1 = (mn - o) / d;
      const t2 = (mx - o) / d;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    }
  }
  if (tmax >= tmin && tmin >= 0 && tmin <= maxLen) return tmin;
  return null;
}

export function updateHazardsAndPickups(world: WorldState, dt: number): void {
  const players = [world.players.p1, world.players.p2];

  for (const h of world.hazards) {
    if (h.frozenTimer > 0) {
      h.frozenTimer = Math.max(0, h.frozenTimer - dt);
      h.telegraph = 0;
      continue;
    }

    if (h.kind === 'sawblade' || h.kind === 'frost_drone') {
      h.angle += dt * (h.kind === 'sawblade' ? 7.5 : 3.2);
      if (h.axis && h.range) {
        const off = Math.sin(world.time * (h.speed ?? 1.6) + (h.phase ?? 0)) * h.range;
        if (h.axis === 'x') h.x = h.baseX + off;
        else if (h.axis === 'y') h.y = h.baseY + off;
        else h.z = h.baseZ + off;
      }
      const hb = {
        minX: h.x - h.w / 2,
        maxX: h.x + h.w / 2,
        minY: h.y - h.h / 2,
        maxY: h.y + h.h / 2,
        minZ: h.z - h.d / 2,
        maxZ: h.z + h.d / 2,
      };
      for (const p of players) {
        if (!p.dead && boxOverlaps(playerToBox(p), hb)) killPlayer(world, p);
      }
      continue;
    }

    if (h.kind === 'icicle') {
      h.icicleState = h.icicleState ?? 'idle';
      h.icicleTimer = (h.icicleTimer ?? 0) + dt;
      if (h.icicleState === 'idle') {
        h.y = h.baseY;
        h.telegraph = 0;
        const trig = h.dropRange ?? 4.2;
        if (players.some((p) => !p.dead && dist2D(p.x, p.z, h.x, h.z) < trig && p.y < h.baseY)) {
          h.icicleState = 'telegraph';
          h.icicleTimer = 0;
        }
      } else if (h.icicleState === 'telegraph') {
        h.telegraph = clamp(h.icicleTimer / 0.58, 0, 1);
        if (h.icicleTimer >= 0.58) {
          h.icicleState = 'falling';
          h.icicleTimer = 0;
          world.events.push({ type: 'icicle_drop', x: h.x, y: h.y, z: h.z });
        }
      } else if (h.icicleState === 'falling') {
        h.y -= 13.5 * dt;
        for (const p of players) {
          if (!p.dead && dist2D(p.x, p.z, h.x, h.z) < p.radius + 0.55 && Math.abs(p.y + 0.8 - h.y) < 1.1) {
            killPlayer(world, p);
            h.icicleState = 'broken';
            h.icicleTimer = 0;
          }
        }
        if (h.y <= 0.1 || h.y < world.deathY) {
          h.icicleState = 'broken';
          h.icicleTimer = 0;
          world.events.push({ type: 'glass_shatter', x: h.x, y: h.y, z: h.z, intensity: 0.45 });
        }
      } else if (h.icicleState === 'broken') {
        if (h.icicleTimer > 2.6) {
          h.y = h.baseY;
          h.icicleState = 'idle';
          h.icicleTimer = 0;
        }
      }
      continue;
    }

    if (h.kind === 'laser') {
      const period = h.cyclePeriod ?? 4.0;
      const ratio = h.activeRatio ?? 0.65;
      const t = ((world.time + (h.phase ?? 0)) % period) / period;
      h.active = t < ratio;
      h.telegraph = h.active ? 1 : t > 0.85 ? (t - 0.85) / 0.15 : 0;

      const dx = h.dirX ?? 1;
      const dy = h.dirY ?? 0;
      const dz = h.dirZ ?? 0;
      const maxLen = h.maxLen ?? 12;
      let len = maxLen;
      h.beamBlockedBy = null;

      // 3D Clone physically blocks 3D Laser Beams!
      if (world.clone) {
        const cb = {
          minX: world.clone.x - 0.65,
          maxX: world.clone.x + 0.65,
          minY: world.clone.y,
          maxY: world.clone.y + world.clone.height + 0.3,
          minZ: world.clone.z - 0.65,
          maxZ: world.clone.z + 0.65,
        };
        const hit = rayIntersectBox3D(h.x, h.y, h.z, dx, dy, dz, len, cb);
        if (hit !== null && hit < len) {
          len = hit;
          h.beamBlockedBy = 'clone';
        }
      }
      for (const p of world.platforms) {
        if (!isPlatformSolid(p)) continue;
        const hit = rayIntersectBox3D(h.x, h.y, h.z, dx, dy, dz, len, platformToBox(p));
        if (hit !== null && hit < len) {
          len = hit;
          h.beamBlockedBy = p.id;
        }
      }
      h.beamLen = len;

      if (h.active) {
        for (const p of players) {
          if (p.dead) continue;
          const hit = rayIntersectBox3D(h.x, h.y, h.z, dx, dy, dz, len, playerToBox(p));
          if (hit !== null) killPlayer(world, p);
        }
      }
    }
  }

  // Per-player checkpoints (ordered by spiral progression index; each player saves independently!)
  let highestP1Idx = -1;
  let highestP2Idx = -1;
  let highestSharedIdx = -1;
  for (let i = 0; i < world.checkpoints.length; i++) {
    const c = world.checkpoints[i];
    if (c.activatedP1) highestP1Idx = i;
    if (c.activatedP2) highestP2Idx = i;
    if (c.activated) highestSharedIdx = i;
  }
  const p1 = world.players.p1;
  const p2 = world.players.p2;
  for (let i = 0; i < world.checkpoints.length; i++) {
    const cp = world.checkpoints[i];
    if (!cp.activatedP1 && !p1.dead && !p1.portalEntered && dist2D(p1.x, p1.z, cp.x, cp.z) < 3.6 && Math.abs(p1.y - cp.y) < 2.4) {
      cp.activatedP1 = true;
      if (i >= highestP1Idx) {
        highestP1Idx = i;
        p1.checkpoint = {
          x: clamp(cp.x - 0.9, -world.boundsX + 1, world.boundsX - 1),
          y: cp.y,
          z: clamp(cp.z, world.minZ + 1, world.maxZ - 1),
        };
      }
      world.events.push({ type: 'checkpoint', x: cp.x, y: cp.y + 1, z: cp.z, role: 'p1' });
    }
    if (!cp.activatedP2 && !p2.dead && !p2.portalEntered && dist2D(p2.x, p2.z, cp.x, cp.z) < 3.6 && Math.abs(p2.y - cp.y) < 2.4) {
      cp.activatedP2 = true;
      if (i >= highestP2Idx) {
        highestP2Idx = i;
        p2.checkpoint = {
          x: clamp(cp.x + 0.9, -world.boundsX + 1, world.boundsX - 1),
          y: cp.y,
          z: clamp(cp.z, world.minZ + 1, world.maxZ - 1),
        };
      }
      world.events.push({ type: 'checkpoint', x: cp.x, y: cp.y + 1, z: cp.z, role: 'p2' });
    }
    cp.activated = cp.activatedP1 && cp.activatedP2;
    if (cp.activated && i >= highestSharedIdx) {
      highestSharedIdx = i;
      world.activeCheckpoint = { x: cp.x, y: cp.y, z: cp.z };
    }
  }

  // Collectibles
  for (const c of world.collectibles) {
    c.bobPhase += dt * 3.1;
    if (c.collected) continue;
    for (const p of players) {
      if (!p.dead && !p.portalEntered && dist3D(p.x, p.y + 0.8, p.z, c.x, c.y, c.z) < 1.35) {
        c.collected = true;
        if (c.kind === 'star_gear') {
          world.synergyCombos += 1;
          world.events.push({ type: 'collect_star', x: c.x, y: c.y, z: c.z, role: p.role });
        } else {
          world.events.push({ type: 'collect_spark', x: c.x, y: c.y, z: c.z, role: p.role });
        }
        break;
      }
    }
  }

  // 3D Floor Pressure Plates & Spring Launch Pads!
  for (const sw of world.switches) {
    if (sw.cooldown > 0) sw.cooldown = Math.max(0, sw.cooldown - dt);
    if (sw.kind === 'pressure_plate') {
      const pressed =
        players.some((p) => !p.dead && !p.portalEntered && dist2D(p.x, p.z, sw.x, sw.z) <= sw.radius + 0.35 && Math.abs(p.y - sw.y) < 0.85) ||
        (world.clone !== null && dist2D(world.clone.x, world.clone.z, sw.x, sw.z) <= sw.radius + 0.45 && Math.abs(world.clone.y - sw.y) < 0.9);
      if (pressed && !sw.active) {
        sw.active = true;
        world.events.push({ type: 'switch_hit', x: sw.x, y: sw.y, z: sw.z });
      } else if (!pressed && !sw.sticky && sw.active) {
        sw.active = false;
      }
    } else if (sw.kind === 'seesaw' && sw.cooldown <= 0) {
      const padX = sw.launchPadX ?? sw.x + 4.8;
      const padZ = sw.launchPadZ ?? sw.z;
      for (const pl of players) {
        if (!pl.dead && !pl.portalEntered && pl.vy <= 1.5 && dist2D(pl.x, pl.z, padX, padZ) < 1.18 && Math.abs(pl.y - (sw.y + 0.5)) < 0.56) {
          if (sw.active) {
            // Super-Charged Spring Pad: guided ballistic catapult straight onto the 3.4m upper rafter!
            pl.vx = sw.launchVx ?? 1.2;
            pl.vy = sw.launchVy ?? 15.8;
            pl.vz = sw.launchVz ?? -5.2;
            pl.magPulseTimer = 0.85;
            sw.cooldown = 0.45;
          } else {
            // Uncharged Spring Pad: playful tactile spring hop + 2.4s settle window so partner can stand & wait!
            pl.vy = 7.2;
            pl.magPulseTimer = 0.25;
            sw.cooldown = 2.4;
          }
          pl.grounded = false;
          pl.standingPlatformId = null;
          pl.jumpsLeft = 2;
          pl.squashX = 0.76;
          pl.squashY = 1.3;
          world.events.push({ type: 'seesaw_launch', x: pl.x, y: pl.y, z: pl.z, role: pl.role });
          break;
        }
      }
    }
    sw.pressDepth += ((sw.active ? 1 : 0) - sw.pressDepth) * Math.min(1, 12 * dt);
  }

  // Sync linked gates & drawbridges
  for (const p of world.platforms) {
    if (!p.linkedSwitchId) continue;
    const sw = world.switches.find((s) => s.id === p.linkedSwitchId);
    if (!sw) continue;
    if (sw.pairId) {
      const group = world.switches.filter((s) => s.pairId === sw.pairId);
      p.open = group.every((s) => s.active);
    } else if (p.kind === 'gate' || p.kind === 'drawbridge') {
      p.open = sw.active;
    }
  }
}

export function awardSynergy(world: WorldState, role: Role): void {
  if (world.lastSynergyRole && world.lastSynergyRole !== role && world.lastSynergyTimer > 0) {
    world.synergyCombos += 1;
    world.lastSynergyTimer = 0;
    world.lastSynergyRole = null;
  } else {
    world.lastSynergyRole = role;
    world.lastSynergyTimer = 4.0;
  }
}
