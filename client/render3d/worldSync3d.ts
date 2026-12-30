import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { findNailAim3D, findNearestHookableNail3D } from '@shared/sim/abilities';
import type { BossState, PlatformState, WorldState } from '@shared/types';
import { cloneNamedProp, onGLBReady } from './gltfAssets';
import {
  applyBoxProjectedUVs,
  buildMergedStaticMesh,
  pickPlatformMaterial,
  prepGeoForMerge,
  type PBRMaterialBank,
} from './pbrMaterials';

function makeSawGeometry(r: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  const teeth = 14;
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2;
    const a1 = a0 + Math.PI / teeth;
    if (i === 0) s.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
    else s.lineTo(Math.cos(a0) * r, Math.sin(a0) * r);
    s.lineTo(Math.cos(a1) * r * 0.72, Math.sin(a1) * r * 0.72);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  geo.center();
  return geo;
}

const sharedSawGeo = makeSawGeometry(1.0);

export class WorldSync3D {
  public group = new THREE.Group();
  private mats: PBRMaterialBank;
  private builtChapterId: string | null = null;

  private platformEntries = new Map<
    string,
    {
      holder: THREE.Group;
      solidMesh: THREE.Mesh;
      ghostMesh: THREE.LineSegments | null;
    }
  >();
  private switchMeshes = new Map<
    string,
    {
      group: THREE.Group;
      cap: THREE.Object3D;
      springRings?: THREE.Mesh[];
      conduitMat?: THREE.MeshStandardMaterial;
    }
  >();
  private hazardMeshes = new Map<string, { group: THREE.Group; core: THREE.Object3D }>();
  private checkpointFlags = new Map<string, THREE.Object3D>();
  private collectibleMeshes = new Map<string, THREE.Object3D>();
  private portalGroups = new Map<string, THREE.Group>();
  private staticBatches: THREE.Mesh[] = [];

  // Dynamic 3D ability visuals (pre-allocated zero-GC dynamic buffers!)
  private nailGroup = new THREE.Group();
  private aimBeam: THREE.Line;
  private aimBeamPos: THREE.BufferAttribute;
  private aimReticle: THREE.Mesh;
  private grapplePrompt: THREE.Mesh;
  private swingRope: THREE.Line;
  private swingRopePos: THREE.BufferAttribute;
  private magTether: THREE.Line;
  private magTetherPos: THREE.BufferAttribute;
  private scratchV1 = new THREE.Vector3();
  private scratchV2 = new THREE.Vector3();

  // 360° 3D Boss Rig
  private bossGroup = new THREE.Group();
  private bossBodyHolder = new THREE.Group();
  private bossFan: THREE.Object3D | null = null;
  private bossNozzle = new THREE.Group();
  private bossHoseGroup = new THREE.Group();
  private bossHoseSegs: THREE.Mesh[] = [];
  private bossValve!: THREE.Mesh;
  private bossVentL!: THREE.Mesh;
  private bossVentR!: THREE.Mesh;
  private bossSwGroup = new THREE.Group();
  private bossProjGroup = new THREE.Group();

  // 3D Mini-games
  private ropeMesh: THREE.Mesh | null = null;
  private ropeKnot: THREE.Mesh | null = null;
  private whackHoles: Array<{
    base: THREE.Mesh;
    popGroup: THREE.Group;
    bolt: THREE.Object3D;
    star: THREE.Object3D;
    bomb: THREE.Object3D;
  }> = [];

  constructor(mats: PBRMaterialBank) {
    this.mats = mats;
    this.group.add(this.nailGroup, this.bossSwGroup, this.bossProjGroup, this.bossHoseGroup);

    this.aimBeamPos = new THREE.BufferAttribute(new Float32Array(6), 3);
    this.aimBeamPos.setUsage(THREE.DynamicDrawUsage);
    const aimGeo = new THREE.BufferGeometry();
    aimGeo.setAttribute('position', this.aimBeamPos);
    this.aimBeam = new THREE.Line(
      aimGeo,
      new THREE.LineBasicMaterial({ color: 0x3be8fa, transparent: true, opacity: 0.72 })
    );
    this.aimBeam.frustumCulled = false;
    this.aimBeam.visible = false;
    this.group.add(this.aimBeam);

    this.aimReticle = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.44, 20),
      new THREE.MeshBasicMaterial({ color: 0x3be8fa, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    this.aimReticle.visible = false;
    this.group.add(this.aimReticle);

    this.grapplePrompt = new THREE.Mesh(
      new THREE.TorusGeometry(0.56, 0.065, 8, 20),
      new THREE.MeshBasicMaterial({ color: 0xffcf48, transparent: true, opacity: 0.94 })
    );
    this.grapplePrompt.visible = false;
    this.group.add(this.grapplePrompt);

    this.swingRopePos = new THREE.BufferAttribute(new Float32Array(6), 3);
    this.swingRopePos.setUsage(THREE.DynamicDrawUsage);
    const ropeGeo = new THREE.BufferGeometry();
    ropeGeo.setAttribute('position', this.swingRopePos);
    this.swingRope = new THREE.Line(ropeGeo, new THREE.LineBasicMaterial({ color: 0xffcf48 }));
    this.swingRope.frustumCulled = false;
    this.swingRope.visible = false;
    this.group.add(this.swingRope);

    this.magTetherPos = new THREE.BufferAttribute(new Float32Array(9), 3);
    this.magTetherPos.setUsage(THREE.DynamicDrawUsage);
    const magGeo = new THREE.BufferGeometry();
    magGeo.setAttribute('position', this.magTetherPos);
    this.magTether = new THREE.Line(magGeo, new THREE.LineBasicMaterial({ color: 0x45e0a8 }));
    this.magTether.frustumCulled = false;
    this.magTether.visible = false;
    this.group.add(this.magTether);

    // Pre-allocate 7 articulated hose segments for Boss (0 per-frame TubeGeometry allocations!)
    const segGeo = new THREE.CylinderGeometry(0.22, 0.22, 1.0, 8);
    segGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 7; i++) {
      const seg = new THREE.Mesh(segGeo, this.mats.iron);
      this.bossHoseSegs.push(seg);
      this.bossHoseGroup.add(seg);
    }
    this.bossHoseGroup.visible = false;

    this.buildBossRig();
    this.bossGroup.visible = false;
    this.group.add(this.bossGroup);
  }

  private buildBossRig(): void {
    this.bossGroup.add(this.bossBodyHolder);

    const fb = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.82, 3.0, 24),
      new THREE.MeshStandardMaterial({ color: 0x5c3d7a, roughness: 0.36, metalness: 0.25 })
    );
    fb.position.y = 1.6;
    fb.castShadow = true;
    this.bossBodyHolder.add(fb);

    onGLBReady('boss_vacuum', (asset) => {
      const cloned = asset.scene.clone(true);
      this.bossBodyHolder.clear();
      this.bossBodyHolder.add(cloned);
      this.bossFan = cloned.getObjectByName('FanRotor') ?? null;
    });

    const ventGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.35, 16);
    ventGeo.rotateZ(Math.PI / 2);
    this.bossVentL = new THREE.Mesh(ventGeo, this.mats.coralGlow.clone());
    this.bossVentL.position.set(-1.85, 1.8, 0);
    this.bossVentR = new THREE.Mesh(ventGeo, this.mats.coralGlow.clone());
    this.bossVentR.position.set(1.85, 1.8, 0);
    this.bossGroup.add(this.bossVentL, this.bossVentR);

    const nozCone = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.72, 0.9, 18), this.mats.brushedBrass);
    nozCone.rotation.x = Math.PI / 2;
    const nozGlow = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.09, 10, 20), this.mats.cyanGlow);
    nozGlow.position.z = 0.42;
    this.bossNozzle.add(nozCone, nozGlow);
    this.bossNozzle.visible = false;
    this.group.add(this.bossNozzle);

    this.bossValve = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.62, 1),
      new THREE.MeshStandardMaterial({
        color: 0xffcf48,
        emissive: 0xff7b29,
        emissiveIntensity: 1.5,
        roughness: 0.15,
      })
    );
    this.bossValve.visible = false;
    this.group.add(this.bossValve);
  }

  private clearStatic(): void {
    for (const e of this.platformEntries.values()) this.group.remove(e.holder);
    for (const b of this.staticBatches) {
      this.group.remove(b);
      b.geometry.dispose();
    }
    this.staticBatches = [];
    for (const s of this.switchMeshes.values()) this.group.remove(s.group);
    for (const h of this.hazardMeshes.values()) this.group.remove(h.group);
    for (const c of this.checkpointFlags.values()) this.group.remove(c);
    for (const c of this.collectibleMeshes.values()) this.group.remove(c);
    for (const p of this.portalGroups.values()) this.group.remove(p);
    if (this.ropeMesh) {
      this.group.remove(this.ropeMesh);
      this.ropeMesh = null;
    }
    if (this.ropeKnot) {
      this.group.remove(this.ropeKnot);
      this.ropeKnot = null;
    }
    for (const wh of this.whackHoles) {
      this.group.remove(wh.base, wh.popGroup);
    }
    this.whackHoles = [];

    this.platformEntries.clear();
    this.switchMeshes.clear();
    this.hazardMeshes.clear();
    this.checkpointFlags.clear();
    this.collectibleMeshes.clear();
    this.portalGroups.clear();
  }

  private buildStaticChapter(world: WorldState): void {
    this.clearStatic();
    this.builtChapterId = world.chapterId;

    const trimMat =
      world.theme === 'snowglobe'
        ? this.mats.iceTrim
        : world.theme === 'clockwork'
          ? this.mats.brassTrim
          : this.mats.woodTrim;

    // 1. Two-Tone Architectural 3D Platforms — Immovable Solid Platforms Merged by Material into 3 Draw Calls!
    const staticDecksByMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const staticTrimGeos: THREE.BufferGeometry[] = [];
    const staticBrassGeos: THREE.BufferGeometry[] = [];
    const staticSnowCapGeos: THREE.BufferGeometry[] = [];
    const ringProto = new THREE.TorusGeometry(0.22, 0.055, 6, 12);

    for (const p of world.platforms) {
      const mat =
        p.kind === 'cracked_glass'
          ? this.mats.glass
          : pickPlatformMaterial(this.mats, p.kind, p.material, p.polarity);

      const isPureStatic = (p.kind === 'solid' || p.kind === 'wood_wall' || p.kind === 'wood_beam') && !p.axis;
      if (isPureStatic) {
        const bevel = Math.min(0.16, Math.min(p.w, p.h, p.d) * 0.24);
        const deckRaw = applyBoxProjectedUVs(new RoundedBoxGeometry(p.w, p.h, p.d, 2, bevel), 4.2);
        const list = staticDecksByMat.get(mat) ?? [];
        list.push(prepGeoForMerge(deckRaw, p.x, p.y - p.h / 2, p.z));
        staticDecksByMat.set(mat, list);
        deckRaw.dispose();

        if (p.w >= 3.5 && p.d >= 2.5) {
          const bandRaw = new RoundedBoxGeometry(p.w + 0.14, Math.min(0.32, p.h * 0.42), p.d + 0.14, 2, 0.06);
          staticTrimGeos.push(prepGeoForMerge(bandRaw, p.x, p.y - p.h + Math.min(0.16, p.h * 0.21), p.z));
          bandRaw.dispose();
        }
        if (p.material === 'snow' && p.w >= 4) {
          const capRaw = new RoundedBoxGeometry(p.w + 0.12, 0.22, p.d + 0.12, 2, 0.08);
          staticSnowCapGeos.push(prepGeoForMerge(capRaw, p.x, p.y - 0.09, p.z));
          capRaw.dispose();
        }

        if (p.kind === 'solid' && p.w >= 7.5 && p.d >= 7.5) {
          const insetX = p.w * 0.41;
          const insetZ = p.d * 0.41;
          if (p.y <= 5.0) {
            const legH = Math.max(7.5, p.y + 7.5);
            const legRaw = new THREE.BoxGeometry(0.75, legH, 0.75);
            for (const lx of [-insetX, insetX]) {
              for (const lz of [-insetZ, insetZ]) {
                staticTrimGeos.push(prepGeoForMerge(legRaw, p.x + lx, p.y - p.h - legH / 2, p.z + lz));
              }
            }
            legRaw.dispose();
          } else {
            const keelRaw = new RoundedBoxGeometry(p.w * 0.72, 0.75, p.d * 0.72, 2, 0.14);
            staticTrimGeos.push(prepGeoForMerge(keelRaw, p.x, p.y - p.h - 0.34, p.z));
            keelRaw.dispose();

            const cableH = Math.max(6.0, 32.0 - p.y);
            const rodRaw = new THREE.CylinderGeometry(0.065, 0.065, cableH, 6);
            for (const lx of [-p.w * 0.46, p.w * 0.46]) {
              for (const lz of [-p.d * 0.46, p.d * 0.46]) {
                staticBrassGeos.push(prepGeoForMerge(ringProto, p.x + lx, p.y + 0.12, p.z + lz));
                staticBrassGeos.push(prepGeoForMerge(rodRaw, p.x + lx, p.y + cableH / 2 + 0.12, p.z + lz));
              }
            }
            rodRaw.dispose();
          }
        }
        continue;
      }

      const holder = new THREE.Group();
      let solidMesh: THREE.Mesh;
      if (p.kind === 'gate' || p.kind === 'mag_gate') {
        // Omni-directional Portcullis Gate — Merged into 2 Meshes instead of 13!
        const alongZ = p.d > p.w;
        const gateMainGeos: THREE.BufferGeometry[] = [];
        const gateBrassGeos: THREE.BufferGeometry[] = [];
        const headerRaw = applyBoxProjectedUVs(
          new RoundedBoxGeometry(p.w + (alongZ ? 0.16 : 0), 0.58, p.d + (alongZ ? 0 : 0.16), 2, 0.08),
          2.8
        );
        gateMainGeos.push(prepGeoForMerge(headerRaw, 0, -0.29, 0));
        headerRaw.dispose();

        const botRaw = new RoundedBoxGeometry(p.w, 0.24, p.d, 2, 0.05);
        gateBrassGeos.push(prepGeoForMerge(botRaw, 0, -p.h + 0.12, 0));
        botRaw.dispose();

        const span = alongZ ? p.d : p.w;
        const barCount = Math.max(5, Math.floor(span / 1.35));
        const barRaw = new THREE.CylinderGeometry(0.11, 0.11, p.h - 0.35, 8);
        for (let bi = 0; bi <= barCount; bi++) {
          const bPos = -span * 0.46 + (bi / barCount) * (span * 0.92);
          const targetArr = bi === 0 || bi === barCount ? gateBrassGeos : gateMainGeos;
          targetArr.push(prepGeoForMerge(barRaw, alongZ ? 0 : bPos, -p.h * 0.5 - 0.03, alongZ ? bPos : 0));
        }
        barRaw.dispose();

        solidMesh = buildMergedStaticMesh(gateMainGeos, mat, false, true)!;
        solidMesh.matrixAutoUpdate = true;
        const brassPart = buildMergedStaticMesh(gateBrassGeos, this.mats.brushedBrass, false, false);
        if (brassPart) solidMesh.add(brassPart);
        holder.add(solidMesh);
      } else {
        const bevel = Math.min(0.16, Math.min(p.w, p.h, p.d) * 0.24);
        const geo = applyBoxProjectedUVs(new RoundedBoxGeometry(p.w, p.h, p.d, 2, bevel), 4.2);
        solidMesh = new THREE.Mesh(geo, mat);
        solidMesh.position.y = -p.h / 2;
        solidMesh.castShadow = p.kind !== 'cracked_glass';
        solidMesh.receiveShadow = true;
        holder.add(solidMesh);

        if (p.kind !== 'cracked_glass' && p.kind !== 'clock_bridge' && p.w >= 3.5 && p.d >= 2.5) {
          const baseBand = new THREE.Mesh(
            new RoundedBoxGeometry(p.w + 0.14, Math.min(0.32, p.h * 0.42), p.d + 0.14, 2, 0.06),
            p.kind === 'mag_block' ? this.mats.brushedBrass : trimMat
          );
          baseBand.position.y = -p.h + Math.min(0.16, p.h * 0.21);
          holder.add(baseBand);
        }
      }

      if (p.kind === 'cracked_glass') {
        const alongZ = p.d > p.w;
        const span = alongZ ? p.d : p.w;
        const brassGeos: THREE.BufferGeometry[] = [];
        const bTop = new THREE.BoxGeometry(p.w + 0.16, 0.24, p.d + 0.16);
        brassGeos.push(prepGeoForMerge(bTop, 0, p.h * 0.5 - 0.12, 0));
        brassGeos.push(prepGeoForMerge(bTop, 0, -p.h * 0.5 + 0.12, 0));
        bTop.dispose();
        const bMid = new THREE.BoxGeometry(p.w + 0.12, 0.14, p.d + 0.12);
        brassGeos.push(prepGeoForMerge(bMid, 0, 0, 0));
        bMid.dispose();
        const bSide = new THREE.BoxGeometry(alongZ ? p.w + 0.16 : 0.26, p.h + 0.04, alongZ ? 0.26 : p.d + 0.16);
        brassGeos.push(prepGeoForMerge(bSide, alongZ ? 0 : -span * 0.5 + 0.1, 0, alongZ ? -span * 0.5 + 0.1 : 0));
        brassGeos.push(prepGeoForMerge(bSide, alongZ ? 0 : span * 0.5 - 0.1, 0, alongZ ? span * 0.5 - 0.1 : 0));
        bSide.dispose();
        const frame = buildMergedStaticMesh(brassGeos, this.mats.brushedBrass);
        if (frame) solidMesh.add(frame);

        const crackGeos: THREE.BufferGeometry[] = [];
        for (const [off, oy, ang, len] of [
          [-span * 0.28, -p.h * 0.22, 0.58, 2.5],
          [span * 0.06, -p.h * 0.14, -0.52, 2.8],
          [span * 0.28, -p.h * 0.2, 0.72, 2.2],
          [-span * 0.22, p.h * 0.22, -0.62, 2.7],
          [span * 0.04, p.h * 0.24, 0.48, 3.0],
          [span * 0.26, p.h * 0.2, -0.7, 2.4],
        ] as const) {
          const raw = alongZ
            ? new THREE.BoxGeometry(p.w + 0.06, 0.075, len)
            : new THREE.BoxGeometry(len, 0.075, p.d + 0.06);
          crackGeos.push(prepGeoForMerge(raw, alongZ ? 0 : off, oy, alongZ ? off : 0, alongZ ? ang : 0, 0, alongZ ? 0 : ang));
          raw.dispose();
        }
        const cracks = buildMergedStaticMesh(
          crackGeos,
          new THREE.MeshBasicMaterial({ color: 0xebfcff, transparent: true, opacity: 0.9 })
        );
        if (cracks) solidMesh.add(cracks);
      }

      if (p.kind === 'wood_slider') {
        const wheelGeos: THREE.BufferGeometry[] = [];
        const wRaw = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 12);
        for (const wx of [-p.w * 0.43, p.w * 0.43]) {
          for (const wz of [-p.d * 0.36, p.d * 0.36]) {
            wheelGeos.push(prepGeoForMerge(wRaw, wx, -p.h * 0.72, wz, 0, 0, Math.PI / 2));
          }
        }
        wRaw.dispose();
        const wheels = buildMergedStaticMesh(wheelGeos, this.mats.brushedBrass);
        if (wheels) holder.add(wheels);
      }

      let ghostMesh: THREE.LineSegments | null = null;
      if (p.kind === 'clock_bridge') {
        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(p.w, p.h, p.d));
        ghostMesh = new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: 0xffcf48, transparent: true, opacity: 0.82 })
        );
        ghostMesh.position.y = -p.h / 2;
        holder.add(ghostMesh);
      }

      holder.position.set(p.x, p.y, p.z);
      this.group.add(holder);
      this.platformEntries.set(p.id, { holder, solidMesh, ghostMesh });
    }
    ringProto.dispose();

    for (const [mat, geos] of staticDecksByMat.entries()) {
      const m = buildMergedStaticMesh(geos, mat, true, true);
      if (m) {
        this.group.add(m);
        this.staticBatches.push(m);
      }
    }
    for (const m of [
      buildMergedStaticMesh(staticTrimGeos, trimMat, true, false),
      buildMergedStaticMesh(staticBrassGeos, this.mats.brushedBrass, false, false),
      buildMergedStaticMesh(staticSnowCapGeos, this.mats.snow, true, false),
    ]) {
      if (m) {
        this.group.add(m);
        this.staticBatches.push(m);
      }
    }

    // 2. Authentic KayKit 3D Switches, Dual-Mode Mechanical Spring Launch Pads & Levers!
    for (const sw of world.switches) {
      const g = new THREE.Group();
      g.position.set(sw.x, sw.y, sw.z);

      if (sw.kind === 'seesaw') {
        // Mechanical Spring Catapult Pair: Red KayKit HammerButton -> Glowing Floor Conduit -> Blue KayKit SpringPad!
        const padOffX = (sw.launchPadX ?? sw.x + 4.8) - sw.x;
        const padOffZ = (sw.launchPadZ ?? sw.z) - sw.z;
        const span = Math.hypot(padOffX, padOffZ) || 4.8;

        const btnHolder = new THREE.Group();
        cloneNamedProp('HammerButton', btnHolder, 1.15);
        g.add(btnHolder);

        const conduitMat = this.mats.gold.clone();
        const conduit = new THREE.Mesh(new RoundedBoxGeometry(span, 0.1, 0.28, 2, 0.04), conduitMat);
        conduit.position.set(padOffX * 0.5, 0.05, padOffZ * 0.5);
        conduit.rotation.y = -Math.atan2(padOffZ, padOffX);
        g.add(conduit);

        const padHolder = new THREE.Group();
        padHolder.position.set(padOffX, 0, padOffZ);
        cloneNamedProp('SpringPad', padHolder, 1.0);
        padHolder.scale.set(1.2, 0.52, 1.2); // Keeps 3D coil spring clearly visible while matching 0.50m step-top!
        padHolder.name = 'SpringPadVisual';
        g.add(padHolder);

        // Animated Floating Upward Launch Rings above the Blue SpringPad!
        const springRings: THREE.Mesh[] = [];
        for (let ri = 0; ri < 2; ri++) {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.68 - ri * 0.14, 0.045, 8, 24),
            new THREE.MeshBasicMaterial({ color: 0x3be8fa, transparent: true, opacity: 0.75 })
          );
          ring.rotation.x = Math.PI / 2;
          ring.position.set(padOffX, 0.45 + ri * 0.35, padOffZ);
          g.add(ring);
          springRings.push(ring);
        }

        this.group.add(g);
        this.switchMeshes.set(sw.id, { group: g, cap: btnHolder, springRings, conduitMat });
      } else if (sw.kind === 'escapement_lever') {
        const leverHolder = new THREE.Group();
        cloneNamedProp('FloorLever', leverHolder, 0.85);
        const haloMat = new THREE.MeshBasicMaterial({
          color: 0xff8a5c,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.75,
        });
        const baseHalo = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.82, 32), haloMat);
        baseHalo.rotation.x = -Math.PI / 2;
        baseHalo.position.y = 0.03;
        baseHalo.name = 'LeverStatusHalo';

        const beaconMat = new THREE.MeshStandardMaterial({
          color: 0xffcf48,
          emissive: 0xff7b38,
          emissiveIntensity: 0.75,
          roughness: 0.25,
        });
        const knobRing = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.042, 12, 24), beaconMat);
        knobRing.rotation.x = Math.PI / 2;
        knobRing.position.set(0, 1.18, 0);
        knobRing.name = 'LeverKnobBeacon';

        g.add(baseHalo, leverHolder);
        leverHolder.userData.knobRing = knobRing;
        this.group.add(g);
        this.switchMeshes.set(sw.id, { group: g, cap: leverHolder });
      } else if (sw.kind === 'nail_target') {
        // Aerial 3D Co-op Star-Bullseye Target (only 星凛's 3D Star-Bolt Nailgun can snipe it!)
        const targetRoot = new THREE.Group();
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, Math.max(0.8, sw.y), 12), this.mats.brushedBrass);
        post.position.y = -sw.y * 0.5;
        g.add(post);

        const outerMat = new THREE.MeshStandardMaterial({
          color: 0x3be8fa,
          emissive: 0x169ec4,
          emissiveIntensity: 0.85,
          roughness: 0.25,
        });
        const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.11, 14, 32), outerMat);
        outerRing.name = 'TargetOuterRing';

        const innerMat = new THREE.MeshStandardMaterial({
          color: 0xff7b9c,
          emissive: 0xd9386a,
          emissiveIntensity: 0.65,
          roughness: 0.3,
        });
        const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.075, 12, 26), innerMat);
        innerRing.name = 'TargetInnerRing';

        const starHolder = new THREE.Group();
        cloneNamedProp('StarCollectible', starHolder, 0.78);
        starHolder.name = 'TargetStarCore';

        targetRoot.add(outerRing, innerRing, starHolder);
        g.add(targetRoot);
        this.group.add(g);
        this.switchMeshes.set(sw.id, { group: g, cap: targetRoot });
      } else if (sw.kind === 'bell_switch') {
        const arch = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.1, 10, 20, Math.PI), this.mats.iron);
        arch.position.y = 1.4;
        const bell = new THREE.Mesh(new THREE.ConeGeometry(0.52, 0.85, 18), this.mats.gold);
        bell.position.y = 1.45;
        g.add(arch, bell);
        this.group.add(g);
        this.switchMeshes.set(sw.id, { group: g, cap: bell });
      } else if (sw.kind === 'hammer_switch' || sw.kind === 'overload_switch') {
        const btnHolder = new THREE.Group();
        cloneNamedProp('HammerButton', btnHolder, 1.15);
        g.add(btnHolder);
        this.group.add(g);
        this.switchMeshes.set(sw.id, { group: g, cap: btnHolder });
      } else {
        // Amethyst Pressure Plate
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(sw.radius * 0.88, sw.radius, 0.14, 24), this.mats.iron);
        rim.position.y = 0.07;
        const btn = new THREE.Mesh(
          new THREE.CylinderGeometry(sw.radius * 0.72, sw.radius * 0.75, 0.18, 24),
          this.mats.amethystGlow.clone()
        );
        btn.position.y = 0.16;
        g.add(rim, btn);
        this.group.add(g);
        this.switchMeshes.set(sw.id, { group: g, cap: btn });
      }

      // Glowing 3D Co-op Conduit Line linking each switch directly to its target gate/bridge!
      if (sw.targetIds.length > 0) {
        const tgt = world.platforms.find((pl) => pl.id === sw.targetIds[0]);
        if (tgt) {
          const pts = [
            new THREE.Vector3(0, sw.kind === 'nail_target' ? -0.15 : 0.09, 0),
            new THREE.Vector3((tgt.x - sw.x) * 0.5, 0.09 - sw.y * 0.5, (tgt.z - sw.z) * 0.5),
            new THREE.Vector3(tgt.x - sw.x, Math.max(0.09, tgt.baseY - tgt.h + 0.25) - sw.y, tgt.z - sw.z),
          ];
          const cLine = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(pts),
            new THREE.LineBasicMaterial({ color: 0xff9a5a, transparent: true, opacity: 0.72 })
          );
          cLine.name = 'CoopSwitchLink';
          g.add(cLine);
        }
      }
    }

    // 3. 3D Hazards
    for (const h of world.hazards) {
      const g = new THREE.Group();
      g.position.set(h.x, h.y, h.z);
      let core: THREE.Object3D;

      if (h.kind === 'sawblade') {
        const blade = new THREE.Mesh(sharedSawGeo, this.mats.iron);
        const span = Math.max(h.w, h.d);
        blade.scale.setScalar(Math.max(0.8, span * 0.5));
        if (h.d > h.w) blade.rotation.y = Math.PI / 2;
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.24, 14), this.mats.dangerRed);
        hub.rotation.x = Math.PI / 2;
        blade.add(hub);
        g.add(blade);
        core = blade;
      } else if (h.kind === 'icicle') {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.45, h.h, 10), this.mats.glass.clone());
        cone.rotation.x = Math.PI;
        g.add(cone);
        core = cone;
      } else {
        const emitter = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.56, 0.56, 2, 0.08), this.mats.iron);
        const beamGeo = new THREE.CylinderGeometry(0.1, 0.1, 1.0, 12);
        beamGeo.translate(0, 0.5, 0);
        beamGeo.rotateZ(-Math.PI / 2);
        const beam = new THREE.Mesh(beamGeo, this.mats.dangerRed.clone());
        g.rotation.y = Math.atan2(-(h.dirZ ?? 0), h.dirX ?? 1);
        g.add(emitter, beam);
        core = beam;
      }

      this.group.add(g);
      this.hazardMeshes.set(h.id, { group: g, core });
    }

    // 4. KayKit 3D Checkpoint Flags (+ Glowing Respawn Beacon Pads!), Golden Stars, Cyan Diamonds & Portal Archways!
    for (const cp of world.checkpoints) {
      const cpGroup = new THREE.Group();
      cpGroup.position.set(cp.x, cp.y, cp.z);

      const flagHolder = new THREE.Group();
      flagHolder.name = 'FlagModel';
      cloneNamedProp('CheckpointFlag', flagHolder, 1.15);

      const padRing = new THREE.Mesh(
        new THREE.RingGeometry(0.68, 0.94, 32),
        new THREE.MeshBasicMaterial({
          color: 0xffcf48,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      );
      padRing.rotation.x = -Math.PI / 2;
      padRing.position.y = 0.055;
      padRing.name = 'CheckpointBeaconRing';

      cpGroup.add(padRing, flagHolder);
      this.group.add(cpGroup);
      this.checkpointFlags.set(cp.id, cpGroup);
    }

    for (const col of world.collectibles) {
      const colHolder = new THREE.Group();
      colHolder.position.set(col.x, col.y, col.z);
      cloneNamedProp(col.kind === 'star_gear' ? 'StarCollectible' : 'DiamondSpark', colHolder, col.kind === 'star_gear' ? 1.15 : 0.9);
      this.group.add(colHolder);
      this.collectibleMeshes.set(col.id, colHolder);
    }

    for (const pt of world.portals) {
      const pg = new THREE.Group();
      pg.position.set(pt.x, pt.y, pt.z);

      const archHolder = new THREE.Group();
      cloneNamedProp(pt.kind === 'exit' ? 'PortalArchway' : 'ArcadeArch', archHolder, pt.kind === 'exit' ? 1.25 : 1.0);
      pg.add(archHolder);

      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(pt.kind === 'exit' ? 1.35 : 0.92, 28),
        new THREE.MeshBasicMaterial({
          color: pt.kind === 'exit' ? 0x45e0a8 : 0xffcf48,
          transparent: true,
          opacity: 0.38,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      disc.position.y = pt.kind === 'exit' ? 1.65 : 1.25;
      disc.name = 'PortalDisc';
      pg.add(disc);

      if (pt.kind === 'exit') {
        const glowRing = new THREE.Mesh(
          new THREE.TorusGeometry(1.42, 0.08, 8, 32),
          new THREE.MeshBasicMaterial({ color: 0xffdf7a, transparent: true, opacity: 0.82 })
        );
        glowRing.position.y = 1.65;
        glowRing.name = 'PortalGlowRing';
        const orbP1 = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 12, 12),
          new THREE.MeshBasicMaterial({ color: 0x4fc3f7 })
        );
        orbP1.visible = false;
        orbP1.name = 'PortalOrbP1';
        const orbP2 = new THREE.Mesh(
          new THREE.SphereGeometry(0.28, 12, 12),
          new THREE.MeshBasicMaterial({ color: 0xff7eb3 })
        );
        orbP2.visible = false;
        orbP2.name = 'PortalOrbP2';
        pg.add(glowRing, orbP1, orbP2);
      }

      this.group.add(pg);
      this.portalGroups.set(pt.id, pg);
    }

    // 5. 3D Mini-Game Props
    if (world.ropeGame) {
      const rGeo = new THREE.CylinderGeometry(0.11, 0.11, 11.5, 12);
      rGeo.rotateZ(Math.PI / 2);
      this.ropeMesh = new THREE.Mesh(rGeo, this.mats.woodSlider);
      this.ropeMesh.position.set(0, 0.85, 0);
      this.ropeKnot = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.1, 10, 18), this.mats.coralGlow);
      this.ropeKnot.position.set(0, 0.85, 0);
      this.group.add(this.ropeMesh, this.ropeKnot);
    }

    if (world.whackGame) {
      for (const h of world.whackGame.holes) {
        const base = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.14, 10, 24), this.mats.brushedBrass);
        base.rotation.x = Math.PI / 2;
        base.position.set(h.x, 0.08, h.z);

        const popGroup = new THREE.Group();
        popGroup.position.set(h.x, 0, h.z);

        const bolt = new THREE.Group();
        cloneNamedProp('DiamondSpark', bolt, 1.15);
        const star = new THREE.Group();
        cloneNamedProp('StarCollectible', star, 1.25);
        const bomb = new THREE.Group();
        cloneNamedProp('HazardBomb', bomb, 1.25);

        popGroup.add(bolt, star, bomb);
        this.group.add(base, popGroup);
        this.whackHoles.push({ base, popGroup, bolt, star, bomb });
      }
    }
  }

  private syncPlatform(p: PlatformState): void {
    const entry = this.platformEntries.get(p.id);
    if (!entry) return;
    entry.holder.visible = p.intact;
    if (!p.intact) return;

    const shakeX = p.shakeTimer > 0 ? (Math.random() - 0.5) * 0.12 : 0;
    entry.holder.position.set(p.x + shakeX, p.y, p.z);

    if (p.kind === 'drawbridge') {
      entry.solidMesh.visible = true;
      if (p.w > p.d) {
        entry.holder.rotation.set(0, 0, -(1 - p.progress) * 1.32);
        entry.solidMesh.scale.set(Math.max(0.2, 0.35 + p.progress * 0.65), 1, 1);
      } else {
        entry.holder.rotation.set((1 - p.progress) * 1.32, 0, 0);
        entry.solidMesh.scale.set(1, 1, Math.max(0.2, 0.35 + p.progress * 0.65));
      }
    } else if (p.kind === 'clock_bridge') {
      entry.solidMesh.visible = p.progress > 0.08;
      entry.solidMesh.scale.set(Math.max(0.15, p.progress), 1, Math.max(0.25, p.progress));
      if (entry.ghostMesh) entry.ghostMesh.visible = p.progress < 0.92;
    }
  }

  private syncBoss(b: BossState, time: number, dt: number): void {
    this.bossGroup.visible = b.state !== 'defeated';
    this.bossNozzle.visible = b.state !== 'defeated';
    if (b.state === 'defeated') {
      this.bossValve.visible = false;
      this.bossHoseGroup.visible = false;
      return;
    }

    this.bossGroup.position.set(b.x, b.y, b.z);
    this.bossGroup.rotation.y = b.yaw;
    if (this.bossFan) {
      this.bossFan.rotation.z += dt * (b.state === 'sucking' ? 22 : b.nozzleJammed ? 0 : 7);
    }

    this.bossVentL.visible = b.phase === 3;
    this.bossVentR.visible = b.phase === 3;
    (this.bossVentL.material as THREE.MeshStandardMaterial).color.setHex(b.ventLJammed ? 0x3be8fa : 0xff5a3d);
    (this.bossVentR.material as THREE.MeshStandardMaterial).color.setHex(b.ventRJammed ? 0x3be8fa : 0xff5a3d);

    this.bossNozzle.position.set(b.nozzleX, b.nozzleY, b.nozzleZ);
    this.bossNozzle.lookAt(b.nozzleX + Math.sin(b.yaw), b.nozzleY - 0.15, b.nozzleZ + Math.cos(b.yaw));

    // Zero-GC Articulated 7-Segment Hose along Quadratic Bezier (0 TubeGeometry allocations per frame!)
    const sx = b.x + Math.sin(b.yaw) * 1.6;
    const sy = b.y + 1.05;
    const sz = b.z + Math.cos(b.yaw) * 1.6;
    const cx = (sx + b.nozzleX) * 0.5;
    const cy = Math.max(sy, b.nozzleY) + 0.65;
    const cz = (sz + b.nozzleZ) * 0.5;
    const ex = b.nozzleX;
    const ey = b.nozzleY;
    const ez = b.nozzleZ;
    this.bossHoseGroup.visible = true;
    const nSegs = this.bossHoseSegs.length;
    for (let i = 0; i < nSegs; i++) {
      const t0 = i / nSegs;
      const t1 = (i + 1) / nSegs;
      const u0 = 1 - t0;
      const u1 = 1 - t1;
      const x0 = u0 * u0 * sx + 2 * u0 * t0 * cx + t0 * t0 * ex;
      const y0 = u0 * u0 * sy + 2 * u0 * t0 * cy + t0 * t0 * ey;
      const z0 = u0 * u0 * sz + 2 * u0 * t0 * cz + t0 * t0 * ez;
      const x1 = u1 * u1 * sx + 2 * u1 * t1 * cx + t1 * t1 * ex;
      const y1 = u1 * u1 * sy + 2 * u1 * t1 * cy + t1 * t1 * ey;
      const z1 = u1 * u1 * sz + 2 * u1 * t1 * cz + t1 * t1 * ez;
      const seg = this.bossHoseSegs[i];
      seg.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
      seg.scale.set(1, 1, Math.max(0.1, Math.hypot(x1 - x0, y1 - y0, z1 - z0) * 1.08));
      seg.lookAt(x1, y1, z1);
    }

    this.bossValve.visible = b.valveExposed;
    if (b.valveExposed) {
      this.bossValve.position.set(b.valveX, b.valveY, b.valveZ);
      this.bossValve.rotation.y = time * 4.5;
      this.bossValve.scale.setScalar(1.0 + Math.sin(time * 12) * 0.16);
    }

    while (this.bossSwGroup.children.length < b.shockwaves.length) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.12, 10, 44), this.mats.coralGlow);
      ring.rotation.x = Math.PI / 2;
      this.bossSwGroup.add(ring);
    }
    this.bossSwGroup.children.forEach((child, idx) => {
      const sw = b.shockwaves[idx];
      if (!sw) {
        child.visible = false;
        return;
      }
      child.visible = true;
      child.position.set(sw.x, sw.y, sw.z);
      child.scale.set(sw.radius, sw.radius, 1);
    });

    while (this.bossProjGroup.children.length < b.projectiles.length) {
      const bombHolder = new THREE.Group();
      cloneNamedProp('HazardBomb', bombHolder, 1.15);
      this.bossProjGroup.add(bombHolder);
    }
    this.bossProjGroup.children.forEach((child, idx) => {
      const pr = b.projectiles[idx];
      if (!pr) {
        child.visible = false;
        return;
      }
      child.visible = true;
      child.position.set(pr.x, pr.y, pr.z);
      child.rotation.y += dt * 5;
    });
  }

  public updateCameraOcclusion(camPos: THREE.Vector3, targetPos: THREE.Vector3): void {
    const abX = targetPos.x - camPos.x;
    const abY = targetPos.y - camPos.y;
    const abZ = targetPos.z - camPos.z;
    const abLenSq = abX * abX + abY * abY + abZ * abZ || 1;
    for (const cpGroup of this.checkpointFlags.values()) {
      const flag = cpGroup.getObjectByName('FlagModel');
      if (!flag) continue;
      const fx = cpGroup.position.x;
      const fy = cpGroup.position.y + 1.2;
      const fz = cpGroup.position.z;
      const dCam = Math.hypot(fx - camPos.x, fy - camPos.y, fz - camPos.z);
      let blocked = dCam < 3.4;
      if (!blocked) {
        const t = ((fx - camPos.x) * abX + (fy - camPos.y) * abY + (fz - camPos.z) * abZ) / abLenSq;
        if (t > 0 && t < 0.95) {
          const px = camPos.x + abX * t;
          const py = camPos.y + abY * t;
          const pz = camPos.z + abZ * t;
          if (Math.hypot(fx - px, fy - py, fz - pz) < 1.15) blocked = true;
        }
      }
      flag.visible = !blocked;
    }
  }

  public resetCameraOcclusion(): void {
    for (const cpGroup of this.checkpointFlags.values()) {
      const flag = cpGroup.getObjectByName('FlagModel');
      if (flag) flag.visible = true;
    }
  }

  public sync(world: WorldState, dt: number): void {
    if (this.builtChapterId !== world.chapterId) {
      this.buildStaticChapter(world);
    }

    for (const p of world.platforms) this.syncPlatform(p);

    for (const sw of world.switches) {
      const entry = this.switchMeshes.get(sw.id);
      if (!entry) continue;
      if (sw.kind === 'seesaw') {
        entry.cap.scale.set(1, 1 - sw.pressDepth * 0.35, 1);
        const padVis = entry.group.getObjectByName('SpringPadVisual');
        if (padVis) {
          const boing = sw.cooldown > 0 ? Math.sin(sw.cooldown * 24) * 0.16 : 0;
          padVis.scale.set(1.2, Math.max(0.3, 0.52 + boing), 1.2);
        }
        if (entry.conduitMat) {
          entry.conduitMat.emissiveIntensity = sw.active ? 1.45 : 0.2;
          entry.conduitMat.color.setHex(sw.active ? 0x3be8fa : 0xd9a84e);
        }
        if (entry.springRings) {
          entry.springRings.forEach((ring, ri) => {
            const phase = ((world.time * (sw.active ? 2.2 : 0.9) + ri * 0.5) % 1);
            ring.position.y = 0.32 + phase * (sw.active ? 1.45 : 0.65);
            ring.scale.setScalar(1 - phase * 0.28);
            const rMat = ring.material as THREE.MeshBasicMaterial;
            rMat.color.setHex(sw.active ? 0xffcf48 : 0x3be8fa);
            rMat.opacity = (1 - phase) * (sw.active ? 0.95 : 0.55);
          });
        }
      } else if (sw.kind === 'escapement_lever') {
        // Keep yellow rectangular base 100% flat on floor; pivot ONLY the child stick (`lever_floor_yellow`) around its drum axle!
        entry.cap.rotation.set(0, 0, 0);
        const stickAngle = THREE.MathUtils.lerp(0.48, -0.52, sw.pressDepth);
        const stick = entry.cap.getObjectByName('lever_floor_yellow');
        const beacon = entry.cap.userData.knobRing as THREE.Mesh | undefined;
        if (stick) {
          stick.rotation.x = stickAngle;
          if (beacon && beacon.parent !== stick) {
            stick.add(beacon);
          }
        }
        const halo = entry.group.getObjectByName('LeverStatusHalo') as THREE.Mesh | undefined;
        if (halo) {
          const hm = halo.material as THREE.MeshBasicMaterial;
          hm.color.setHex(sw.active ? 0x45e0a8 : 0xff8a5c);
          hm.opacity = sw.active ? 0.88 : 0.55 + Math.sin(world.time * 5) * 0.2;
          halo.scale.setScalar(sw.active ? 1.08 : 0.96 + Math.sin(world.time * 5) * 0.05);
        }
        if (beacon) {
          const bm = beacon.material as THREE.MeshStandardMaterial;
          bm.color.setHex(sw.active ? 0x45e0a8 : 0xffcf48);
          bm.emissive.setHex(sw.active ? 0x22c98e : 0xff7b38);
          bm.emissiveIntensity = sw.active ? 1.35 : 0.75;
        }
      } else if (sw.kind === 'nail_target') {
        entry.cap.rotation.z = world.time * (sw.active ? 3.8 : 1.1);
        const star = entry.cap.getObjectByName('TargetStarCore');
        if (star) star.rotation.y = world.time * (sw.active ? 5.2 : 1.8);
        const outer = entry.cap.getObjectByName('TargetOuterRing') as THREE.Mesh | undefined;
        if (outer) {
          const om = outer.material as THREE.MeshStandardMaterial;
          om.color.setHex(sw.active ? 0x45e0a8 : 0x3be8fa);
          om.emissive.setHex(sw.active ? 0x22c98e : 0x169ec4);
          om.emissiveIntensity = sw.active ? 1.4 : 0.85;
        }
        const inner = entry.cap.getObjectByName('TargetInnerRing') as THREE.Mesh | undefined;
        if (inner) {
          const im = inner.material as THREE.MeshStandardMaterial;
          im.color.setHex(sw.active ? 0xffdf5e : 0xff7b9c);
          im.emissive.setHex(sw.active ? 0xf5b025 : 0xd9386a);
        }
      } else if (sw.kind === 'bell_switch') {
        entry.cap.rotation.z = sw.active ? Math.sin(world.time * 16) * 0.28 : 0;
      } else {
        entry.cap.scale.set(1, 1 - sw.pressDepth * 0.35, 1);
      }

      const link = entry.group.getObjectByName('CoopSwitchLink') as THREE.Line | undefined;
      if (link) {
        const lm = link.material as THREE.LineBasicMaterial;
        lm.color.setHex(sw.active ? 0x45e0a8 : 0xff9a5a);
        lm.opacity = sw.active ? 0.92 : 0.45 + Math.sin(world.time * 5) * 0.2;
      }
    }

    for (const h of world.hazards) {
      const entry = this.hazardMeshes.get(h.id);
      if (!entry) continue;
      entry.group.position.set(h.x, h.y, h.z);
      if (h.kind === 'sawblade') {
        entry.core.rotation.z = h.angle;
      } else if (h.kind === 'icicle') {
        entry.group.visible = h.icicleState !== 'broken';
        if (h.icicleState === 'telegraph') {
          entry.group.position.x += Math.sin(world.time * 48) * 0.08;
        }
      } else if (h.kind === 'laser') {
        entry.core.visible = h.active || h.telegraph > 0.2;
        const len = Math.max(0.2, h.beamLen ?? h.maxLen ?? 12);
        entry.core.scale.set(len, h.active ? 1 : 0.35, h.active ? 1 : 0.35);
      }
    }

    for (const cp of world.checkpoints) {
      const cpGroup = this.checkpointFlags.get(cp.id);
      if (!cpGroup) continue;
      const both = cp.activated;
      const onlyP1 = cp.activatedP1 && !cp.activatedP2;
      const onlyP2 = cp.activatedP2 && !cp.activatedP1;
      const anyActive = both || onlyP1 || onlyP2;
      const flag = cpGroup.getObjectByName('FlagModel');
      if (flag) {
        flag.rotation.y = Math.sin(world.time * (both ? 3.0 : anyActive ? 2.4 : 1.6)) * 0.14;
        flag.scale.setScalar(both ? 1.22 : anyActive ? 1.08 : 0.95);
      }
      const ring = cpGroup.getObjectByName('CheckpointBeaconRing') as THREE.Mesh | undefined;
      if (ring) {
        const rm = ring.material as THREE.MeshBasicMaterial;
        const wave = Math.sin(world.time * 2.2) * 0.05;
        if (both) {
          rm.color.setHex(0x45e0a8);
          rm.opacity = 0.85 + wave;
          ring.scale.setScalar(1.08 + wave * 0.4);
        } else if (onlyP1) {
          rm.color.setHex(0x4fc3f7);
          rm.opacity = 0.76 + wave;
          ring.scale.setScalar(1.03);
        } else if (onlyP2) {
          rm.color.setHex(0xff7eb3);
          rm.opacity = 0.76 + wave;
          ring.scale.setScalar(1.03);
        } else {
          rm.color.setHex(0xffcf48);
          rm.opacity = 0.48 + wave * 0.6;
          ring.scale.setScalar(1.0);
        }
      }
    }

    for (const col of world.collectibles) {
      const m = this.collectibleMeshes.get(col.id);
      if (!m) continue;
      m.visible = !col.collected;
      if (!col.collected) {
        m.position.y = col.y + Math.sin(col.bobPhase) * 0.16;
        m.rotation.y = world.time * 2.4;
      }
    }

    const enteredCount = (world.players.p1.portalEntered ? 1 : 0) + (world.players.p2.portalEntered ? 1 : 0);
    for (const pt of world.portals) {
      if (pt.kind !== 'exit') continue;
      const pg = this.portalGroups.get(pt.id);
      if (!pg) continue;
      const disc = pg.getObjectByName('PortalDisc') as THREE.Mesh | undefined;
      if (disc) {
        const dm = disc.material as THREE.MeshBasicMaterial;
        dm.opacity = enteredCount === 0 ? 0.38 : enteredCount === 1 ? 0.62 : 0.88;
      }
      const glow = pg.getObjectByName('PortalGlowRing');
      if (glow) glow.rotation.z += dt * (1.2 + enteredCount * 1.4);
      const orb1 = pg.getObjectByName('PortalOrbP1');
      if (orb1) {
        orb1.visible = world.players.p1.portalEntered;
        if (orb1.visible) {
          orb1.position.set(Math.cos(world.time * 3.0) * 0.65, 1.65 + Math.sin(world.time * 4.0) * 0.35, Math.sin(world.time * 3.0) * 0.35);
        }
      }
      const orb2 = pg.getObjectByName('PortalOrbP2');
      if (orb2) {
        orb2.visible = world.players.p2.portalEntered;
        if (orb2.visible) {
          orb2.position.set(Math.cos(world.time * 3.0 + Math.PI) * 0.65, 1.65 + Math.sin(world.time * 4.0 + Math.PI) * 0.35, Math.sin(world.time * 3.0 + Math.PI) * 0.35);
        }
      }
    }

    // 3D Flying & Embedded Nails
    while (this.nailGroup.children.length < world.nails.length) {
      const ng = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.04, 1.15, 10), this.mats.iron);
      shaft.rotation.x = Math.PI / 2;
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.12, 16), this.mats.cyanGlow);
      head.rotation.x = Math.PI / 2;
      head.position.z = -0.55;
      const stepPad = new THREE.Mesh(new RoundedBoxGeometry(1.35, 0.18, 1.35, 2, 0.05), this.mats.cyanGlow);
      stepPad.position.y = -0.09;
      stepPad.name = 'StepPad';
      ng.add(shaft, head, stepPad);
      this.nailGroup.add(ng);
    }
    this.nailGroup.children.forEach((child, idx) => {
      const n = world.nails[idx];
      if (!n) {
        child.visible = false;
        return;
      }
      child.visible = true;
      child.position.set(n.x, n.y, n.z);
      const pad = child.getObjectByName('StepPad');
      if (pad) pad.visible = n.embedded && !n.stuckBossPart;
    });

    const p1 = world.players.p1;
    const p2 = world.players.p2;
    if (world.abilityKit === 'nail_hammer' && !world.ropeGame && !world.whackGame && !p1.dead) {
      const aim = findNailAim3D(world, p1, true);
      const sx = p1.x;
      const sy = p1.y + 1.05;
      const sz = p1.z;
      const ex = aim.target ? aim.target.x : sx + aim.dir.x * 7.5;
      const ey = aim.target ? aim.target.y : sy + aim.dir.y * 7.5;
      const ez = aim.target ? aim.target.z : sz + aim.dir.z * 7.5;
      this.aimBeamPos.setXYZ(0, sx, sy, sz);
      this.aimBeamPos.setXYZ(1, ex, ey, ez);
      this.aimBeamPos.needsUpdate = true;
      this.aimBeam.visible = true;

      if (aim.target) {
        this.aimReticle.visible = true;
        this.aimReticle.position.set(ex, ey, ez);
        this.scratchV1.set(sx, sy, sz);
        this.aimReticle.lookAt(this.scratchV1);
        this.aimReticle.scale.setScalar(1 + Math.sin(world.time * 10) * 0.14);
      } else {
        this.aimReticle.visible = false;
      }

      const hookNail = findNearestHookableNail3D(world, p2);
      if (hookNail && !p2.hookedNailId) {
        this.grapplePrompt.visible = true;
        this.grapplePrompt.position.set(hookNail.x, hookNail.y, hookNail.z);
        this.grapplePrompt.rotation.y = world.time * 3.5;
        this.grapplePrompt.scale.setScalar(1 + Math.sin(world.time * 9) * 0.15);
      } else {
        this.grapplePrompt.visible = false;
      }
    } else {
      this.aimBeam.visible = false;
      this.aimReticle.visible = false;
      this.grapplePrompt.visible = false;
    }

    if (p2.hookedNailId) {
      const nail = world.nails.find((n) => n.id === p2.hookedNailId);
      if (nail) {
        this.swingRope.visible = true;
        this.swingRopePos.setXYZ(0, p2.x, p2.y + 1.25, p2.z);
        this.swingRopePos.setXYZ(1, nail.x, nail.y, nail.z);
        this.swingRopePos.needsUpdate = true;
      } else {
        this.swingRope.visible = false;
      }
    } else {
      this.swingRope.visible = false;
    }

    if (world.abilityKit === 'magnet' && (p1.magActive || p2.magActive) && !p1.dead && !p2.dead) {
      this.magTether.visible = true;
      const midY = (p1.y + p2.y) * 0.5 + 1.2 + Math.sin(world.time * 18) * 0.25;
      this.magTetherPos.setXYZ(0, p1.x, p1.y + 0.9, p1.z);
      this.magTetherPos.setXYZ(1, (p1.x + p2.x) * 0.5, midY, (p1.z + p2.z) * 0.5);
      this.magTetherPos.setXYZ(2, p2.x, p2.y + 0.9, p2.z);
      this.magTetherPos.needsUpdate = true;
      (this.magTether.material as THREE.LineBasicMaterial).color.setHex(
        p1.polarity === p2.polarity ? 0xff5a6e : 0x45e0a8
      );
    } else {
      this.magTether.visible = false;
    }

    if (world.boss) {
      this.syncBoss(world.boss, world.time, dt);
    } else {
      this.bossGroup.visible = false;
      this.bossNozzle.visible = false;
      this.bossValve.visible = false;
      this.bossHoseGroup.visible = false;
    }

    if (world.ropeGame && this.ropeMesh && this.ropeKnot) {
      const offX = (world.ropeGame.ropePos / 100) * 2.2;
      this.ropeMesh.position.x = offX;
      this.ropeKnot.position.x = offX;
    }

    if (world.whackGame) {
      world.whackGame.holes.forEach((h, i) => {
        const entry = this.whackHoles[i];
        if (!entry) return;
        entry.popGroup.visible = h.kind !== 'empty' && h.pop > 0.02;
        entry.popGroup.scale.set(1, Math.max(0.05, h.pop), 1);
        entry.bolt.visible = h.kind === 'bolt';
        entry.star.visible = h.kind === 'rainbow';
        entry.bomb.visible = h.kind === 'bomb';
        entry.star.rotation.y = world.time * 4;
      });
    }
  }
}
