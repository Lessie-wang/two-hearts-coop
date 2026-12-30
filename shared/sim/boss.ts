import { BOSS_MAX_HP, clamp, dist2D, dist3D, lerpAngle } from '../constants';
import type { BossState, WorldState } from '../types';
import { awardSynergy, killPlayer } from './physics';

export function createBoss(): BossState {
  return {
    x: 0,
    y: 0.6,
    z: -4.0,
    yaw: Math.PI, // faces +Z toward players at spawn
    hp: BOSS_MAX_HP,
    maxHp: BOSS_MAX_HP,
    phase: 1,
    state: 'idle',
    stateTimer: 1.6,
    nozzleJammed: false,
    nozzleX: -2.4,
    nozzleY: 1.3,
    nozzleZ: -1.5,
    ventLJammed: false,
    ventRJammed: false,
    valveExposed: false,
    valveX: 0,
    valveY: 1.2,
    valveZ: -2.0,
    hitFlash: 0,
    eyeMood: 'angry',
    attackCounter: 0,
    shockwaves: [],
    projectiles: [],
  };
}

export function hitBossValve(world: WorldState, damage: number): void {
  const b = world.boss;
  if (!b || b.state === 'defeated') return;

  b.hp = Math.max(0, b.hp - damage);
  b.hitFlash = 0.28;
  b.eyeMood = 'hurt';
  world.hitstopTimer = 0.06;
  world.shakeMag = Math.max(world.shakeMag, 12);
  awardSynergy(world, 'p2');
  world.events.push({ type: 'boss_hit', x: b.x, y: b.y + 1.5, z: b.z, intensity: 1 });

  b.nozzleJammed = false;
  b.valveExposed = false;
  world.nails = world.nails.filter((n) => !n.stuckBossPart);

  if (b.hp <= 0) {
    b.state = 'defeated';
    b.stateTimer = 0;
    b.eyeMood = 'defeated';
    b.shockwaves = [];
    b.projectiles = [];
    world.shakeMag = 16;
    world.events.push({ type: 'boss_defeat', x: b.x, y: b.y + 1.5, z: b.z });
    return;
  }

  if (b.phase === 1 && b.hp <= 200) {
    b.phase = 2;
    b.state = 'phase_transition';
    b.stateTimer = 1.5;
    world.events.push({ type: 'boss_phase', x: b.x, y: b.y + 1.8, z: b.z });
  } else if (b.phase === 2 && b.hp <= 100) {
    b.phase = 3;
    b.state = 'phase_transition';
    b.stateTimer = 1.6;
    b.ventLJammed = false;
    b.ventRJammed = false;
    world.events.push({ type: 'boss_phase', x: b.x, y: b.y + 1.8, z: b.z });
  } else {
    b.state = 'idle';
    b.stateTimer = 1.4;
  }
}

export function stepBoss(world: WorldState, dt: number): void {
  const b = world.boss;
  if (!b || b.state === 'defeated') return;

  const p1 = world.players.p1;
  const p2 = world.players.p2;
  const players = [p1, p2];

  if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);

  // Rotate smoothly in 360° toward average player position!
  const midX = (p1.x + p2.x) / 2;
  const midZ = (p1.z + p2.z) / 2;
  if (b.state !== 'stunned' && b.state !== 'overheated') {
    const targetYaw = Math.atan2(midX - b.x, midZ - b.z);
    b.yaw = lerpAngle(b.yaw, targetYaw, Math.min(1, 2.8 * dt));
  }

  b.y = 0.45 + Math.sin(world.time * (b.phase === 3 ? 2.8 : 1.7)) * 0.22;
  const fwdX = Math.sin(b.yaw);
  const fwdZ = Math.cos(b.yaw);
  const rightX = Math.cos(b.yaw);
  const rightZ = -Math.sin(b.yaw);

  // Sweeping 3D suction nozzle extends out in front of Boss
  const sweep = Math.sin(world.time * 1.9) * 1.8;
  b.nozzleX = b.x + fwdX * 3.1 + rightX * sweep;
  b.nozzleY = 1.25 + Math.sin(world.time * 2.8) * 0.25;
  b.nozzleZ = b.z + fwdZ * 3.1 + rightZ * sweep;

  // Exposed core valve right on front chest when overheated/stunned
  b.valveX = b.x + fwdX * 2.05;
  b.valveY = 1.15;
  b.valveZ = b.z + fwdZ * 2.05;

  // Phase 3: stun when both side vents nailed OR twin overload switches hammered!
  if (b.phase === 3 && b.state !== 'stunned' && b.state !== 'overheated') {
    const overloads = world.switches.filter((s) => s.kind === 'overload_switch');
    const switchesActive = overloads.length >= 2 && overloads.every((s) => s.active);
    if ((b.ventLJammed && b.ventRJammed) || switchesActive) {
      b.state = 'stunned';
      b.stateTimer = 5.5;
      b.valveExposed = true;
      b.eyeMood = 'dizzy';
      world.events.push({ type: 'boss_stun', x: b.x, y: b.y + 1.5, z: b.z });
    }
  }

  world.tensionLevel = clamp(0.45 + (b.phase - 1) * 0.28 + (b.state === 'sucking' ? 0.2 : 0), 0, 1);
  b.stateTimer -= dt;

  switch (b.state) {
    case 'idle': {
      b.eyeMood = 'angry';
      if (b.stateTimer <= 0) {
        b.attackCounter += 1;
        if (b.phase >= 2 && b.attackCounter % 2 === 0) {
          b.state = 'telegraph_wave';
          b.stateTimer = 0.65;
          world.events.push({ type: 'boss_roar', x: b.x, y: b.y + 2, z: b.z });
        } else {
          b.state = 'telegraph_suck';
          b.stateTimer = 0.6;
          world.events.push({ type: 'boss_roar', x: b.x, y: b.y + 2, z: b.z });
        }
      }
      break;
    }
    case 'telegraph_suck': {
      b.eyeMood = 'suck';
      if (b.stateTimer <= 0) {
        b.state = 'sucking';
        b.stateTimer = 2.8;
      }
      break;
    }
    case 'sucking': {
      b.eyeMood = 'suck';
      const pull = b.phase === 3 ? 5.2 : b.phase === 2 ? 4.2 : 3.2;
      for (const p of players) {
        if (p.dead || p.hookedNailId) continue;
        const d = dist2D(p.x, p.z, b.nozzleX, b.nozzleZ);
        if (d > 1.0 && d < 12.0) {
          p.vx += ((b.nozzleX - p.x) / d) * pull * dt;
          p.vz += ((b.nozzleZ - p.z) / d) * pull * dt;
        }
      }
      if (Math.floor((b.stateTimer + dt) * 1.0) !== Math.floor(b.stateTimer * 1.0) && b.projectiles.length < 3) {
        const target = b.attackCounter % 2 === 0 ? p1 : p2;
        const dx = target.x - b.x;
        const dz = target.z - b.z;
        const d = Math.hypot(dx, dz) || 1;
        b.projectiles.push({
          id: `proj_${world.tick}`,
          x: b.x,
          y: b.y + 3.2,
          z: b.z,
          vx: (dx / d) * 6.2,
          vy: 7.5,
          vz: (dz / d) * 6.2,
          r: 0.42,
          life: 4.0,
        });
      }
      if (b.stateTimer <= 0) {
        b.state = 'idle';
        b.stateTimer = b.phase === 3 ? 1.0 : 1.4;
      }
      break;
    }
    case 'telegraph_wave': {
      b.eyeMood = 'angry';
      if (b.stateTimer <= 0) {
        b.state = 'shockwave';
        b.stateTimer = 0.7;
        // Expanding 360° 3D shockwave torus across the circular floor! Jump over it!
        b.shockwaves.push({
          id: `sw_${world.tick}`,
          x: b.x,
          y: 0.32,
          z: b.z,
          radius: 2.0,
          maxRadius: 15.5,
          speed: b.phase === 3 ? 7.8 : 6.4,
        });
        world.shakeMag = Math.max(world.shakeMag, 9);
        world.events.push({ type: 'shockwave', x: b.x, y: 0.2, z: b.z });
      }
      break;
    }
    case 'shockwave': {
      if (b.stateTimer <= 0) {
        b.state = 'idle';
        b.stateTimer = 1.3;
      }
      break;
    }
    case 'overheated':
    case 'stunned': {
      b.eyeMood = 'dizzy';
      b.valveExposed = true;
      b.y = 0.12; // Slumps down to ground so May can slam it effortlessly!
      if (b.stateTimer <= 0) {
        b.nozzleJammed = false;
        b.ventLJammed = false;
        b.ventRJammed = false;
        b.valveExposed = false;
        world.nails = world.nails.filter((n) => !n.stuckBossPart);
        for (const sw of world.switches) {
          if (sw.kind === 'overload_switch') sw.active = false;
        }
        b.state = 'idle';
        b.stateTimer = 1.1;
      }
      break;
    }
    case 'phase_transition': {
      b.eyeMood = 'angry';
      if (b.stateTimer <= 0) {
        b.state = 'telegraph_wave';
        b.stateTimer = 0.55;
      }
      break;
    }
  }

  // 360° Expanding Ring Shockwaves (players jump over the ring!)
  b.shockwaves = b.shockwaves.filter((sw) => {
    sw.radius += sw.speed * dt;
    if (sw.radius > sw.maxRadius) return false;
    for (const p of players) {
      if (p.dead) continue;
      const d = dist2D(p.x, p.z, sw.x, sw.z);
      if (Math.abs(d - sw.radius) < 0.55 && p.y < 0.75) {
        killPlayer(world, p);
      }
    }
    return true;
  });

  // 3D Arcing Debris Bombs
  b.projectiles = b.projectiles.filter((pr) => {
    pr.life -= dt;
    pr.vy -= 18 * dt;
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    pr.z += pr.vz * dt;
    if (pr.life <= 0 || pr.y <= 0) return false;
    for (const p of players) {
      if (!p.dead && dist3D(p.x, p.y + 0.8, p.z, pr.x, pr.y, pr.z) < pr.r + 0.55) {
        killPlayer(world, p);
        return false;
      }
    }
    return true;
  });
}
