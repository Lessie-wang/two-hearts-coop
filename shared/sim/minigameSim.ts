import { clamp, dist2D, seededRandom } from '../constants';
import type { InputState, Role, RopeMinigameState, WhackHoleState, WhackMinigameState, WorldState } from '../types';

export function createRopeState(): RopeMinigameState {
  return {
    ropePos: 0,
    round: 1,
    p1Rounds: 0,
    p2Rounds: 0,
    cursor: 0.15,
    cursorDir: 1,
    sweetStart: 0.38,
    sweetWidth: 0.24,
    speed: 1.05,
    p1Lockout: 0,
    p2Lockout: 0,
    lastHitRole: null,
    lastHitQuality: null,
    lastHitTimer: 0,
    roundOverTimer: 0,
    matchWinner: null,
  };
}

export function stepRopeMinigame(world: WorldState, in1: InputState, in2: InputState, dt: number): void {
  const rg = world.ropeGame;
  if (!rg || rg.matchWinner) return;

  if (rg.lastHitTimer > 0) rg.lastHitTimer = Math.max(0, rg.lastHitTimer - dt);
  if (rg.p1Lockout > 0) rg.p1Lockout = Math.max(0, rg.p1Lockout - dt);
  if (rg.p2Lockout > 0) rg.p2Lockout = Math.max(0, rg.p2Lockout - dt);

  if (rg.roundOverTimer > 0) {
    rg.roundOverTimer -= dt;
    if (rg.roundOverTimer <= 0) {
      if (rg.p1Rounds >= 2) {
        rg.matchWinner = 'p1';
        world.status = 'cleared';
        world.events.push({ type: 'chapter_clear', x: 0, y: 1, z: 0, role: 'p1' });
      } else if (rg.p2Rounds >= 2) {
        rg.matchWinner = 'p2';
        world.status = 'cleared';
        world.events.push({ type: 'chapter_clear', x: 0, y: 1, z: 0, role: 'p2' });
      } else {
        rg.round += 1;
        rg.ropePos = 0;
        rg.sweetWidth = Math.max(0.14, 0.26 - rg.round * 0.04);
        rg.speed = 1.0 + rg.round * 0.28;
        const [r, nextSeed] = seededRandom(world.rngState);
        world.rngState = nextSeed;
        rg.sweetStart = clamp(0.15 + r * (0.7 - rg.sweetWidth), 0.12, 0.85 - rg.sweetWidth);
      }
    }
    return;
  }

  rg.cursor += rg.cursorDir * rg.speed * dt;
  if (rg.cursor >= 1) {
    rg.cursor = 1;
    rg.cursorDir = -1;
  } else if (rg.cursor <= 0) {
    rg.cursor = 0;
    rg.cursorDir = 1;
  }

  const processPull = (role: Role, inp: InputState) => {
    const locked = role === 'p1' ? rg.p1Lockout : rg.p2Lockout;
    if (locked > 0 || (!inp.skill1Pressed && !inp.jumpPressed)) return;

    const sweetCenter = rg.sweetStart + rg.sweetWidth / 2;
    const distFromCenter = Math.abs(rg.cursor - sweetCenter);
    const dir = role === 'p1' ? -1 : 1;

    if (distFromCenter <= rg.sweetWidth * 0.28) {
      rg.ropePos += dir * 25;
      rg.lastHitQuality = 'perfect';
      world.shakeMag = Math.max(world.shakeMag, 8);
      world.events.push({ type: 'mg_hit', x: (rg.ropePos / 100) * 3.0, y: 0.9, z: 0, role, intensity: 1 });
    } else if (distFromCenter <= rg.sweetWidth * 0.62) {
      rg.ropePos += dir * 14;
      rg.lastHitQuality = 'good';
      world.events.push({ type: 'mg_hit', x: (rg.ropePos / 100) * 3.0, y: 0.9, z: 0, role, intensity: 0.6 });
    } else {
      rg.ropePos -= dir * 6;
      rg.lastHitQuality = 'miss';
      if (role === 'p1') rg.p1Lockout = 0.45;
      else rg.p2Lockout = 0.45;
      world.events.push({ type: 'mg_miss', x: 0, y: 0.9, z: 0, role });
    }
    rg.lastHitRole = role;
    rg.lastHitTimer = 0.55;
    world.players.p1.x = -4.5 + (rg.ropePos / 100) * 2.2;
    world.players.p2.x = 4.5 + (rg.ropePos / 100) * 2.2;
    world.players.p1.yaw = -Math.PI / 2; // face +X
    world.players.p2.yaw = Math.PI / 2; // face -X
    world.players.p1.score = rg.p1Rounds;
    world.players.p2.score = rg.p2Rounds;
  };

  processPull('p1', in1);
  processPull('p2', in2);
  rg.ropePos = clamp(rg.ropePos, -100, 100);

  if (rg.ropePos <= -100) {
    rg.p1Rounds += 1;
    rg.roundOverTimer = 1.4;
    world.players.p1.score = rg.p1Rounds;
    world.events.push({ type: 'mg_round', x: 0, y: 1.5, z: 0, role: 'p1' });
  } else if (rg.ropePos >= 100) {
    rg.p2Rounds += 1;
    rg.roundOverTimer = 1.4;
    world.players.p2.score = rg.p2Rounds;
    world.events.push({ type: 'mg_round', x: 0, y: 1.5, z: 0, role: 'p2' });
  }
  world.tensionLevel = 0.6 + Math.abs(rg.ropePos) / 250;
}

export function createWhackState(): WhackMinigameState {
  const holes: WhackHoleState[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      holes.push({
        index: r * 3 + c,
        x: (c - 1) * 3.2,
        z: (r - 1) * 3.2,
        kind: 'empty',
        timer: 0,
        pop: 0,
      });
    }
  }
  return {
    timeLeft: 30,
    duration: 30,
    spawnTimer: 0.4,
    holes,
    matchWinner: null,
  };
}

export function stepWhackMinigame(world: WorldState, in1: InputState, in2: InputState, dt: number): void {
  const wg = world.whackGame;
  if (!wg || wg.matchWinner) return;

  wg.timeLeft = Math.max(0, wg.timeLeft - dt);
  world.tensionLevel = wg.timeLeft < 10 ? 0.92 : 0.52;

  if (wg.timeLeft <= 0) {
    const s1 = world.players.p1.score;
    const s2 = world.players.p2.score;
    wg.matchWinner = s1 > s2 ? 'p1' : s2 > s1 ? 'p2' : 'draw';
    world.status = 'cleared';
    world.events.push({ type: 'chapter_clear', x: 0, y: 1, z: 0 });
    return;
  }

  wg.spawnTimer -= dt;
  if (wg.spawnTimer <= 0) {
    wg.spawnTimer = Math.max(0.35, 0.72 - (30 - wg.timeLeft) * 0.01);
    const empties = wg.holes.filter((h) => h.kind === 'empty');
    if (empties.length > 0) {
      const [r1, s1] = seededRandom(world.rngState);
      const [r2, s2] = seededRandom(s1);
      world.rngState = s2;
      const hole = empties[Math.floor(r1 * empties.length)];
      hole.kind = r2 < 0.22 ? 'rainbow' : r2 < 0.42 ? 'bomb' : 'bolt';
      hole.timer = r2 < 0.22 ? 1.4 : 1.9;
      hole.pop = 0;
    }
  }

  for (const h of wg.holes) {
    if (h.kind === 'empty') {
      h.pop = Math.max(0, h.pop - dt * 6);
      continue;
    }
    h.timer -= dt;
    h.pop = Math.min(1, h.pop + dt * 7);
    if (h.timer <= 0) {
      h.kind = 'empty';
      h.timer = 0;
    }
  }

  const checkHit = (role: Role, inp: InputState) => {
    const p = world.players[role];
    if (p.stunTimer > 0 || !inp.skill1Pressed) return;
    p.hammerSwingTimer = 0.3;
    world.events.push({ type: 'hammer_swing', x: p.x, y: p.y + 0.2, z: p.z, role });
    let nearest: WhackHoleState | null = null;
    let bestD = 2.6;
    for (const h of wg.holes) {
      if (h.kind === 'empty') continue;
      const d = dist2D(p.x, p.z, h.x, h.z);
      if (d < bestD) {
        bestD = d;
        nearest = h;
      }
    }
    if (!nearest) return;

    if (nearest.kind === 'bolt') {
      p.combo += 1;
      p.score += 10;
      world.events.push({ type: 'mg_hit', x: nearest.x, y: 0.6, z: nearest.z, role, intensity: 0.7 });
    } else if (nearest.kind === 'rainbow') {
      p.combo += 1;
      p.score += 25;
      world.shakeMag = Math.max(world.shakeMag, 6);
      world.events.push({ type: 'collect_star', x: nearest.x, y: 0.8, z: nearest.z, role });
    } else if (nearest.kind === 'bomb') {
      p.combo = 0;
      p.score = Math.max(0, p.score - 15);
      p.stunTimer = 0.9;
      world.shakeMag = Math.max(world.shakeMag, 9);
      world.events.push({ type: 'mg_miss', x: nearest.x, y: 0.6, z: nearest.z, role });
    }
    nearest.kind = 'empty';
    nearest.timer = 0;
  };

  checkHit('p1', in1);
  checkHit('p2', in2);
}
