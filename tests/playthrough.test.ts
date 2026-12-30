import { describe, expect, it } from 'vitest';
import { EMPTY_INPUT, FIXED_DT, clamp, dist2D } from '../shared/constants';
import { createWorld, stepSimulation } from '../shared/sim/simulation';
import type { InputState, PlayerState, WorldState } from '../shared/types';

/**
 * Computes legal 3D controller thumbstick/WASD input to steer `p` toward `(tx, tz)`
 * relative to camera angle `camYaw` — zero position teleports or state hacks!
 */
function steer3D(
  p: PlayerState,
  tx: number,
  tz: number,
  camYaw = 0,
  tol = 0.35,
  extra: Partial<InputState> = {}
): InputState {
  const dx = tx - p.x;
  const dz = tz - p.z;
  const d = Math.hypot(dx, dz);
  if (d <= tol) {
    return { ...EMPTY_INPUT, camYaw, ...extra };
  }
  const ux = dx / d;
  const uz = dz / d;
  const cos = Math.cos(camYaw);
  const sin = Math.sin(camYaw);
  const speedScale = Math.min(1, d / 0.55);
  return {
    ...EMPTY_INPUT,
    camYaw,
    moveX: clamp((ux * cos - uz * sin) * speedScale, -1, 1),
    moveZ: clamp((ux * sin + uz * cos) * speedScale, -1, 1),
    ...extra,
  };
}

function aimYaw(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function runUntil(
  w: WorldState,
  maxSeconds: number,
  done: () => boolean,
  botStep: (tick: number) => [InputState, InputState],
  label: string
): void {
  const maxTicks = Math.ceil(maxSeconds / FIXED_DT);
  for (let i = 0; i < maxTicks; i++) {
    if (done()) return;
    const [i1, i2] = botStep(i);
    stepSimulation(w, i1, i2, FIXED_DT);
  }
  if (!done()) {
    const p1 = w.players.p1;
    const p2 = w.players.p2;
    throw new Error(
      `[Playthrough Timeout: ${label}] p1=(${p1.x.toFixed(2)},${p1.y.toFixed(2)},${p1.z.toFixed(2)} dead=${p1.dead}) ` +
        `p2=(${p2.x.toFixed(2)},${p2.y.toFixed(2)},${p2.z.toFixed(2)} dead=${p2.dead}) status=${w.status}`
    );
  }
}

describe('End-to-End 360° 3D Vertical Spiral 2-Player Co-op Bot Playthroughs (Zero Teleports!)', () => {
  it.each([0, 7])('completes Chapter 1 (4-Story Grand Workshop Spiral Y=0m -> 14.8m) start-to-finish [jitter=%i]', (jitter) => {
    const w = createWorld('ch1_shed');
    for (let j = 0; j < jitter; j++) stepSimulation(w, EMPTY_INPUT, EMPTY_INPUT, FIXED_DT);

    // Stage 1 (Y=0.0m South Ground): Shatter z1_glass (10.8) & Co-op Dual-Lock z1_coop_gate (6.2)
    const glass1 = w.platforms.find((p) => p.id === 'z1_glass')!;
    const coopGate1 = w.platforms.find((p) => p.id === 'z1_coop_gate')!;
    const swZ1Hammer = w.switches.find((s) => s.id === 'sw_z1_coop_hammer')!;
    const swZ1Target = w.switches.find((s) => s.id === 'sw_z1_coop_target')!;
    runUntil(
      w,
      8.0,
      () => !glass1.intact && coopGate1.open && coopGate1.progress > 0.78,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (glass1.intact) {
          const swing = p2.z < 12.6 && t % 12 === 0;
          return [
            steer3D(p1, 1.8, 12.2),
            steer3D(p2, 0.2, 12.0, 0, 0.25, { skill1: swing, skill1Pressed: swing }),
          ];
        }
        const yawT = aimYaw(p1.x, p1.z, swZ1Target.x, swZ1Target.z);
        const fire1 = !swZ1Target.active && p1.z < 10.6 && t % 14 === 0;
        const nearBtn = dist2D(p2.x, p2.z, swZ1Hammer.x, swZ1Hammer.z) < 1.25;
        const slam2 = !swZ1Hammer.active && nearBtn && t % 12 === 0;
        return [
          steer3D(p1, 2.2, 9.6, yawT, 0.3, { skill1: fire1, skill1Pressed: fire1 }),
          steer3D(p2, swZ1Hammer.x, swZ1Hammer.z, 0, 0.3, { skill1: slam2, skill1Pressed: slam2 }),
        ];
      },
      'Ch1 Stage 1: Ground Glass & Dual-Lock'
    );

    // Stage 2 (Turn 90° EAST +X, Y=0 -> 3.6m): Climb East Stepping-Stone Stairs avoiding saw_east_1 & saw_east_2 onto SE Balcony (16.8, 3.6, 2.0)
    const sawEast = w.hazards.find((h) => h.id === 'saw_east_1')!;
    const sawEast2 = w.hazards.find((h) => h.id === 'saw_east_2')!;
    runUntil(
      w,
      14.0,
      () => w.players.p1.x > 14.5 && w.players.p2.x > 14.5 && w.players.p1.y >= 3.5 && w.players.p2.y >= 3.5 && w.players.p1.grounded && w.players.p2.grounded,
      (t) => {
        const climbEast = (p: PlayerState, zLane: number): InputState => {
          if (p.z > 5.0 && p.x < 5.5) return steer3D(p, 4.5, 3.6);
          if (p.x > 14.6 && p.y >= 3.5) return steer3D(p, 16.8, zLane < 3.6 ? 1.2 : 2.6);
          // Wait before saw_east_1 (x = 10.3) or saw_east_2 (x = 13.8) until blade swings away from z = 3.6!
          const nearSawGap = p.x > 8.6 && p.x < 10.2 && Math.abs(sawEast.z - 3.6) < 1.6;
          if (nearSawGap) return steer3D(p, 8.4, 3.6);
          const nearSawGap2 = p.x > 12.1 && p.x < 13.7 && Math.abs(sawEast2.z - 3.6) < 1.6;
          if (nearSawGap2) return steer3D(p, 12.0, 3.6);
          const needJump =
            (p.x > 5.0 && p.x < 6.8 && p.y < 1.1 && p.grounded) ||
            (p.x > 9.1 && p.x < 10.9 && p.y < 2.3 && p.grounded) ||
            (p.x > 13.0 && p.x < 14.2 && p.y < 3.5 && p.grounded);
          const needDouble = !p.grounded && p.vy < 1.5 && p.y < 3.5 && t % 8 === 0;
          return steer3D(p, 16.8, 3.6, -Math.PI / 2, 0.3, {
            jump: needJump || !p.grounded,
            jumpPressed: needJump || needDouble,
          });
        };
        return [climbEast(w.players.p1, 3.2), climbEast(w.players.p2, 4.0)];
      },
      'Ch1 Stage 2: East Ascending Stepping-Stone Sawblade Stairs (Y=0 -> 3.6m)'
    );

    // Stage 3 (Turn 90° NORTH -Z, Y=3.6m): East Moving Cart (z2_slider at x=16.8, z=-7.5±3.3) across Sawblade Pit to NE Terrace (z=-15.5)
    const slider = w.platforms.find((p) => p.id === 'z2_slider')!;
    runUntil(
      w,
      14.0,
      () => w.players.p1.z < -13.6 && w.players.p2.z < -13.6 && w.players.p1.y >= 3.5 && w.players.p2.y >= 3.5 && w.players.p1.grounded && w.players.p2.grounded,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        const dockedNear = slider.z > -4.7;
        const dockedFar = slider.z < -10.3;
        const p1OnCart = p1.standingPlatformId === 'z2_slider' || (p1.z < -2.6 && p1.z > -12.6);
        const p2OnCart = p2.standingPlatformId === 'z2_slider' || (p2.z < -2.6 && p2.z > -12.6);

        if (p1.z > -2.6 || p2.z > -2.6) {
          let in1: InputState;
          if (dockedNear && !slider.pinnedByNailId && t % 12 === 0) {
            in1 = steer3D(p1, 16.2, -1.5, 0, 0.35, { skill1: true, skill1Pressed: true });
          } else if (slider.pinnedByNailId || dockedNear) {
            in1 = steer3D(p1, 16.1, slider.z, 0, 0.35);
          } else {
            in1 = steer3D(p1, 16.2, -1.5);
          }
          const in2 = slider.pinnedByNailId || dockedNear ? steer3D(p2, 17.5, slider.z, 0, 0.35) : steer3D(p2, 17.5, -1.5);
          return [in1, in2];
        }
        if (p1OnCart && p2OnCart && slider.pinnedByNailId) {
          return [{ ...EMPTY_INPUT, skill2: true, skill2Pressed: true }, steer3D(p2, 17.5, slider.z)];
        }
        if (dockedFar || (p1.z < -12.2 && p2.z < -12.2)) {
          const j1 = p1.z > -13.3 && p1.grounded;
          const j2 = p2.z > -13.3 && p2.grounded;
          return [
            steer3D(p1, 15.8, -14.2, 0, 0.3, { jump: j1, jumpPressed: j1 }),
            steer3D(p2, 17.4, -14.2, 0, 0.3, { jump: j2, jumpPressed: j2 }),
          ];
        }
        return [
          p1.z < -13.2 ? steer3D(p1, 15.8, -14.2) : steer3D(p1, 16.1, slider.z, 0, 0.3),
          p2.z < -13.2 ? steer3D(p2, 17.4, -14.2) : steer3D(p2, 17.5, slider.z, 0, 0.3),
        ];
      },
      'Ch1 Stage 3: East Sawblade Cart'
    );

    // Stage 4 (Smash z2_glass -> Spring Catapult UP Y=3.6m -> 7.8m -> Co-op Dual-Lock z2_gate!):
    const glass2 = w.platforms.find((p) => p.id === 'z2_glass')!;
    const gate2 = w.platforms.find((p) => p.id === 'z2_gate')!;
    const swZ2Target = w.switches.find((s) => s.id === 'sw_z2_target')!;
    const swZ2Gate = w.switches.find((s) => s.id === 'sw_z2_gate')!;
    runUntil(
      w,
      14.0,
      () => gate2.open && gate2.progress > 0.78 && w.players.p1.y >= 7.7 && w.players.p2.y >= 7.7 && w.players.p1.x < 0.0 && w.players.p2.x < 0.0,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (w.nails.some((n) => !n.recalling && n.stuckPlatformId === 'z2_slider')) {
          return [{ ...EMPTY_INPUT, skill2: true, skill2Pressed: true }, steer3D(p2, 16.4, -14.2)];
        }
        if (glass2.intact) {
          const nearG = p2.z < -13.2;
          return [
            steer3D(p1, 14.0, -14.2),
            steer3D(p2, 15.8, -14.1, 0, 0.25, { skill1: nearG && t % 12 === 0, skill1Pressed: nearG && t % 12 === 0 }),
          ];
        }
        const swSeesaw = w.switches.find((s) => s.id === 'sw_z2_seesaw')!;
        if (!swSeesaw.active) {
          const nearBtn = dist2D(p2.x, p2.z, 16.4, -17.8) < 1.1;
          const slam = nearBtn && t % 14 === 0;
          return [
            steer3D(p1, 12.2, -16.8, Math.PI / 2, 0.25),
            steer3D(p2, 16.4, -17.8, 0, 0.25, { skill1: slam, skill1Pressed: slam }),
          ];
        }
        // Spring Pad is super-charged! Anyone still at y < 7.0 steps onto (12.2, -16.8) to catapult UP to Y=7.8m!
        let in1: InputState;
        if (p1.y < 7.0) {
          in1 = p1.vy > 2 ? { ...EMPTY_INPUT, camYaw: Math.PI / 2 } : steer3D(p1, 12.2, -16.8, Math.PI / 2, 0.2);
        } else if (!swZ2Target.active) {
          const yawT = aimYaw(p1.x, p1.z, swZ2Target.x, swZ2Target.z);
          const fireT = p1.x < 6.5 && t % 14 === 0;
          in1 = steer3D(p1, 4.6, -15.4, yawT, 0.3, { skill1: fireT, skill1Pressed: fireT });
        } else if (!gate2.open) {
          in1 = steer3D(p1, 2.2, -16.8, Math.PI / 2, 0.3);
        } else {
          in1 = steer3D(p1, -0.8, -17.2, Math.PI / 2, 0.3);
        }

        const in2 =
          p2.y < 7.0
            ? p2.vy > 2
              ? { ...EMPTY_INPUT, camYaw: Math.PI / 2 }
              : steer3D(p2, 12.2, -16.8, Math.PI / 2, 0.2)
            : !swZ2Gate.active
              ? steer3D(p2, 4.6, -18.6, Math.PI / 2, 0.3)
              : steer3D(p2, gate2.open ? -0.8 : 2.5, -16.2, Math.PI / 2, 0.3);
        return [in1, in2];
      },
      'Ch1 Stage 4: Glass 2, Spring Catapult to Y=7.8m North Mezzanine & Dual-Lock Gate'
    );

    // Stage 5 (Story 3 East-to-West Grapple Chasm Y=7.8 -> 8.5m): Cody nails z1_beam (-7.2, 12.8, -16.8), May swings West & slams sw_z1_bridge!
    const bridge1 = w.platforms.find((p) => p.id === 'z1_bridge')!;
    runUntil(
      w,
      10.0,
      () => bridge1.open && bridge1.progress > 0.8 && w.players.p1.x < -14.2 && w.players.p2.x < -14.2 && w.players.p1.y >= 8.4 && w.players.p2.y >= 8.4,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        const hasBeamNail = w.nails.some((n) => n.embedded && n.stuckPlatformId === 'z1_beam');

        const fire1 = !hasBeamNail && !bridge1.open && p1.x < -0.5 && t % 15 === 0;
        const in1 =
          bridge1.open && bridge1.progress > 0.72
            ? steer3D(p1, -15.6, -16.8, Math.PI / 2, 0.3)
            : steer3D(p1, -1.0, -16.8, Math.PI / 2, 0.25, { skill1: fire1, skill1Pressed: fire1 });

        let in2: InputState;
        if (p2.hookedNailId) {
          in2 = { ...EMPTY_INPUT, camYaw: Math.PI / 2, moveZ: -1 };
        } else if (p2.x > -11.5) {
          if (!hasBeamNail) {
            in2 = steer3D(p2, -1.2, -16.2, Math.PI / 2);
          } else {
            const nearEdge = p2.x < -1.3 && p2.grounded;
            const airborne = !p2.grounded && p2.x < -1.4;
            in2 = {
              ...EMPTY_INPUT,
              camYaw: Math.PI / 2,
              moveZ: -1,
              jump: nearEdge || !p2.grounded,
              jumpPressed: nearEdge,
              skill1: airborne,
              skill1Pressed: airborne && t % 4 === 0,
            };
          }
        } else if (!bridge1.open) {
          const nearSw = dist2D(p2.x, p2.z, -14.6, -18.2) < 1.25;
          in2 = steer3D(p2, -14.6, -18.2, Math.PI / 2, 0.3, {
            skill1: nearSw && t % 12 === 0,
            skill1Pressed: nearSw && t % 12 === 0,
          });
        } else {
          in2 = steer3D(p2, -16.2, -13.6);
        }
        return [in1, in2];
      },
      'Ch1 Stage 5: Story 3 East-to-West Atrium Grapple & Skybridge'
    );

    // Stage 6 (Turn 90° SOUTH +Z, Y=9.0m -> 14.4m): Climb High-Altitude West Sky-Staircase avoiding saw_west_high & saw_west_high2 onto SW Skydeck (-14.8, 14.4, 4.2)!
    const sawWest = w.hazards.find((h) => h.id === 'saw_west_high')!;
    const sawWest2 = w.hazards.find((h) => h.id === 'saw_west_high2')!;
    const westSlider = w.platforms.find((p) => p.id === 'z3_west_step2')!;
    runUntil(
      w,
      15.0,
      () => w.players.p1.z > 2.0 && w.players.p2.z > 2.0 && w.players.p1.y >= 14.3 && w.players.p2.y >= 14.3 && w.players.p1.grounded && w.players.p2.grounded,
      (t) => {
        const climbSouth = (p: PlayerState, xOff: number): InputState => {
          if (p.z > 2.2 && p.y >= 14.3) return steer3D(p, -14.8 + xOff, 4.2);
          const nearSaw = p.z > -6.5 && p.z < -4.8 && Math.abs(sawWest.x - -16.0) < 1.7;
          if (nearSaw) return steer3D(p, -16.0, -7.2);
          const nearSaw2 = p.z > -1.3 && p.z < 0.3 && Math.abs(sawWest2.x - -16.0) < 1.7;
          if (nearSaw2) return steer3D(p, westSlider.x + xOff * 0.4, -2.2);
          const needJump =
            (p.z > -11.3 && p.z < -9.5 && p.y < 10.4 && p.grounded) ||
            (p.z > -6.1 && p.z < -4.2 && p.y < 12.4 && p.grounded) ||
            (p.z > -0.8 && p.z < 1.2 && p.y < 14.3 && p.grounded);
          const needDouble = !p.grounded && p.vy < 1.8 && p.y < 14.3 && t % 7 === 0;
          const targetX = p.z > -5.5 && p.z < 0.5 ? westSlider.x + xOff * 0.4 : -15.6 + xOff * 0.4;
          return steer3D(p, targetX, 4.2, Math.PI, 0.3, {
            jump: needJump || !p.grounded,
            jumpPressed: needJump || needDouble,
          });
        };
        return [climbSouth(w.players.p1, -0.5), climbSouth(w.players.p2, 0.5)];
      },
      'Ch1 Stage 6: West High-Altitude Sky-Staircase (Y=9.0 -> 14.4m)'
    );

    // Stage 7 (Turn 90° EAST +X, Y=14.4 -> 14.8m Central Floating Attic Sanctuary): Grapple z3_beam (-5.8, 19.2, 4.2), smash z3_glass, Dual Finale Lock & Exit (9.8, 14.8, 4.2)!
    const bridge3 = w.platforms.find((p) => p.id === 'z3_bridge')!;
    const glass3 = w.platforms.find((p) => p.id === 'z3_glass')!;
    const coopGate3 = w.platforms.find((p) => p.id === 'z3_coop_gate')!;
    const swZ3Target = w.switches.find((s) => s.id === 'sw_z3_coop_target')!;
    const swZ3Hammer = w.switches.find((s) => s.id === 'sw_z3_coop_hammer')!;
    runUntil(
      w,
      24.0,
      () => w.status === 'cleared',
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (w.nails.some((n) => !n.recalling && n.stuckPlatformId === 'z1_beam')) {
          return [{ ...EMPTY_INPUT, skill2: true, skill2Pressed: true }, steer3D(p2, -12.2, 4.2, -Math.PI / 2)];
        }
        const hasBeamNail = w.nails.some((n) => n.embedded && n.stuckPlatformId === 'z3_beam');

        let in1: InputState;
        if (!hasBeamNail && !bridge3.open) {
          const fire = p1.x > -12.8 && t % 15 === 0;
          in1 = steer3D(p1, -12.0, 4.2, -Math.PI / 2, 0.3, { skill1: fire, skill1Pressed: fire });
        } else if (bridge3.open && bridge3.progress > 0.72) {
          if (p1.x < 0.2) {
            const hopUp = p1.x > -1.0 && p1.y < 14.75 && p1.grounded;
            in1 = steer3D(p1, 2.0, 3.0, -Math.PI / 2, 0.3, { jump: hopUp, jumpPressed: hopUp });
          } else if (glass3.intact) {
            in1 = steer3D(p1, 2.4, 2.6, -Math.PI / 2);
          } else if (!coopGate3.open || coopGate3.progress < 0.78) {
            const yawT = aimYaw(p1.x, p1.z, swZ3Target.x, swZ3Target.z);
            const fireT = !swZ3Target.active && p1.x > 2.0 && t % 14 === 0;
            in1 = steer3D(p1, 2.8, 2.2, yawT, 0.3, { skill1: fireT, skill1Pressed: fireT });
          } else {
            in1 = steer3D(p1, 9.8, 3.7, -Math.PI / 2);
          }
        } else {
          in1 = steer3D(p1, -12.2, 3.6, -Math.PI / 2);
        }

        let in2: InputState;
        if (p2.hookedNailId) {
          in2 = { ...EMPTY_INPUT, camYaw: -Math.PI / 2, moveZ: -1 };
        } else if (p2.x < -1.0) {
          if (!hasBeamNail) {
            in2 = steer3D(p2, -12.0, 4.6, -Math.PI / 2);
          } else {
            const nearEdge = p2.x > -11.8 && p2.grounded;
            const airborne = !p2.grounded && p2.x > -11.7;
            in2 = {
              ...EMPTY_INPUT,
              camYaw: -Math.PI / 2,
              moveZ: -1,
              jump: nearEdge || !p2.grounded,
              jumpPressed: nearEdge,
              skill1: airborne,
              skill1Pressed: airborne && t % 4 === 0,
            };
          }
        } else if (!bridge3.open) {
          const nearSw = dist2D(p2.x, p2.z, 1.4, 6.6) < 1.3;
          in2 = steer3D(p2, 1.4, 6.6, -Math.PI / 2, 0.3, {
            skill1: nearSw && t % 12 === 0,
            skill1Pressed: nearSw && t % 12 === 0,
          });
        } else if (glass3.intact) {
          if (w.nails.some((n) => !n.recalling && n.stuckPlatformId === 'z3_beam')) {
            in1 = { ...EMPTY_INPUT, skill2: true, skill2Pressed: true };
          }
          const nearGlass = p2.x > 2.4;
          in2 = steer3D(p2, 3.0, 4.2, -Math.PI / 2, 0.25, {
            skill1: nearGlass && t % 12 === 0,
            skill1Pressed: nearGlass && t % 12 === 0,
          });
        } else if (!coopGate3.open || coopGate3.progress < 0.78) {
          const nearBtn = dist2D(p2.x, p2.z, swZ3Hammer.x, swZ3Hammer.z) < 1.25;
          const slam = !swZ3Hammer.active && nearBtn && t % 12 === 0;
          in2 = steer3D(p2, swZ3Hammer.x, swZ3Hammer.z, 0, 0.3, { skill1: slam, skill1Pressed: slam });
        } else {
          in2 = steer3D(p2, 9.8, 4.7, -Math.PI / 2);
        }
        return [in1, in2];
      },
      'Ch1 Stage 7: Central 14.8m Sky Sanctuary Grapple, Dual Lock & Exit'
    );

    expect(w.status).toBe('cleared');
  });

  it('completes Chapter 2 (3D Snowglobe Spiral Alpine Mountain Y=0m -> 14.5m) start-to-finish', () => {
    const w = createWorld('ch2_snowglobe');

    // Stage 1: Same-Pole Repel launches P2 up 4.25m Ice Cliff (z=1.2), then Opposite-Pole Hoists P1 up!
    runUntil(
      w,
      9.0,
      () => w.players.p1.y >= 4.2 && w.players.p2.y >= 4.2 && w.players.p1.z < 5.2 && w.players.p2.z < 5.2,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (p2.y < 4.1) {
          if (p2.polarity !== p1.polarity) {
            return [steer3D(p1, 0, 8.2), steer3D(p2, 0, 7.3, 0, 0.25, { skill2: true, skill2Pressed: t % 16 === 0 })];
          }
          const ready = dist2D(p1.x, p1.z, 0, 8.2) < 0.5 && dist2D(p2.x, p2.z, 0, 7.3) < 0.5;
          const pulse = ready && t % 18 === 0;
          return [
            steer3D(p1, 0, 8.2, 0, 0.25, { skill1: ready, skill1Pressed: pulse }),
            p2.vy > 2 ? { ...EMPTY_INPUT, moveZ: -1, skill1: ready } : steer3D(p2, 0, 7.3, 0, 0.25, { skill1: ready }),
          ];
        }
        if (p2.polarity === p1.polarity) {
          return [steer3D(p1, 0, 6.8), steer3D(p2, 0, 4.6, 0, 0.3, { skill2: true, skill2Pressed: t % 16 === 0 })];
        }
        return [steer3D(p1, 0, 2.5, 0, 0.3, { skill1: true }), steer3D(p2, 0, 4.6, 0, 0.3, { skill1: true })];
      },
      'Ch2 Stage 1: Magnet Cliff Launch & Hoist (Y=4.25m)'
    );

    // Stage 2 (Turn 90° EAST +X): Magnetic Gondola c2_mag_bridge (axis='x', x=10.0±2.4) across to East Terrace (x=17.6)
    const bridge = w.platforms.find((p) => p.id === 'c2_mag_bridge')!;
    runUntil(
      w,
      11.0,
      () => w.players.p1.x > 15.2 && w.players.p2.x > 15.2 && w.players.p1.grounded && w.players.p2.grounded,
      () => {
        const p1 = w.players.p1; // N
        const p2 = w.players.p2; // S
        const dockedWest = bridge.x < 7.9;
        const dockedEast = bridge.x > 12.1;
        const bothAboard = p1.x > 5.8 && p2.x > 5.8 && p1.x < 14.2 && p2.x < 14.2;

        if (p1.x < 5.8 || p2.x < 5.8) {
          if (!dockedWest) {
            return [steer3D(p1, 4.4, -0.4, -Math.PI / 2), steer3D(p2, 4.4, 2.6, -Math.PI / 2, 0.3, { skill1: true })];
          }
          return [
            steer3D(p1, bridge.x, -0.4, -Math.PI / 2, 0.3),
            steer3D(p2, bridge.x, 2.6, -Math.PI / 2, 0.3, { skill1: true }),
          ];
        }
        if (bothAboard && !dockedEast) {
          // P1 (N) faces East (camYaw = -Math.PI/2) and repels gondola East (+X)!
          return [
            steer3D(p1, bridge.x + 0.35, -0.4, -Math.PI / 2, 0.25, { skill1: true }),
            steer3D(p2, bridge.x + 0.35, 2.6, -Math.PI / 2, 0.25),
          ];
        }
        const j1 = p1.x < 14.7 && p1.grounded;
        const j2 = p2.x < 14.7 && p2.grounded;
        return [
          steer3D(p1, 17.2, 0.2, -Math.PI / 2, 0.3, { jump: j1, jumpPressed: j1, skill1: p1.x < 14.6 }),
          steer3D(p2, 18.0, 1.6, -Math.PI / 2, 0.3, { jump: j2, jumpPressed: j2 }),
        ];
      },
      'Ch2 Stage 2: East Magnetic Gondola'
    );

    // Stage 3 (Turn 90° NORTH -Z, Y=4.25m -> 8.5m): Climb Ascending Ice Steps along right lane avoiding ice_climb (x=16.2)!
    runUntil(
      w,
      12.0,
      () => w.players.p1.z < -14.2 && w.players.p2.z < -14.2 && w.players.p1.y >= 8.4 && w.players.p2.y >= 8.4 && w.players.p1.grounded && w.players.p2.grounded,
      (t) => {
        const climbNorth = (p: PlayerState, xLane: number): InputState => {
          if (p.z < -14.4 && p.y >= 8.4) return steer3D(p, 15.0, -17.5);
          const needJump =
            (p.z < -6.4 && p.z > -7.8 && p.y < 5.6 && p.grounded) ||
            (p.z < -10.1 && p.z > -11.4 && p.y < 7.0 && p.grounded) ||
            (p.z < -13.4 && p.z > -14.4 && p.y < 8.4 && p.grounded);
          const needDouble = !p.grounded && p.vy < 1.5 && p.y < 8.4 && t % 8 === 0;
          return steer3D(p, xLane, -16.8, 0, 0.3, {
            jump: needJump || !p.grounded,
            jumpPressed: needJump || needDouble,
          });
        };
        return [climbNorth(w.players.p1, 18.2), climbNorth(w.players.p2, 19.0)];
      },
      'Ch2 Stage 3: North Ice Steps to Y=8.5m Village'
    );

    // Stage 4 (West across Village -> 6.0m Sky Elevator Y=8.5m -> 14.5m -> Aurora Summit Exit!):
    const plazaGate = w.platforms.find((p) => p.id === 'c2_plaza_gate')!;
    const magGate = w.platforms.find((p) => p.id === 'c2_mag_gate')!;
    const lift = w.platforms.find((p) => p.id === 'c2_mag_lift')!;
    runUntil(
      w,
      24.0,
      () => w.status === 'cleared',
      () => {
        const p1 = w.players.p1; // N
        const p2 = w.players.p2; // S

        if (!plazaGate.open || plazaGate.progress < 0.78) {
          return [steer3D(p1, 8.2, -19.6, Math.PI / 2, 0.3), steer3D(p2, 8.2, -15.4, Math.PI / 2, 0.3)];
        }
        if (!magGate.open) {
          const nearGate = p1.x < -1.2;
          return [
            steer3D(p1, -2.5, -19.4, Math.PI / 2, 0.35, { skill1: nearGate }),
            steer3D(p2, -2.5, -15.6, Math.PI / 2, 0.35),
          ];
        }
        if (p1.y < 14.3 || p2.y < 14.3 || (p1.z < -13.8 && lift.y < 14.3)) {
          const bothOnLift =
            dist2D(p1.x, p1.z, -13.6, -17.5) < 1.9 &&
            dist2D(p2.x, p2.z, -13.6, -17.5) < 1.9 &&
            p1.y >= 8.4 &&
            p2.y >= 8.4;
          return [
            steer3D(p1, -14.2, -17.5, Math.PI, 0.3),
            steer3D(p2, -13.0, -17.5, Math.PI, 0.3, { skill1: bothOnLift }),
          ];
        }
        // Walk South along c2_sky_walk (-13.6, 14.5, -8.5) -> Twin Aurora Summit Plates (-5.8, -7.8 / -3.2) -> exit_ch2 (0.2, 14.5, -5.5)!
        const summitGate = w.platforms.find((p) => p.id === 'c2_summit_gate')!;
        if (!summitGate.open || summitGate.progress < 0.78) {
          const s1 = p1.x < -10.6 && p1.z < -7.2 ? steer3D(p1, -13.6, -5.8, Math.PI, 0.35) : steer3D(p1, -5.8, -7.8, -Math.PI / 2, 0.25);
          const s2 = p2.x < -10.6 && p2.z < -7.2 ? steer3D(p2, -13.0, -5.5, Math.PI, 0.35, { skill1: p2.z < -13.5 }) : steer3D(p2, -5.8, -3.2, -Math.PI / 2, 0.25);
          return [s1, s2];
        }
        const step1 = steer3D(p1, 0.2, -5.0, -Math.PI / 2, 0.3);
        const step2 = steer3D(p2, 0.2, -6.0, -Math.PI / 2, 0.3);
        return [step1, step2];
      },
      'Ch2 Stage 4: Twin Resonance Gate, Mag Gate, 6m Vertical Sky Lift & Aurora Summit'
    );

    expect(w.status).toBe('cleared');
  });

  it('completes Chapter 3 (3D Clockwork Spiral Tower Y=0m -> 6.2m -> 12.4m Belfry) start-to-finish', () => {
    const w = createWorld('ch3_clockwork');

    // Stage 1 (East across c3_bridge1 at Y=0): Cody rewinds c3_bridge1, both cross onto East Hall (x=16.8)
    const bridge1 = w.platforms.find((p) => p.id === 'c3_bridge1')!;
    runUntil(
      w,
      8.0,
      () => w.players.p1.x > 14.4 && w.players.p2.x > 14.4,
      () => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (bridge1.progress < 0.95 && p1.x < 6.0) {
          return [steer3D(p1, 4.4, 14.5, -Math.PI / 2, 0.3, { skill1: true }), steer3D(p2, 3.6, 15.3, -Math.PI / 2)];
        }
        return [
          steer3D(p1, 16.2, 13.8, -Math.PI / 2, 0.3, { skill1: p1.x < 14.0 }),
          steer3D(p2, 17.4, 14.8, -Math.PI / 2, 0.3),
        ];
      },
      'Ch3 Stage 1: East Rewind Bridge 1'
    );

    // Stage 2 (North along East Hall): May drops Clone on sw_c3_plate1 (15.2, 10.6) -> pass c3_gate1 (z=7.5)
    const gate1 = w.platforms.find((p) => p.id === 'c3_gate1')!;
    runUntil(
      w,
      7.0,
      () => w.players.p1.z < 5.0 && w.players.p2.z < 5.0,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (!w.clone) {
          const onPlate = dist2D(p2.x, p2.z, 15.2, 10.6) < 0.45;
          return [
            steer3D(p1, 17.4, 9.2),
            steer3D(p2, 15.2, 10.6, 0, 0.25, { skill1: onPlate && t % 12 === 0, skill1Pressed: onPlate && t % 12 === 0 }),
          ];
        }
        if (!gate1.open || gate1.progress < 0.75) {
          return [steer3D(p1, 16.2, 9.0), steer3D(p2, 17.4, 9.0)];
        }
        return [steer3D(p1, 16.2, 4.2), steer3D(p2, 17.4, 4.2)];
      },
      'Ch3 Stage 2: Clone Pressure Plate Gate'
    );

    // Stage 3: Block 3D Lasers (z=0.2 & z=-2.6) with Clone / timing, step on Twin Vault Plates (z=-5.6), pass c3_gate2 (z=-8.5)
    const laser = w.hazards.find((h) => h.id === 'c3_laser1')!;
    const laser2 = w.hazards.find((h) => h.id === 'c3_laser2')!;
    const gate2 = w.platforms.find((p) => p.id === 'c3_gate2')!;
    runUntil(
      w,
      14.0,
      () => gate2.open && gate2.progress > 0.8 && w.players.p1.z < -10.0 && w.players.p2.z < -10.0,
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        if (w.clone && w.clone.z > 6.0) {
          return [steer3D(p1, 16.8, 2.2), { ...EMPTY_INPUT, skill2: true, skill2Pressed: t % 10 === 0 }];
        }
        const laser1Safe = !laser.active || laser.beamBlockedBy === 'clone';
        const laser2Safe = !laser2.active || laser2.beamBlockedBy === 'clone';

        const stepNorth = (p: PlayerState, xTarget: number, isP2: boolean): InputState => {
          if (gate2.open && p.z < -1.0) return steer3D(p, xTarget, -10.6);
          if (p.z < -3.0) return steer3D(p, xTarget, -5.6);
          if (p.z > 0.6) {
            if (isP2 && !w.clone && !laser.active && dist2D(p.x, p.z, 15.0, 0.2) < 0.5) {
              return steer3D(p, 15.0, 0.2, 0, 0.25, { skill1: true, skill1Pressed: true });
            }
            return laser1Safe ? steer3D(p, xTarget, -1.4) : steer3D(p, xTarget, 2.2);
          }
          // Between laser1 (z=0.2) and laser2 (z=-2.6)
          return laser2Safe ? steer3D(p, xTarget, -5.6) : steer3D(p, xTarget, -1.2);
        };
        return [stepNorth(p1, 14.8, false), stepNorth(p2, 18.8, true)];
      },
      'Ch3 Stage 3: Dual 3D Laser Clone Shield & Twin Vault'
    );

    // Stage 4 (Climb Lift 1 Y=0->6.2m, Freeze Sawblade 1 + Clone Upper Gate + Freeze Sawblade 2, Lift 2 Y=6.2->12.4m, Bridge 2, Saw Summit, Twin Bells & Exit!):
    const saw = w.hazards.find((h) => h.id === 'c3_saw1')!;
    const saw2 = w.hazards.find((h) => h.id === 'c3_saw2')!;
    const upperGate = w.platforms.find((p) => p.id === 'c3_upper_gate')!;
    const sawSummit = w.hazards.find((h) => h.id === 'c3_saw_summit')!;
    const bridge2 = w.platforms.find((p) => p.id === 'c3_bridge2')!;
    const bellGate = w.platforms.find((p) => p.id === 'c3_bell_gate')!;
    runUntil(
      w,
      32.0,
      () => w.status === 'cleared',
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;

        // 4a: Ride NE Lift 1 (16.8, -14.8) up to Y = 6.2m & step onto c3_upper (x < 12.2)
        if (p1.y < 6.05 || p2.y < 6.05 || p1.x > 12.5 || p2.x > 12.5) {
          const bothOnLift1 = dist2D(p1.x, p1.z, 16.8, -14.8) < 1.9 && dist2D(p2.x, p2.z, 16.8, -14.8) < 1.9;
          if (p1.y < 6.1 || p2.y < 6.1) {
            return [
              steer3D(p1, 16.2, -14.8, Math.PI / 2, 0.3, { skill1: bothOnLift1 }),
              steer3D(p2, 17.4, -14.8, Math.PI / 2, 0.3),
            ];
          }
          return [
            steer3D(p1, 11.2, -16.8, Math.PI / 2, 0.3, { skill1: true }),
            steer3D(p2, 11.2, -17.6, Math.PI / 2, 0.3),
          ];
        }

        // 4b: Recall old clone if needed, freeze saw1, drop clone on sw_c3_upper_plate (4.5, -15.4), pass upperGate & saw2 to x = -9.0
        if (p1.y < 12.2 && (p1.x > -9.2 || p2.x > -9.2)) {
          const oldClone = w.clone && w.clone.y < 5.0;
          const freezeNow =
            ((saw.frozenTimer <= 0.2 && p1.x < 7.5 && p1.x > -0.5) ||
              (saw2.frozenTimer <= 0.2 && p1.x < -1.8 && p1.x > -7.5)) &&
            p1.skill2Cooldown <= 0;
          const safe1 = saw.frozenTimer > 0.6 || Math.abs(saw.z - -17.2) > 1.9;
          const safe2 = saw2.frozenTimer > 0.6 || Math.abs(saw2.z - -17.2) > 1.9;

          let in2: InputState;
          if (oldClone) {
            in2 = { ...EMPTY_INPUT, skill2: true, skill2Pressed: t % 8 === 0 };
          } else if (!w.clone) {
            const onUp = dist2D(p2.x, p2.z, 4.5, -15.4) < 0.45;
            in2 = steer3D(p2, 4.5, -15.4, Math.PI / 2, 0.25, {
              skill1: onUp && t % 10 === 0,
              skill1Pressed: onUp && t % 10 === 0,
            });
          } else if (p2.x > 0.5) {
            in2 = safe1 && upperGate.progress > 0.7 ? steer3D(p2, -2.6, -17.6, Math.PI / 2, 0.3) : steer3D(p2, 4.2, -17.6, Math.PI / 2, 0.3);
          } else {
            in2 = safe2 ? steer3D(p2, -9.6, -17.6, Math.PI / 2, 0.3) : steer3D(p2, -2.8, -17.6, Math.PI / 2, 0.3);
          }

          let in1: InputState;
          if (p1.x > 0.5) {
            in1 = safe1 && upperGate.open && upperGate.progress > 0.7
              ? steer3D(p1, -2.6, -16.8, Math.PI / 2, 0.3, { skill2: freezeNow, skill2Pressed: freezeNow })
              : steer3D(p1, 4.2, -16.8, Math.PI / 2, 0.3, { skill2: freezeNow, skill2Pressed: freezeNow });
          } else {
            in1 = safe2
              ? steer3D(p1, -9.6, -16.8, Math.PI / 2, 0.3, { skill2: freezeNow, skill2Pressed: freezeNow })
              : steer3D(p1, -2.8, -16.8, Math.PI / 2, 0.3, { skill2: freezeNow, skill2Pressed: freezeNow });
          }
          return [in1, in2];
        }

        // 4c: Ride NW Lift 2 (-13.5, -17.2) up to Y = 12.4m & step South onto c3_west_top (-15.2, -6.0)
        if (p1.y < 12.25 || p2.y < 12.25 || p1.z < -13.6 || p2.z < -13.6) {
          const bothOnLift2 = dist2D(p1.x, p1.z, -13.5, -17.2) < 1.9 && dist2D(p2.x, p2.z, -13.5, -17.2) < 1.9;
          if (p1.y < 12.3 || p2.y < 12.3) {
            return [
              steer3D(p1, -14.0, -17.2, Math.PI, 0.3, { skill1: bothOnLift2 }),
              steer3D(p2, -13.0, -17.2, Math.PI, 0.3),
            ];
          }
          return [
            steer3D(p1, -15.2, -6.0, Math.PI, 0.3, { skill1: true }),
            steer3D(p2, -14.4, -5.2, Math.PI, 0.3),
          ];
        }

        // 4d: Rewind Sky Clock-Bridge 2 (-8.2, 12.4, -5.2) East onto Central Belfry (x > -3.5)
        if (p1.x < -3.6 || p2.x < -3.6) {
          if (bridge2.progress < 0.95 && p1.x < -11.5) {
            return [steer3D(p1, -12.4, -5.2, -Math.PI / 2, 0.3, { skill1: true }), steer3D(p2, -13.2, -4.5, -Math.PI / 2)];
          }
          return [
            steer3D(p1, -2.5, -5.8, -Math.PI / 2, 0.3, { skill1: p1.x < -4.2 }),
            steer3D(p2, -2.5, -4.6, -Math.PI / 2, 0.3),
          ];
        }

        // 4e: Dodge/freeze summit sawblade c3_saw_summit (-1.4, -5.2), Ring Twin Cuckoo Bells & enter exit_ch3!
        const safeSum = sawSummit.frozenTimer > 0.5 || Math.abs(sawSummit.z - -5.2) > 1.9;
        const freezeSum = sawSummit.frozenTimer <= 0.2 && p1.skill2Cooldown <= 0;
        if (!bellGate.open || bellGate.progress < 0.75) {
          const i1 = p1.x < -0.5 && !safeSum
            ? steer3D(p1, -2.8, -5.8, -Math.PI / 2, 0.3, { skill2: freezeSum, skill2Pressed: freezeSum })
            : steer3D(p1, 0.2, -8.0, -Math.PI / 2, 0.3, { skill2: freezeSum, skill2Pressed: freezeSum });
          const i2 = p2.x < -0.5 && !safeSum
            ? steer3D(p2, -2.8, -4.6, -Math.PI / 2)
            : steer3D(p2, 0.2, -2.4, -Math.PI / 2);
          return [i1, i2];
        }
        return [steer3D(p1, 5.8, -5.7, -Math.PI / 2), steer3D(p2, 5.8, -4.7, -Math.PI / 2)];
      },
      'Ch3 Stage 4: Two Vertical Clock Lifts, Clone Upper Gate, Frozen Sawblades, Sky Bridge 2 & Twin Bells'
    );

    expect(w.status).toBe('cleared');
  });

  it('completes Chapter 4 (360° Vacuum Boss 3-Phase Fight) start-to-finish via real Nailgun & Hammer attacks', () => {
    const w = createWorld('ch4_boss');

    runUntil(
      w,
      38.0,
      () => w.status === 'victory',
      (t) => {
        const p1 = w.players.p1;
        const p2 = w.players.p2;
        const b = w.boss!;

        const incomingWave = (p: PlayerState) =>
          b.shockwaves.some((sw) => {
            const d = dist2D(p.x, p.z, sw.x, sw.z);
            return d > sw.radius && d - sw.radius < 2.2;
          });

        const j1 = incomingWave(p1) && p1.grounded;
        const j2 = incomingWave(p2) && p2.grounded;

        const cam1 = aimYaw(p1.x, p1.z, b.nozzleX, b.nozzleZ);
        const fire1 = b.state !== 'overheated' && b.state !== 'stunned' && t % 16 === 0;
        const in1 = steer3D(p1, -3.5, 2.2, cam1, 0.4, {
          jump: j1,
          jumpPressed: j1,
          skill1: fire1,
          skill1Pressed: fire1,
        });

        let in2: InputState;
        if (b.state === 'overheated' || b.state === 'stunned') {
          const dValve = dist2D(p2.x, p2.z, b.valveX, b.valveZ);
          const yawToValve = aimYaw(p2.x, p2.z, b.x, b.z);
          const canSlam = dValve < 2.6;
          const jumpSlam = canSlam && p2.grounded;
          const swingNow = canSlam && (!p2.grounded || t % 10 === 0);
          in2 = steer3D(p2, b.valveX, b.valveZ + 0.9, yawToValve, 0.35, {
            jump: jumpSlam || j2,
            jumpPressed: jumpSlam || j2,
            skill1: swingNow,
            skill1Pressed: swingNow,
          });
        } else {
          in2 = steer3D(p2, 3.8, 2.2, aimYaw(p2.x, p2.z, b.x, b.z), 0.4, {
            jump: j2,
            jumpPressed: j2,
          });
        }

        return [in1, in2];
      },
      'Ch4 360° Vacuum Boss Full Fight'
    );

    expect(w.status).toBe('victory');
    expect(w.clearStats).not.toBeNull();
  });
});
