import * as THREE from 'three';
import { HAMMER_DURATION, clamp, lerpAngle } from '@shared/constants';
import { isPlatformSolid, platformToBox } from '@shared/sim/physics';
import type { AbilityKit, CloneState, PlayerState, Role, WorldState } from '@shared/types';
import { cloneSkinnedCharacter, onGLBReady } from './gltfAssets';

function makeBlobShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(10, 6, 4, 0.72)');
  g.addColorStop(0.55, 'rgba(10, 6, 4, 0.28)');
  g.addColorStop(1, 'rgba(10, 6, 4, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const blobShadowTex = makeBlobShadowTexture();

export interface CharacterRig3D {
  role: Role;
  root: THREE.Group;
  modelHolder: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Map<string, THREE.AnimationAction>;
  activeActionName: string;
  heroNailgun: THREE.Object3D | null;
  heroHammer: THREE.Object3D | null;
  magnetProp: THREE.Group;
  hourglassProp: THREE.Group;
  prismProp: THREE.Mesh;
  magnetRing: THREE.Mesh;
  hammerWave: THREE.Mesh;
  hammerArc: THREE.Mesh;
  bubble: THREE.Mesh;
  shadow: THREE.Mesh;
  renderYaw: number;
}

function buildExtraKitProps(): {
  magnetProp: THREE.Group;
  hourglassProp: THREE.Group;
  prismProp: THREE.Mesh;
} {
  const magnetProp = new THREE.Group();
  const magArch = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.055, 10, 18, Math.PI),
    new THREE.MeshStandardMaterial({ color: 0xdce2ed, roughness: 0.3, metalness: 0.78 })
  );
  magArch.rotation.y = Math.PI / 2;
  const tipN = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.11, 0.18),
    new THREE.MeshStandardMaterial({ color: 0xff3654, emissive: 0xd4193c, emissiveIntensity: 0.7 })
  );
  tipN.position.set(0, 0.18, 0.12);
  const tipS = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.11, 0.18),
    new THREE.MeshStandardMaterial({ color: 0x3598f5, emissive: 0x1664cc, emissiveIntensity: 0.7 })
  );
  tipS.position.set(0, -0.18, 0.12);
  magnetProp.add(magArch, tipN, tipS);
  magnetProp.visible = false;

  const hourglassProp = new THREE.Group();
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffe484,
    emissive: 0xf5b025,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  });
  const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.2, 12), glassMat);
  topCone.rotation.x = Math.PI;
  topCone.position.y = 0.1;
  const botCone = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.2, 12), glassMat);
  botCone.position.y = -0.1;
  hourglassProp.add(topCone, botCone);
  hourglassProp.position.set(0, 0.18, 0.12);
  hourglassProp.visible = false;

  const prismProp = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.18, 0),
    new THREE.MeshStandardMaterial({
      color: 0xd49eff,
      emissive: 0x9945ff,
      emissiveIntensity: 0.95,
      roughness: 0.18,
      metalness: 0.25,
    })
  );
  prismProp.position.set(0, 0.18, 0.14);
  prismProp.visible = false;

  return { magnetProp, hourglassProp, prismProp };
}

function fadeToAction(rig: CharacterRig3D, name: string, duration = 0.14, timeScale = 1.0, once = false): void {
  if (!rig.mixer) return;
  const next = rig.actions.get(name) ?? rig.actions.get('Idle');
  if (!next) return;
  next.timeScale = timeScale;

  if (rig.activeActionName === name) {
    return;
  }

  const prev = rig.actions.get(rig.activeActionName);
  rig.activeActionName = name;

  if (once) {
    next.setLoop(THREE.LoopOnce, 1);
    next.clampWhenFinished = true;
  } else {
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = false;
  }

  next.reset();
  next.play();
  if (prev && prev !== next) {
    prev.crossFadeTo(next, duration, false);
  }
}

export function createCharacterRig(role: Role): CharacterRig3D {
  const isP1 = role === 'p1';
  const root = new THREE.Group();

  // KayKit characters face +Z in local glTF space; rotating Math.PI aligns with simulation's -Z forward (yaw = 0)!
  const modelHolder = new THREE.Group();
  modelHolder.rotation.y = Math.PI;
  root.add(modelHolder);

  // Brief sleek placeholder capsule for the ~80ms before GLB parses
  const placeholder = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.28, 0.85, 8, 14),
    new THREE.MeshStandardMaterial({ color: isP1 ? 0x2ca6bd : 0xe0533c, roughness: 0.5 })
  );
  placeholder.position.y = 0.75;
  modelHolder.add(placeholder);

  const { magnetProp, hourglassProp, prismProp } = buildExtraKitProps();

  const magnetRing = new THREE.Mesh(
    new THREE.RingGeometry(0.66, 0.84, 36),
    new THREE.MeshBasicMaterial({
      color: isP1 ? 0xff3654 : 0x3598f5,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
    })
  );
  magnetRing.rotation.x = -Math.PI / 2;
  magnetRing.position.y = 0.04;
  magnetRing.visible = false;
  root.add(magnetRing);

  // May's Golden Warhammer Shockwave Ring & Overhead Swing Ribbon
  const hammerWave = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 1.05, 36),
    new THREE.MeshBasicMaterial({
      color: 0xffcf48,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.0,
    })
  );
  hammerWave.rotation.x = -Math.PI / 2;
  hammerWave.position.set(0, 0.06, -1.05);
  hammerWave.visible = false;
  root.add(hammerWave);

  const hammerArc = new THREE.Mesh(
    new THREE.TorusGeometry(1.1, 0.08, 10, 24, Math.PI * 0.95),
    new THREE.MeshBasicMaterial({
      color: 0xffe27a,
      transparent: true,
      opacity: 0.0,
    })
  );
  hammerArc.rotation.y = Math.PI / 2;
  hammerArc.position.set(0.15, 0.95, -0.4);
  hammerArc.visible = false;
  root.add(hammerArc);

  const bubble = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 18, 14),
    new THREE.MeshStandardMaterial({
      color: isP1 ? 0x6ef2ff : 0xff9e85,
      roughness: 0.1,
      metalness: 0.15,
      transparent: true,
      opacity: 0.48,
      emissive: isP1 ? 0x1ba8c4 : 0xd94b34,
      emissiveIntensity: 0.4,
    })
  );
  bubble.position.y = 0.9;
  bubble.visible = false;
  root.add(bubble);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.28, 1.28),
    new THREE.MeshBasicMaterial({
      map: blobShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    })
  );
  shadow.rotation.x = -Math.PI / 2;

  const rig: CharacterRig3D = {
    role,
    root,
    modelHolder,
    mixer: null,
    actions: new Map(),
    activeActionName: '',
    heroNailgun: null,
    heroHammer: null,
    magnetProp,
    hourglassProp,
    prismProp,
    magnetRing,
    hammerWave,
    hammerArc,
    bubble,
    shadow,
    renderYaw: 0,
  };

  onGLBReady(isP1 ? 'cody' : 'may', (asset) => {
    const cloned = cloneSkinnedCharacter(asset);
    // KayKit characters are 2.0m tall; 0.84 scale matches our 1.68m physics capsule cleanly!
    cloned.scale.setScalar(0.84);
    modelHolder.clear();
    modelHolder.add(cloned);

    rig.heroNailgun = cloned.getObjectByName('HeroNailgun') ?? null;
    rig.heroHammer = cloned.getObjectByName('HeroHammer') ?? null;

    const handSocket =
      cloned.getObjectByName('handslot.r') ??
      cloned.getObjectByName('handslotr') ??
      rig.heroNailgun?.parent ??
      rig.heroHammer?.parent ??
      cloned;
    handSocket.add(rig.magnetProp, rig.hourglassProp, rig.prismProp);

    const mixer = new THREE.AnimationMixer(cloned);
    rig.mixer = mixer;
    rig.actions.clear();
    for (const clip of asset.animations) {
      rig.actions.set(clip.name, mixer.clipAction(clip));
    }
    fadeToAction(rig, 'Idle', 0.01);
  });

  return rig;
}

function findGroundYBelow(world: WorldState, x: number, y: number, z: number): number {
  let bestY = -20;
  for (const p of world.platforms) {
    if (!isPlatformSolid(p)) continue;
    const b = platformToBox(p);
    if (x >= b.minX - 0.3 && x <= b.maxX + 0.3 && z >= b.minZ - 0.3 && z <= b.maxZ + 0.3) {
      if (b.maxY <= y + 0.25 && b.maxY > bestY) {
        bestY = b.maxY;
      }
    }
  }
  return bestY > -19 ? bestY : y;
}

export function updateCharacterRig(
  rig: CharacterRig3D,
  p: PlayerState,
  world: WorldState,
  dt: number
): void {
  const isP1 = rig.role === 'p1';
  const kit: AbilityKit = world.abilityKit;

  if (p.portalEntered) {
    rig.root.visible = false;
    rig.shadow.visible = false;
    rig.bubble.visible = false;
    return;
  }
  rig.root.visible = true;

  if (p.dead) {
    const cp = p.checkpoint;
    const targetX = cp.x;
    const targetY = cp.y + 1.15;
    const targetZ = cp.z;
    const t = clamp(1 - p.respawnTimer / 1.05, 0, 1);
    const ease = t * t * (3 - 2 * t);
    const bx = p.x + (targetX - p.x) * ease;
    const by = Math.max(targetY, p.y) + Math.sin(t * Math.PI) * 1.35 + Math.sin(world.time * 6) * 0.16;
    const bz = p.z + (targetZ - p.z) * ease;
    rig.root.position.set(bx, by, bz);
    rig.modelHolder.scale.setScalar(0.58);
    rig.bubble.visible = true;
    rig.shadow.visible = false;
    rig.hammerWave.visible = false;
    rig.hammerArc.visible = false;
    if (rig.mixer) rig.mixer.update(dt);
    return;
  }

  rig.bubble.visible = false;
  rig.root.position.set(p.x, p.y, p.z);
  rig.renderYaw = lerpAngle(rig.renderYaw, p.yaw, Math.min(1, 18 * dt));
  rig.root.rotation.y = rig.renderYaw;
  rig.modelHolder.scale.set(p.squashX, p.squashY, p.squashX);

  // Switch held 3D tools cleanly by chapter kit
  if (rig.heroNailgun) rig.heroNailgun.visible = kit === 'nail_hammer';
  if (rig.heroHammer) rig.heroHammer.visible = kit === 'nail_hammer';
  rig.magnetProp.visible = kit === 'magnet';
  rig.hourglassProp.visible = kit === 'time_clone' && isP1;
  rig.prismProp.visible = kit === 'time_clone' && !isP1;
  if (rig.prismProp.visible) rig.prismProp.rotation.y += dt * 3.2;

  if (kit === 'magnet') {
    rig.magnetRing.visible = true;
    const mat = rig.magnetRing.material as THREE.MeshBasicMaterial;
    mat.color.setHex(p.polarity === 'N' ? 0xff3654 : 0x3598f5);
    mat.opacity = p.magActive ? 0.92 : 0.48;
    rig.magnetRing.scale.setScalar(p.magActive ? 1.14 + Math.sin(world.time * 14) * 0.1 : 0.95);
  } else {
    rig.magnetRing.visible = false;
  }

  // Select & blend real KayKit skeletal keyframe animations!
  const hSpeed = Math.hypot(p.vx, p.vz);
  if (!isP1 && p.hammerSwingTimer > 0) {
    fadeToAction(rig, '2H_Melee_Attack_Chop', 0.05, 2.35, true);
  } else if (isP1 && kit === 'nail_hammer' && p.skill1Cooldown > 0.05) {
    fadeToAction(rig, '2H_Ranged_Shoot', 0.05, 1.8, true);
  } else if (p.dashTimer > 0) {
    fadeToAction(rig, 'Dodge_Forward', 0.06, 1.6, true);
  } else if (!p.grounded || p.hookedNailId) {
    fadeToAction(rig, 'Jump_Idle', 0.1, 1.0);
  } else if (hSpeed > 0.75) {
    fadeToAction(rig, 'Running_A', 0.12, clamp(hSpeed / 6.8, 0.7, 1.35));
  } else if (p.rewinding || p.magActive) {
    fadeToAction(rig, 'Spellcasting', 0.14, 1.15);
  } else if (p.emote) {
    fadeToAction(rig, 'Cheer', 0.14, 1.1);
  } else {
    fadeToAction(rig, 'Idle', 0.16, 1.0);
  }

  if (rig.mixer) {
    rig.mixer.update(dt);
  }

  // Giant Golden Warhammer Ground Shockwave Ring + Overhead Swing Trail
  if (!isP1 && p.hammerSwingTimer > 0) {
    const prog = 1 - clamp(p.hammerSwingTimer / HAMMER_DURATION, 0, 1);
    rig.hammerWave.visible = true;
    rig.hammerWave.scale.setScalar(0.45 + prog * 2.35);
    (rig.hammerWave.material as THREE.MeshBasicMaterial).opacity = (1 - prog) * 0.88;

    rig.hammerArc.visible = true;
    rig.hammerArc.rotation.z = prog * 1.4;
    (rig.hammerArc.material as THREE.MeshBasicMaterial).opacity = (1 - prog) * 0.75;
  } else {
    rig.hammerWave.visible = false;
    rig.hammerArc.visible = false;
  }

  // Ground Contact Blob Shadow
  const groundY = findGroundYBelow(world, p.x, p.y, p.z);
  const heightAbove = Math.max(0, p.y - groundY);
  rig.shadow.visible = heightAbove < 9.0;
  rig.shadow.position.set(p.x, groundY + 0.025, p.z);
  const shScale = clamp(1 - heightAbove * 0.11, 0.35, 1.0);
  rig.shadow.scale.setScalar(shScale);
  (rig.shadow.material as THREE.MeshBasicMaterial).opacity = 0.68 * shScale;
}

export function createCloneRig(): THREE.Group {
  const g = new THREE.Group();
  const holoMat = new THREE.MeshStandardMaterial({
    color: 0xd9a6ff,
    emissive: 0x9b4dff,
    emissiveIntensity: 0.95,
    transparent: true,
    opacity: 0.68,
    roughness: 0.18,
  });

  const holder = new THREE.Group();
  holder.rotation.y = Math.PI;
  const fb = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.8, 8, 14), holoMat);
  fb.position.y = 0.75;
  holder.add(fb);
  g.add(holder);

  const shieldRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.62, 0.045, 10, 28),
    new THREE.MeshBasicMaterial({ color: 0xebd1ff, transparent: true, opacity: 0.88 })
  );
  shieldRing.rotation.x = Math.PI / 2;
  shieldRing.position.y = 0.88;
  g.add(shieldRing);

  // Upgrade Clone to May's actual 3D KayKit figure rendered in shimmering holographic amethyst!
  onGLBReady('may', (asset) => {
    const cloned = cloneSkinnedCharacter(asset);
    cloned.scale.setScalar(0.84);
    cloned.traverse((obj) => {
      if (obj.name.startsWith('Icosphere') || obj.name === 'HeroHammer') {
        obj.visible = false;
      } else if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).material = holoMat;
      }
    });
    holder.clear();
    holder.add(cloned);
  });

  g.visible = false;
  return g;
}

export function updateCloneRig(cloneGroup: THREE.Group, clone: CloneState | null, time: number): void {
  if (!clone) {
    cloneGroup.visible = false;
    return;
  }
  cloneGroup.visible = true;
  cloneGroup.position.set(clone.x, clone.y + Math.sin(time * 4.5) * 0.05, clone.z);
  cloneGroup.rotation.y = clone.yaw;
}
