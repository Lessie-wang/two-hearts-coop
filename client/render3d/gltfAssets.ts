import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export type GLBKey = 'cody' | 'may' | 'boss_vacuum' | 'props';

export type PropName =
  | 'SpringPad'
  | 'HammerButton'
  | 'FloorLever'
  | 'PortalArchway'
  | 'ArcadeArch'
  | 'StarCollectible'
  | 'DiamondSpark'
  | 'CuteHeart'
  | 'CheckpointFlag'
  | 'HazardBomb'
  | 'PaddedRailing'
  | 'PlatformBracing'
  | 'ToolboxProp'
  | 'WorkTable'
  | 'ToolShelf'
  | 'WoodBarrel'
  | 'SnowPineTree'
  | 'SnowRock'
  | 'AlpineChalet'
  | 'SpokedClockGear';

export interface LoadedGLB {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

const GLB_URLS: Record<GLBKey, string> = {
  cody: '/models/cody.glb',
  may: '/models/may.glb',
  boss_vacuum: '/models/boss_vacuum.glb',
  props: '/models/props.glb',
};

const cache = new Map<GLBKey, LoadedGLB>();
const propProtoCache = new Map<PropName, THREE.Group>();
const plushMatCache = new WeakMap<THREE.Material, THREE.Material>();
const listeners = new Map<GLBKey, Array<(asset: LoadedGLB) => void>>();
let started = false;
let cachedPlushBump: THREE.CanvasTexture | null = null;

function getPlushBumpTexture(): THREE.CanvasTexture {
  if (cachedPlushBump) return cachedPlushBump;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const d = img.data;
  // Soft seamless terry-cloth / sherpa fleece noise for tactile fuzzy grain
  let seed = 42197;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const grid = new Float32Array(S * S);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  for (let y = 0; y < S; y++) {
    const ym = (y - 1 + S) % S;
    const yp = (y + 1) % S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S;
      const xp = (x + 1) % S;
      const blur =
        grid[y * S + x] * 0.4 +
        (grid[y * S + xm] + grid[y * S + xp] + grid[ym * S + x] + grid[yp * S + x]) * 0.12 +
        (grid[ym * S + xm] + grid[ym * S + xp] + grid[yp * S + xm] + grid[yp * S + xp]) * 0.03;
      const tuft = Math.sin(x * 0.78 + y * 0.42) * 0.08 + Math.cos(y * 0.85 - x * 0.31) * 0.08;
      const v = Math.max(0, Math.min(255, Math.round((blur + tuft) * 255)));
      const idx = (y * S + x) * 4;
      d[idx] = d[idx + 1] = d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 7);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  cachedPlushBump = tex;
  return tex;
}

function upgradeMaterialIfPlush(mat: THREE.Material): THREE.Material {
  const existing = plushMatCache.get(mat);
  if (existing) return existing;
  const std = mat as THREE.MeshStandardMaterial;
  if (!std || !std.isMeshStandardMaterial) return mat;

  const nm = std.name || '';
  if (std.map) {
    std.map.colorSpace = THREE.SRGBColorSpace;
    std.map.anisotropy = 2;
  }

  if (nm.startsWith('Plush_')) {
    const sheenColor = std.color.clone().lerp(new THREE.Color(0xffffff), 0.36);
    const plush = new THREE.MeshPhysicalMaterial({
      name: nm,
      color: std.color.clone(),
      map: std.map ?? null,
      emissive: std.emissive.clone(),
      emissiveIntensity: std.emissiveIntensity,
      roughness: 0.92,
      metalness: 0.0,
      sheen: 0.95,
      sheenRoughness: 0.72,
      sheenColor,
      bumpMap: getPlushBumpTexture(),
      bumpScale: 0.030,
    });
    plushMatCache.set(mat, plush);
    return plush;
  }

  if (nm.startsWith('SkinSoft') || nm.startsWith('HairSoft')) {
    const sheenColor = std.color.clone().lerp(new THREE.Color(0xffffff), 0.55);
    const soft = new THREE.MeshPhysicalMaterial({
      name: nm,
      color: std.color.clone(),
      map: std.map ?? null,
      emissive: std.emissive.clone(),
      emissiveIntensity: std.emissiveIntensity,
      roughness: 0.74,
      metalness: 0.0,
      sheen: 0.42,
      sheenRoughness: 0.85,
      sheenColor,
    });
    plushMatCache.set(mat, soft);
    return soft;
  }

  if (nm.startsWith('EyeBean') || nm.startsWith('EyeShine')) {
    std.roughness = 0.06;
    std.metalness = 0.05;
    plushMatCache.set(mat, std);
    return std;
  }

  if (std.metalness < 0.2) {
    std.roughness = Math.min(std.roughness, 0.54);
  }
  plushMatCache.set(mat, std);
  return std;
}

export function polishGLBMaterials(root: THREE.Object3D, castShadow = true, receiveShadow = true): void {
  root.traverse((obj) => {
    if (obj.name.startsWith('Icosphere')) {
      obj.visible = false;
      return;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const m = obj as THREE.Mesh;
      m.castShadow = castShadow;
      m.receiveShadow = receiveShadow;
      if (Array.isArray(m.material)) {
        m.material = m.material.map(upgradeMaterialIfPlush);
      } else if (m.material) {
        m.material = upgradeMaterialIfPlush(m.material);
      }
    }
  });
}

export function preloadAllGLBs(): void {
  if (started) return;
  started = true;
  const loader = new GLTFLoader();

  (Object.keys(GLB_URLS) as GLBKey[]).forEach((key) => {
    loader.load(
      GLB_URLS[key],
      (gltf) => {
        const casts = key !== 'props';
        polishGLBMaterials(gltf.scene, casts, casts);
        const entry: LoadedGLB = {
          scene: gltf.scene,
          animations: gltf.animations || [],
        };
        cache.set(key, entry);
        const cbs = listeners.get(key);
        if (cbs) {
          cbs.forEach((fn) => fn(entry));
          listeners.delete(key);
        }
      },
      undefined,
      () => {
        // Fallback procedural meshes stay active if offline
      }
    );
  });
}

export function onGLBReady(key: GLBKey, cb: (asset: LoadedGLB) => void): void {
  preloadAllGLBs();
  const existing = cache.get(key);
  if (existing) {
    cb(existing);
    return;
  }
  const list = listeners.get(key) ?? [];
  list.push(cb);
  listeners.set(key, list);
}

export function cloneSkinnedCharacter(asset: LoadedGLB): THREE.Object3D {
  const cloned = SkeletonUtils.clone(asset.scene);
  polishGLBMaterials(cloned);
  return cloned;
}

export function cloneNamedProp(name: PropName, targetHolder: THREE.Group, targetScale = 1.0): void {
  onGLBReady('props', (asset) => {
    let proto = propProtoCache.get(name);
    if (!proto) {
      const found = asset.scene.getObjectByName(name);
      if (!found) return;
      const centered = found.clone(true);
      centered.position.set(0, 0, 0);
      centered.scale.setScalar(1);
      centered.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(centered);
      if (!box.isEmpty()) {
        const center = new THREE.Vector3();
        box.getCenter(center);
        const yBase = name === 'SpokedClockGear' ? center.y : box.min.y;
        centered.position.set(-center.x, -yBase, -center.z);
      }
      polishGLBMaterials(centered, false, false);
      proto = new THREE.Group();
      proto.add(centered);
      propProtoCache.set(name, proto);
    }
    const inst = proto.clone(true);
    inst.scale.setScalar(targetScale);
    targetHolder.clear();
    targetHolder.add(inst);
  });
}
