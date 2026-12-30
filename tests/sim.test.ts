import { describe, expect, it } from 'vitest';
import { EMPTY_INPUT, FIXED_DT } from '../shared/constants';
import { applyWorldDeltaToNonPlayers, encodeWorldDelta, reconcileOnlinePlayers } from '../shared/net/deltaSnapshot';
import { hitBossValve } from '../shared/sim/boss';
import { createWorld, stepSimulation } from '../shared/sim/simulation';
import type { InputState, WorldState } from '../shared/types';

function inp(overrides: Partial<InputState> = {}): InputState {
  return { ...EMPTY_INPUT, ...overrides };
}

function stepN(world: WorldState, n: number, i1: Partial<InputState> = {}, i2: Partial<InputState> = {}) {
  for (let i = 0; i < n; i++) {
    stepSimulation(world, inp(i1), inp(i2), FIXED_DT);
  }
}

describe('True 3D Core Physics, Camera-Relative Movement & Forgiveness', () => {
  it('supports 3D X/Z movement, jump, double jump, and finite bounds', () => {
    const w = createWorld('ch1_shed');
    stepN(w, 20);
    expect(w.players.p1.grounded).toBe(true);
    const startY = w.players.p1.y;
    const startZ = w.players.p1.z;

    // Run forward (-Z) and slightly right (+X)
    stepN(w, 15, { moveX: 0.4, moveZ: -1.0, camYaw: 0 });
    expect(w.players.p1.z).toBeLessThan(startZ - 0.8);
    expect(w.players.p1.x).toBeGreaterThan(-1.5);

    // Jump (+Y is UP in 3D!)
    stepSimulation(w, inp({ jump: true, jumpPressed: true }), inp(), FIXED_DT);
    stepN(w, 14, { jump: true });
    expect(w.players.p1.y).toBeGreaterThan(startY + 1.2);

    // Double jump in mid-air
    const midY = w.players.p1.y;
    stepSimulation(w, inp({ jump: true, jumpPressed: true }), inp(), FIXED_DT);
    stepN(w, 12, { jump: true });
    expect(w.players.p1.y).toBeGreaterThan(midY + 0.8);
    expect(Number.isFinite(w.players.p1.x)).toBe(true);
    expect(Number.isFinite(w.players.p1.y)).toBe(true);
    expect(Number.isFinite(w.players.p1.z)).toBe(true);
  });

  it('saves checkpoints per player (anti-cheese: partner dying without touching flag respawns at spawn)', () => {
    const w = createWorld('ch1_shed');
    stepN(w, 10);
    // Partner P2 stays back at chapter spawn (z = +15.8), while P1 activates Checkpoint Flag cp_1 (16.8, 3.6, 1.5)
    w.players.p2.x = 1.6;
    w.players.p2.y = 0;
    w.players.p2.z = 15.8;
    w.players.p1.x = 16.8;
    w.players.p1.y = 3.6;
    w.players.p1.z = 1.5;
    stepN(w, 4);
    const cp1 = w.checkpoints.find((c) => c.id === 'cp_1')!;
    expect(cp1.activatedP1).toBe(true);
    expect(cp1.activatedP2).toBe(false);
    expect(cp1.activated).toBe(false);

    // P1 later falls off at z = -18 -> MUST respawn at P1's activated flag (15.9, 3.6, 1.5)
    w.players.p1.z = -18.0;
    w.players.p1.y = -12;
    stepN(w, 3);
    expect(w.players.p1.dead).toBe(true);
    stepN(w, 75);
    expect(w.players.p1.dead).toBe(false);
    expect(Math.abs(w.players.p1.x - 15.9)).toBeLessThan(1.2);
    expect(w.players.p1.y).toBeGreaterThanOrEqual(3.6);
    expect(Math.abs(w.players.p1.z - 1.5)).toBeLessThan(0.8);

    // Anti-cheese: P2 (who has NOT touched cp_1) jumps into the abyss -> MUST respawn at chapter spawn, NOT cp_1!
    w.players.p2.y = -12;
    stepN(w, 3);
    expect(w.players.p2.dead).toBe(true);
    stepN(w, 75);
    expect(w.players.p2.dead).toBe(false);
    expect(Math.abs(w.players.p2.z - 15.8)).toBeLessThan(0.8);
    expect(w.players.p2.y).toBeLessThan(1.5);

    // Once P2 also reaches cp_1 -> both activated, and now P2 respawns at cp_1 on death
    w.players.p2.x = 16.8;
    w.players.p2.y = 3.6;
    w.players.p2.z = 1.5;
    stepN(w, 4);
    expect(cp1.activatedP2).toBe(true);
    expect(cp1.activated).toBe(true);
    expect(w.activeCheckpoint.y).toBeCloseTo(3.6, 1);

    w.players.p2.z = -18.0;
    w.players.p2.y = -12;
    stepN(w, 3);
    stepN(w, 75);
    expect(w.players.p2.dead).toBe(false);
    expect(Math.abs(w.players.p2.x - 17.7)).toBeLessThan(1.2);
    expect(w.players.p2.y).toBeGreaterThanOrEqual(3.6);
    expect(Math.abs(w.players.p2.z - 1.5)).toBeLessThan(0.8);
  });

  it('resets each player to their own checkpoint on dual death', () => {
    const w = createWorld('ch1_shed');
    w.players.p1.checkpoint = { x: 15.9, y: 3.6, z: 1.5 };
    // P2 still has spawn checkpoint (1.6, 0, 15.8)
    w.players.p1.y = -12;
    w.players.p2.y = -12;
    stepN(w, 4);
    expect(w.players.p1.dead).toBe(true);
    expect(w.players.p2.dead).toBe(true);
    stepN(w, 45);
    expect(w.players.p1.dead).toBe(false);
    expect(w.players.p2.dead).toBe(false);
    expect(Math.abs(w.players.p1.x - 15.9)).toBeLessThan(0.5);
    expect(Math.abs(w.players.p1.z - 1.5)).toBeLessThan(0.5);
    expect(Math.abs(w.players.p2.x - 1.6)).toBeLessThan(0.5);
    expect(Math.abs(w.players.p2.z - 15.8)).toBeLessThan(0.5);
  });
});

describe('Chapter 1: 3D Shed (Cody Nailgun & May Giant Warhammer)', () => {
  it('Cody 3D nail pins moving wood_slider cart and recalls cleanly', () => {
    const w = createWorld('ch1_shed');
    const slider = w.platforms.find((p) => p.id === 'z2_slider')!;
    w.players.p1.x = 16.8;
    w.players.p1.y = 3.6;
    w.players.p1.z = -1.2;
    w.players.p1.camYaw = 0;
    w.players.p1.grounded = true;

    stepSimulation(w, inp({ skill1: true, skill1Pressed: true, camYaw: 0 }), inp(), FIXED_DT);
    stepN(w, 24);
    expect(w.nails.some((n) => n.embedded && n.stuckPlatformId === 'z2_slider')).toBe(true);
    expect(slider.pinnedByNailId).not.toBeNull();

    const pinnedZ = slider.z;
    stepN(w, 30);
    expect(slider.z).toBe(pinnedZ);

    // Recall unlocks 3D cart
    stepSimulation(w, inp({ skill2: true, skill2Pressed: true }), inp(), FIXED_DT);
    stepN(w, 30);
    expect(slider.pinnedByNailId).toBeNull();
  });

  it('May Giant Warhammer shatters 3D cracked glass, slams switch, catapults Cody on seesaw, and 3D grapple-swings', () => {
    const w = createWorld('ch1_shed');
    stepN(w, 10);

    // 1. May swings Giant Warhammer to shatter warmup 3D cracked glass (z = 10.8)
    const glass = w.platforms.find((p) => p.id === 'z1_glass')!;
    w.players.p2.x = 0;
    w.players.p2.y = 0;
    w.players.p2.z = 12.3;
    w.players.p2.yaw = 0;
    stepSimulation(w, inp(), inp({ skill1: true, skill1Pressed: true }), FIXED_DT);
    expect(glass.intact).toBe(false);
    expect(w.players.p2.hammerSwingTimer).toBeGreaterThan(0.2);

    stepN(w, 30);

    // 2. Cody nails overhead East-West z1_beam (-7.2, 12.8, -16.8) & May 3D grapple-swings West across atrium
    w.players.p1.x = -1.2;
    w.players.p1.y = 7.8;
    w.players.p1.z = -16.8;
    w.players.p1.camYaw = Math.PI / 2; // facing West (-X)
    stepSimulation(w, inp({ skill1: true, skill1Pressed: true, camYaw: Math.PI / 2 }), inp(), FIXED_DT);
    stepN(w, 25);
    expect(w.nails.some((n) => n.embedded && n.stuckPlatformId === 'z1_beam')).toBe(true);

    w.players.p2.x = -2.8;
    w.players.p2.y = 9.2;
    w.players.p2.z = -16.8;
    w.players.p2.yaw = Math.PI / 2;
    w.players.p2.grounded = false;
    w.players.p2.hammerCooldown = 0;
    stepSimulation(w, inp(), inp({ skill1: true, skill1Pressed: true }), FIXED_DT);
    expect(w.players.p2.hookedNailId).not.toBeNull();
    stepN(w, 46);
    expect(w.players.p2.x).toBeLessThan(-11.5);

    // 3. 3D Spring Launch Pad catapults Cody UP onto y=7.8m North Mezzanine AND launches May solo after charging
    w.nails = [];
    w.players.p1.x = 12.2;
    w.players.p1.y = 4.1;
    w.players.p1.z = -16.8;
    w.players.p1.grounded = true;
    w.players.p2.x = 16.4;
    w.players.p2.y = 3.84;
    w.players.p2.z = -17.6;
    w.players.p2.yaw = 0;
    w.players.p2.grounded = true;
    w.players.p2.hammerCooldown = 0;
    stepSimulation(w, inp(), inp({ skill1: true, skill1Pressed: true }), FIXED_DT);
    expect(w.players.p1.vy).toBeGreaterThan(14.0);

    stepN(w, 30);
    w.players.p2.x = 12.2;
    w.players.p2.y = 4.1;
    w.players.p2.z = -16.8;
    w.players.p2.vy = 0;
    stepN(w, 3);
    expect(w.players.p2.vy).toBeGreaterThan(14.0);
  });
});

describe('Chapter 2: 3D Snowglobe (Magnetic Repel Launch, Cliff Hoist & Gates)', () => {
  it('flips polarity to same pole, launches partner up 4.25m cliff, and hoists partner up with opposite pole', () => {
    const w = createWorld('ch2_snowglobe');
    stepN(w, 10);
    expect(w.players.p1.polarity).toBe('N');
    expect(w.players.p2.polarity).toBe('S');

    // Flip P2 to N
    stepSimulation(w, inp(), inp({ skill2: true, skill2Pressed: true }), FIXED_DT);
    expect(w.players.p2.polarity).toBe('N');

    w.players.p1.x = 0;
    w.players.p1.y = 0;
    w.players.p1.z = 7.8;
    w.players.p2.x = 0;
    w.players.p2.y = 0;
    w.players.p2.z = 6.8;
    stepSimulation(w, inp({ skill1: true, skill1Pressed: true }), inp({ skill1: true, moveZ: -1 }), FIXED_DT);
    expect(w.players.p2.vy).toBeGreaterThan(15.0);
    stepN(w, 55, {}, { moveZ: -1 });
    expect(w.players.p2.y).toBeGreaterThanOrEqual(4.2);

    // Flip P2 back to S and hoist P1 up the 4.25m cliff!
    stepN(w, 30);
    stepSimulation(w, inp(), inp({ skill2: true, skill2Pressed: true }), FIXED_DT);
    expect(w.players.p2.polarity).toBe('S');
    w.players.p2.z = 4.6;
    w.players.p1.z = 6.8;
    stepN(w, 60, { skill1: true }, { skill1: true });
    expect(w.players.p1.y).toBeGreaterThanOrEqual(4.2);
  });

  it('lifts 3D magnetic gate upward when matching N polarity', () => {
    const w = createWorld('ch2_snowglobe');
    const gate = w.platforms.find((p) => p.id === 'c2_mag_gate')!;
    w.players.p1.polarity = 'N';
    w.players.p1.x = -2.2;
    w.players.p1.y = 8.5;
    w.players.p1.z = -17.5;
    const baseY = gate.y;
    stepN(w, 50, { skill1: true });
    expect(gate.y).toBeGreaterThan(baseY + 2.5);
  });
});

describe('Chapter 3: 3D Clockwork (Time Rewind, Freeze, Clone Plate & 3D Laser Block)', () => {
  it('Cody rewinds collapsed 3D golden bridge and freezes 3D sawblade', () => {
    const w = createWorld('ch3_clockwork');
    const bridge = w.platforms.find((p) => p.id === 'c3_bridge1')!;
    w.players.p1.x = 4.5;
    w.players.p1.y = 0;
    w.players.p1.z = 14.5;
    stepN(w, 55, { skill1: true });
    expect(bridge.progress).toBeGreaterThan(0.65);

    const saw = w.hazards.find((h) => h.id === 'c3_saw1')!;
    w.players.p1.x = 6.0;
    w.players.p1.y = 6.2;
    w.players.p1.z = -17.2;
    stepSimulation(w, inp({ skill2: true, skill2Pressed: true }), inp(), FIXED_DT);
    expect(saw.frozenTimer).toBeGreaterThan(3.0);
  });

  it('May 3D clone holds floor pressure plate, physically blocks 3D laser beam, and swaps', () => {
    const w = createWorld('ch3_clockwork');
    const plate = w.switches.find((s) => s.id === 'sw_c3_plate1')!;
    w.players.p2.x = plate.x;
    w.players.p2.y = 0;
    w.players.p2.z = plate.z;
    stepSimulation(w, inp(), inp({ skill1: true, skill1Pressed: true }), FIXED_DT);
    expect(w.clone).not.toBeNull();

    w.players.p2.x = 16.8;
    w.players.p2.z = 4.5;
    stepN(w, 20);
    expect(plate.active).toBe(true);

    // Swap back
    stepSimulation(w, inp(), inp({ skill1: true, skill1Pressed: true }), FIXED_DT);
    expect(Math.hypot(w.players.p2.x - plate.x, w.players.p2.z - plate.z)).toBeLessThan(0.3);

    // Verify 3D Clone blocks 3D Laser ray along +X!
    const laser = w.hazards.find((h) => h.id === 'c3_laser1')!;
    w.clone!.x = 15.8;
    w.clone!.y = 0;
    w.clone!.z = laser.z;
    stepN(w, 3);
    expect(laser.beamBlockedBy).toBe('clone');
    expect(laser.beamLen!).toBeLessThan(4.0);
  });
});

describe('Chapter 4 & 3D Mini-Games', () => {
  it('progresses 360° Vacuum Boss through all 3 phases to victory', () => {
    const w = createWorld('ch4_boss');
    expect(w.boss!.phase).toBe(1);
    hitBossValve(w, 105);
    expect(w.boss!.phase).toBe(2);
    hitBossValve(w, 105);
    expect(w.boss!.phase).toBe(3);
    hitBossValve(w, 105);
    expect(w.boss!.state).toBe('defeated');
    stepN(w, 5);
    expect(w.status).toBe('victory');
    expect(w.clearStats?.rating).toMatch(/^[SAB]$/);
  });

  it('3D Rope Rumble & 3D Whack-a-Bolt complete cleanly', () => {
    const wr = createWorld('mg_rope');
    for (let k = 0; k < 16; k++) {
      wr.ropeGame!.cursor = wr.ropeGame!.sweetStart + wr.ropeGame!.sweetWidth / 2;
      stepSimulation(wr, inp({ skill1: true, skill1Pressed: true }), inp(), FIXED_DT);
    }
    expect(wr.ropeGame!.p1Rounds).toBeGreaterThanOrEqual(1);

    const ww = createWorld('mg_whack');
    const h0 = ww.whackGame!.holes[0];
    h0.kind = 'rainbow';
    h0.timer = 2;
    ww.players.p2.x = h0.x;
    ww.players.p2.y = 0;
    ww.players.p2.z = h0.z + 0.5;
    stepSimulation(ww, inp(), inp({ skill1: true, skill1Pressed: true }), FIXED_DT);
    expect(ww.players.p2.score).toBe(25);
    ww.whackGame!.timeLeft = 0.01;
    stepN(ww, 4);
    expect(ww.status).toBe('cleared');
  });
});

describe('Online Co-op Delta Compression & 60Hz Client-Side Prediction', () => {
  it('cuts per-tick WebSocket snapshot payload by >92% and reconciles 180ms RTT without backward rubber-banding', () => {
    const serverWorld = createWorld('ch1_shed');
    const clientWorld = createWorld('ch1_shed');
    stepN(serverWorld, 15, { moveZ: -1 }, { moveZ: -1 });
    stepN(clientWorld, 15, { moveZ: -1 }, { moveZ: -1 });

    const fullBytes = JSON.stringify({ type: 'world_snapshot', seq: 5, serverTick: 15, world: serverWorld }).length;
    const delta = encodeWorldDelta(serverWorld);
    const deltaBytes = JSON.stringify({ type: 'world_delta', seq: 5, d: delta }).length;
    console.log(`[net-bench] Full WorldState=${fullBytes}B -> Delta=${deltaBytes}B (-${((1 - deltaBytes / fullBytes) * 100).toFixed(1)}%)`);
    expect(deltaBytes).toBeLessThan(950);
    expect(deltaBytes).toBeLessThan(fullBytes * 0.08);

    // Simulate 180ms RTT: client already ran 11 more frames ahead of the server snapshot ackSeq=5!
    const ackHist = {
      x: clientWorld.players.p1.x,
      y: clientWorld.players.p1.y,
      z: clientWorld.players.p1.z,
    };
    stepN(clientWorld, 11, { moveZ: -1 }, {});
    const predictedAheadZ = clientWorld.players.p1.z;

    applyWorldDeltaToNonPlayers(clientWorld, delta);
    const shift = reconcileOnlinePlayers(clientWorld, delta, 'p1', ackHist);
    // Because client prediction at seq=5 matched server at seq=5, local player must NOT be dragged backward!
    expect(Math.abs(shift.shiftZ)).toBeLessThan(0.02);
    expect(clientWorld.players.p1.z).toBeCloseTo(predictedAheadZ, 2);
  });

  it('prevents double-jumping over towering 6.4m cracked glass and locks solo player in exit portal', () => {
    const w = createWorld('ch1_shed');
    // Place P1 right in front of intact z1_glass (z=10.8, h=6.4m) and try full double jump forward
    w.players.p1.x = 0;
    w.players.p1.y = 0;
    w.players.p1.z = 12.2;
    w.players.p1.grounded = true;
    stepSimulation(w, inp({ moveZ: -1, jump: true, jumpPressed: true }), inp(), FIXED_DT);
    stepN(w, 12, { moveZ: -1, jump: true }, {});
    // Trigger double jump at apex!
    stepSimulation(w, inp({ moveZ: -1, jump: true, jumpPressed: true }), inp(), FIXED_DT);
    stepN(w, 45, { moveZ: -1, jump: true }, {});
    expect(w.platforms.find((p) => p.id === 'z1_glass')!.intact).toBe(true);
    expect(w.players.p1.z).toBeGreaterThan(10.8);

    // Solo exit-portal vanish & lock: P1 enters exit_ch1 (9.8, 14.8, 4.2) while P2 is still at spawn
    const exit = w.portals.find((p) => p.id === 'exit_ch1')!;
    w.players.p1.x = exit.x;
    w.players.p1.y = exit.y;
    w.players.p1.z = exit.z;
    stepN(w, 3);
    expect(w.players.p1.portalEntered).toBe(true);
    expect(w.status).toBe('playing');

    // Attempt to move/jump P1 -> MUST remain locked inside portal!
    stepN(w, 30, { moveX: -1, moveZ: 1, jump: true, jumpPressed: true }, {});
    expect(w.players.p1.x).toBeCloseTo(exit.x, 2);
    expect(w.players.p1.y).toBeCloseTo(exit.y, 2);
    expect(w.players.p1.z).toBeCloseTo(exit.z, 2);

    // Now P2 enters exit_ch1 -> chapter clears cleanly!
    w.players.p2.x = exit.x;
    w.players.p2.y = exit.y;
    w.players.p2.z = exit.z;
    stepN(w, 30);
    expect(w.players.p2.portalEntered).toBe(true);
    expect(w.status).toBe('cleared');
  });
});
