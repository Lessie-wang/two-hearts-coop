import type {
  BossState,
  ClearStats,
  CloneState,
  EmoteType,
  NailState,
  PlayerState,
  Role,
  RopeMinigameState,
  WhackMinigameState,
  WorldState,
} from '../types';

const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export type CompactPlayerTuple = [
  number, // 0: x
  number, // 1: y
  number, // 2: z
  number, // 3: vx
  number, // 4: vy
  number, // 5: vz
  number, // 6: yaw
  number, // 7: camYaw
  number, // 8: flags bitmask: 1=grounded, 2=dead, 4=polarity=='S', 8=magActive, 16=rewinding
  number, // 9: respawnTimer
  number, // 10: hammerSwingTimer
  number, // 11: dashTimer
  number, // 12: skill1Cooldown
  number, // 13: skill2Cooldown
  number, // 14: jumpsLeft
  number, // 15: score
  string, // 16: hookedNailId || ''
  string, // 17: standingPlatformId || ''
  string, // 18: emote || ''
  number, // 19: magPulseTimer
];

export type CompactPlatformTuple = [
  number, // 0: platform index
  number, // 1: x
  number, // 2: y
  number, // 3: z
  number, // 4: flags: 1=intact, 2=open
  number, // 5: progress
  string, // 6: pinnedByNailId || ''
  number, // 7: frozenTimer
];

export type CompactSwitchTuple = [
  number, // 0: active ? 1 : 0
  number, // 1: pressDepth
  number, // 2: cooldown
];

export type CompactHazardTuple = [
  number, // 0: x
  number, // 1: y
  number, // 2: z
  number, // 3: angle
  number, // 4: active ? 1 : 0
  number, // 5: telegraph
  number, // 6: frozenTimer
  string, // 7: icicleState || ''
  number, // 8: beamLen
  string, // 9: beamBlockedBy || ''
];

export interface CompactWorldDelta {
  // [tick, time, elapsedSec, deaths, synergyCombos, tensionLevel, statusCode(0=playing,1=cleared,2=victory)]
  t: [number, number, number, number, number, number, number];
  p1: CompactPlayerTuple;
  p2: CompactPlayerTuple;
  pl: CompactPlatformTuple[];
  sw: CompactSwitchTuple[];
  hz: CompactHazardTuple[];
  // [cpMaskP1, cpMaskP2, p1CpX, p1CpY, p1CpZ, p2CpX, p2CpY, p2CpZ]
  cp: [number, number, number, number, number, number, number, number];
  col: number; // collected bitmask
  nails: Array<[string, number, number, number, number, number, number, number, string, string]>;
  clone: [number, number, number, number] | null;
  boss?: BossState | null;
  rope?: RopeMinigameState | null;
  whack?: WhackMinigameState | null;
  clear?: ClearStats | null;
}

export function packPlayer(p: PlayerState): CompactPlayerTuple {
  const flags =
    (p.grounded ? 1 : 0) |
    (p.dead ? 2 : 0) |
    (p.polarity === 'S' ? 4 : 0) |
    (p.magActive ? 8 : 0) |
    (p.rewinding ? 16 : 0) |
    (p.portalEntered ? 32 : 0);
  return [
    r2(p.x),
    r2(p.y),
    r2(p.z),
    r2(p.vx),
    r2(p.vy),
    r2(p.vz),
    r3(p.yaw),
    r3(p.camYaw),
    flags,
    r2(p.respawnTimer),
    r2(p.hammerSwingTimer),
    r2(p.dashTimer),
    r2(p.skill1Cooldown),
    r2(p.skill2Cooldown),
    p.jumpsLeft,
    p.score,
    p.hookedNailId ?? '',
    p.standingPlatformId ?? '',
    p.emote ?? '',
    r2(p.magPulseTimer),
  ];
}

export function unpackPlayerTuple(
  tup: CompactPlayerTuple,
  target: PlayerState,
  blendPosFactor = 1.0,
  preserveLocalYaw = false
): void {
  const flags = tup[8];
  const wasDead = target.dead;
  const nowDead = Boolean(flags & 2);

  if (blendPosFactor >= 0.999 || wasDead !== nowDead || Math.hypot(tup[0] - target.x, tup[1] - target.y, tup[2] - target.z) > 4.2) {
    target.x = tup[0];
    target.y = tup[1];
    target.z = tup[2];
  } else if (blendPosFactor > 0) {
    target.x += (tup[0] - target.x) * blendPosFactor;
    target.y += (tup[1] - target.y) * blendPosFactor;
    target.z += (tup[2] - target.z) * blendPosFactor;
  }

  target.vx = tup[3];
  target.vy = tup[4];
  target.vz = tup[5];
  if (!preserveLocalYaw) {
    target.yaw = tup[6];
    target.camYaw = tup[7];
  }
  target.grounded = Boolean(flags & 1);
  target.dead = nowDead;
  target.polarity = flags & 4 ? 'S' : 'N';
  target.magActive = Boolean(flags & 8);
  target.rewinding = Boolean(flags & 16);
  target.portalEntered = Boolean(flags & 32);
  target.respawnTimer = tup[9];
  target.hammerSwingTimer = tup[10];
  target.dashTimer = tup[11];
  target.skill1Cooldown = tup[12];
  target.skill2Cooldown = tup[13];
  target.jumpsLeft = tup[14];
  target.score = tup[15];
  target.hookedNailId = tup[16] || null;
  target.standingPlatformId = tup[17] || null;
  target.emote = (tup[18] as EmoteType) || null;
  target.magPulseTimer = tup[19];
}

export function encodeWorldDelta(w: WorldState): CompactWorldDelta {
  const pl: CompactPlatformTuple[] = [];
  for (let i = 0; i < w.platforms.length; i++) {
    const p = w.platforms[i];
    // Skip completely static solid/wood_wall/wood_beam platforms!
    if (
      (p.kind === 'solid' || p.kind === 'wood_wall' || p.kind === 'wood_beam' || p.kind === 'boss_board') &&
      !p.axis &&
      p.intact
    ) {
      continue;
    }
    pl.push([
      i,
      r2(p.x),
      r2(p.y),
      r2(p.z),
      (p.intact ? 1 : 0) | (p.open ? 2 : 0),
      r2(p.progress),
      p.pinnedByNailId ?? '',
      r2(p.frozenTimer),
    ]);
  }

  let cpMaskP1 = 0;
  let cpMaskP2 = 0;
  for (let i = 0; i < w.checkpoints.length; i++) {
    if (w.checkpoints[i].activatedP1) cpMaskP1 |= 1 << i;
    if (w.checkpoints[i].activatedP2) cpMaskP2 |= 1 << i;
  }

  let colMask = 0;
  for (let i = 0; i < w.collectibles.length; i++) {
    if (w.collectibles[i].collected) colMask |= 1 << i;
  }

  const statusCode = w.status === 'playing' ? 0 : w.status === 'cleared' ? 1 : 2;

  const out: CompactWorldDelta = {
    t: [w.tick, r2(w.time), r2(w.elapsedSec), w.deaths, w.synergyCombos, r2(w.tensionLevel), statusCode],
    p1: packPlayer(w.players.p1),
    p2: packPlayer(w.players.p2),
    pl,
    sw: w.switches.map((s) => [s.active ? 1 : 0, r2(s.pressDepth), r2(s.cooldown)]),
    hz: w.hazards.map((h) => [
      r2(h.x),
      r2(h.y),
      r2(h.z),
      r2(h.angle),
      h.active ? 1 : 0,
      r2(h.telegraph),
      r2(h.frozenTimer),
      h.icicleState ?? '',
      r2(h.beamLen ?? 0),
      h.beamBlockedBy ?? '',
    ]),
    cp: [
      cpMaskP1,
      cpMaskP2,
      r2(w.players.p1.checkpoint.x),
      r2(w.players.p1.checkpoint.y),
      r2(w.players.p1.checkpoint.z),
      r2(w.players.p2.checkpoint.x),
      r2(w.players.p2.checkpoint.y),
      r2(w.players.p2.checkpoint.z),
    ],
    col: colMask,
    nails: w.nails.map((n) => [
      n.id,
      r2(n.x),
      r2(n.y),
      r2(n.z),
      r2(n.vx),
      r2(n.vy),
      r2(n.vz),
      (n.embedded ? 1 : 0) | (n.recalling ? 2 : 0),
      n.stuckPlatformId ?? '',
      n.stuckBossPart ?? '',
    ]),
    clone: w.clone ? [r2(w.clone.x), r2(w.clone.y), r2(w.clone.z), r3(w.clone.yaw)] : null,
  };

  if (w.boss) out.boss = w.boss;
  if (w.ropeGame) out.rope = w.ropeGame;
  if (w.whackGame) out.whack = w.whackGame;
  if (w.clearStats) out.clear = w.clearStats;
  return out;
}

export function applyWorldDeltaToNonPlayers(w: WorldState, d: CompactWorldDelta): void {
  w.tick = Math.max(w.tick, d.t[0]);
  w.elapsedSec = d.t[2];
  w.deaths = d.t[3];
  w.synergyCombos = d.t[4];
  w.tensionLevel = d.t[5];
  w.status = d.t[6] === 0 ? 'playing' : d.t[6] === 1 ? 'cleared' : 'victory';

  for (const pt of d.pl) {
    const plat = w.platforms[pt[0]];
    if (!plat) continue;
    plat.prevX = plat.x;
    plat.prevY = plat.y;
    plat.prevZ = plat.z;
    // Smoothly blend continuous moving platforms unless large snap
    if (Math.hypot(pt[1] - plat.x, pt[2] - plat.y, pt[3] - plat.z) > 1.8) {
      plat.x = pt[1];
      plat.y = pt[2];
      plat.z = pt[3];
    } else {
      plat.x += (pt[1] - plat.x) * 0.55;
      plat.y += (pt[2] - plat.y) * 0.55;
      plat.z += (pt[3] - plat.z) * 0.55;
    }
    plat.intact = Boolean(pt[4] & 1);
    plat.open = Boolean(pt[4] & 2);
    plat.progress += (pt[5] - plat.progress) * 0.6;
    plat.pinnedByNailId = pt[6] || null;
    plat.frozenTimer = pt[7];
  }

  for (let i = 0; i < d.sw.length && i < w.switches.length; i++) {
    const st = d.sw[i];
    w.switches[i].active = Boolean(st[0]);
    w.switches[i].pressDepth = st[1];
    w.switches[i].cooldown = st[2];
  }

  for (let i = 0; i < d.hz.length && i < w.hazards.length; i++) {
    const ht = d.hz[i];
    const h = w.hazards[i];
    h.x = ht[0];
    h.y = ht[1];
    h.z = ht[2];
    h.angle = ht[3];
    h.active = Boolean(ht[4]);
    h.telegraph = ht[5];
    h.frozenTimer = ht[6];
    if (ht[7]) h.icicleState = ht[7] as 'idle' | 'telegraph' | 'falling' | 'broken';
    if (ht[8] > 0) h.beamLen = ht[8];
    h.beamBlockedBy = ht[9] || null;
  }

  let highestShared: { x: number; y: number; z: number } | null = null;
  for (let i = 0; i < w.checkpoints.length; i++) {
    const c = w.checkpoints[i];
    c.activatedP1 = Boolean(d.cp[0] & (1 << i));
    c.activatedP2 = Boolean(d.cp[1] & (1 << i));
    c.activated = c.activatedP1 && c.activatedP2;
    if (c.activated) highestShared = { x: c.x, y: c.y, z: c.z };
  }
  w.players.p1.checkpoint.x = d.cp[2];
  w.players.p1.checkpoint.y = d.cp[3];
  w.players.p1.checkpoint.z = d.cp[4];
  w.players.p2.checkpoint.x = d.cp[5];
  w.players.p2.checkpoint.y = d.cp[6];
  w.players.p2.checkpoint.z = d.cp[7];
  if (highestShared) {
    w.activeCheckpoint.x = highestShared.x;
    w.activeCheckpoint.y = highestShared.y;
    w.activeCheckpoint.z = highestShared.z;
  }

  for (let i = 0; i < w.collectibles.length; i++) {
    w.collectibles[i].collected = Boolean(d.col & (1 << i));
  }

  w.nails = d.nails.map((nt): NailState => {
    const existing = w.nails.find((x) => x.id === nt[0]);
    return {
      id: nt[0],
      x: nt[1],
      y: nt[2],
      z: nt[3],
      vx: nt[4],
      vy: nt[5],
      vz: nt[6],
      dirX: existing?.dirX ?? 0,
      dirY: existing?.dirY ?? 0,
      dirZ: existing?.dirZ ?? -1,
      embedded: Boolean(nt[7] & 1),
      recalling: Boolean(nt[7] & 2),
      stuckPlatformId: nt[8] || null,
      stuckBossPart: (nt[9] as 'nozzle' | 'vent_l' | 'vent_r') || null,
      offsetX: existing?.offsetX ?? 0,
      offsetY: existing?.offsetY ?? 0,
      offsetZ: existing?.offsetZ ?? 0,
      life: existing?.life ?? 20,
    };
  });

  if (d.clone) {
    const prevPulse = w.clone?.pulse ?? 0;
    const c: CloneState = {
      owner: 'p2',
      x: d.clone[0],
      y: d.clone[1],
      z: d.clone[2],
      yaw: d.clone[3],
      radius: 0.42,
      height: 1.65,
      pulse: prevPulse,
    };
    w.clone = c;
  } else {
    w.clone = null;
  }

  if (d.boss !== undefined) w.boss = d.boss;
  if (d.rope !== undefined) w.ropeGame = d.rope;
  if (d.whack !== undefined) w.whackGame = d.whack;
  if (d.clear !== undefined) w.clearStats = d.clear;
}

export function reconcileOnlinePlayers(
  w: WorldState,
  d: CompactWorldDelta,
  localRole: Role,
  ackHistPos: { x: number; y: number; z: number } | null,
  skipPartner = false
): { shiftX: number; shiftY: number; shiftZ: number } {
  const meTuple = localRole === 'p1' ? d.p1 : d.p2;
  const partnerTuple = localRole === 'p1' ? d.p2 : d.p1;
  const me = w.players[localRole];
  const partner = w.players[localRole === 'p1' ? 'p2' : 'p1'];

  if (!skipPartner) {
    unpackPlayerTuple(partnerTuple, partner, 0.42, false);
  }

  // Local player: respect instant local prediction unless server detected death/respawn, catapult launch, or real drift!
  const srvFlags = meTuple[8];
  const srvDead = Boolean(srvFlags & 2);
  const srvVy = meTuple[4];

  if (srvDead !== me.dead) {
    unpackPlayerTuple(meTuple, me, 1.0, true);
    return { shiftX: 0, shiftY: 0, shiftZ: 0 };
  }

  // External partner-triggered launch (e.g. partner slammed Seesaw or pulsed Magnet on us!)
  if (srvVy > 12.5 && me.vy < 6.5) {
    unpackPlayerTuple(meTuple, me, 0.85, true);
    return { shiftX: 0, shiftY: 0, shiftZ: 0 };
  }

  // Sync authoritative score & polarity/emote if changed externally
  me.score = meTuple[15];

  let shiftX = 0;
  let shiftY = 0;
  let shiftZ = 0;

  if (ackHistPos) {
    const errX = meTuple[0] - ackHistPos.x;
    const errY = meTuple[1] - ackHistPos.y;
    const errZ = meTuple[2] - ackHistPos.z;
    const errDist = Math.hypot(errX, errY, errZ);

    if (errDist >= 3.8) {
      unpackPlayerTuple(meTuple, me, 1.0, true);
    } else if (errDist > 0.14) {
      // Gentle 18% soft reconciliation with ZERO backward rubber-banding!
      shiftX = errX * 0.18;
      shiftY = errY * 0.18;
      shiftZ = errZ * 0.18;
      me.x += shiftX;
      me.y += shiftY;
      me.z += shiftZ;
    }
  } else {
    const rawDist = Math.hypot(meTuple[0] - me.x, meTuple[1] - me.y, meTuple[2] - me.z);
    if (rawDist > 5.0) {
      unpackPlayerTuple(meTuple, me, 1.0, true);
    }
  }

  return { shiftX, shiftY, shiftZ };
}
