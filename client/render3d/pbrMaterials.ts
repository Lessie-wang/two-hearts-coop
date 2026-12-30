import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SurfaceMaterial } from '@shared/types';

const _mergeMat4 = new THREE.Matrix4();
const _mergePos = new THREE.Vector3();
const _mergeQuat = new THREE.Quaternion();
const _mergeScale = new THREE.Vector3(1, 1, 1);
const _mergeEuler = new THREE.Euler();

export function prepGeoForMerge(
  src: THREE.BufferGeometry,
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  _mergePos.set(px, py, pz);
  _mergeEuler.set(rx, ry, rz);
  _mergeQuat.setFromEuler(_mergeEuler);
  _mergeMat4.compose(_mergePos, _mergeQuat, _mergeScale);
  g.applyMatrix4(_mergeMat4);

  const pos = g.getAttribute('position');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

export function buildMergedStaticMesh(
  geos: THREE.BufferGeometry[],
  material: THREE.Material,
  receiveShadow = false,
  castShadow = false
): THREE.Mesh | null {
  if (geos.length === 0) return null;
  const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  if (geos.length > 1) {
    for (const g of geos) g.dispose();
  }
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, material);
  mesh.receiveShadow = receiveShadow;
  mesh.castShadow = castShadow;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

export interface PBRMaterialBank {
  wood: THREE.MeshStandardMaterial;
  woodTrim: THREE.MeshStandardMaterial;
  woodWall: THREE.MeshStandardMaterial;
  woodSlider: THREE.MeshStandardMaterial;
  snow: THREE.MeshStandardMaterial;
  iceBlock: THREE.MeshStandardMaterial;
  iceTrim: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  brassTrim: THREE.MeshStandardMaterial;
  brushedBrass: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  magN: THREE.MeshStandardMaterial;
  magS: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  dangerRed: THREE.MeshStandardMaterial;
  cyanGlow: THREE.MeshStandardMaterial;
  coralGlow: THREE.MeshStandardMaterial;
  amethystGlow: THREE.MeshStandardMaterial;
  emeraldGlow: THREE.MeshStandardMaterial;
  dispose: () => void;
}

export function applyBoxProjectedUVs(geo: THREE.BufferGeometry, tileUnits = 4.2): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  if (!pos || !norm) return geo;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x / tileUnits;
      uvs[i * 2 + 1] = z / tileUnits;
    } else if (nx >= ny && nx >= nz) {
      uvs[i * 2] = z / tileUnits;
      uvs[i * 2 + 1] = y / tileUnits;
    } else {
      uvs[i * 2] = x / tileUnits;
      uvs[i * 2 + 1] = y / tileUnits;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

function drawHeart(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy + size * 0.72);
  ctx.bezierCurveTo(cx - size * 1.15, cy + size * 0.05, cx - size * 0.95, cy - size * 0.85, cx, cy - size * 0.32);
  ctx.bezierCurveTo(cx + size * 0.95, cy - size * 0.85, cx + size * 1.15, cy + size * 0.05, cx, cy + size * 0.72);
  ctx.fill();
  ctx.restore();
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, rOut: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  const rIn = rOut * 0.48;
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? rOut : rIn;
    if (i === 0) ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    else ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPawOrClover(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  // Cute cat-paw cushion motif!
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.2, r * 0.52, r * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [ox, oy] of [
    [-r * 0.48, -r * 0.28],
    [-r * 0.16, -r * 0.52],
    [r * 0.16, -r * 0.52],
    [r * 0.48, -r * 0.28],
  ]) {
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Cute Nintendo / Kirby / Yoshi-style Pastel Toy-Playmat & Cream-Biscuit Floor Tiles!
 */
function makeCutePlaymatSet(maxAniso: number): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const S = 512;
  const half = S / 2;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  // Warm biscuit grout base
  ctx.fillStyle = '#e3b596';
  ctx.fillRect(0, 0, S, S);

  const tiles = [
    { gx: 0, gy: 0, bg: '#fff3de', border: '#f5d5b0', kind: 'heart', motifCol: '#ff96b0' },
    { gx: 1, gy: 0, bg: '#ffe1cf', border: '#f7bfa3', kind: 'paw', motifCol: '#f59e84' },
    { gx: 0, gy: 1, bg: '#def7ee', border: '#ade3cf', kind: 'paw', motifCol: '#73cfb0' },
    { gx: 1, gy: 1, bg: '#fff4d6', border: '#f5d798', kind: 'star', motifCol: '#72c5f2' },
  ] as const;

  for (const t of tiles) {
    const x = t.gx * half + 10;
    const y = t.gy * half + 10;
    const w = half - 20;
    const h = half - 20;

    // Plump rounded cushion tile
    ctx.fillStyle = t.bg;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 34);
    ctx.fill();

    ctx.strokeStyle = t.border;
    ctx.lineWidth = 6;
    ctx.stroke();

    // Cute white quilted stitch inner border
    ctx.save();
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(x + 14, y + 14, w - 28, h - 28, 24);
    ctx.stroke();
    ctx.restore();

    const cx = x + w / 2;
    const cy = y + h / 2;
    if (t.kind === 'heart') {
      drawHeart(ctx, cx, cy, 34, t.motifCol);
    } else if (t.kind === 'star') {
      drawStar(ctx, cx, cy, 36, t.motifCol);
    } else {
      drawPawOrClover(ctx, cx, cy, 34, t.motifCol);
    }
  }

  // Soft pillow-bevel normal map around each rounded square playmat tile
  const nc = document.createElement('canvas');
  nc.width = S;
  nc.height = S;
  const nctx = nc.getContext('2d')!;
  nctx.fillStyle = 'rgb(128,128,255)';
  nctx.fillRect(0, 0, S, S);
  for (let gx = 0; gx < 2; gx++) {
    for (let gy = 0; gy < 2; gy++) {
      const x = gx * half + 10;
      const y = gy * half + 10;
      const w = half - 20;
      const h = half - 20;
      nctx.strokeStyle = 'rgb(128,172,245)';
      nctx.lineWidth = 8;
      nctx.beginPath();
      nctx.roundRect(x, y, w, h, 34);
      nctx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const normalMap = new THREE.CanvasTexture(nc);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.anisotropy = maxAniso;

  return { map, normalMap };
}

function makeCuteMacaronClockTile(maxAniso: number): THREE.CanvasTexture {
  const S = 512;
  const half = S / 2;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#c9937e';
  ctx.fillRect(0, 0, S, S);

  const palettes = [
    ['#ffebb3', '#f2c86d', 'star', '#f095b0'],
    ['#ffe0eb', '#f2b6cc', 'heart', '#f5bf5b'],
    ['#ffe0eb', '#f2b6cc', 'heart', '#f5bf5b'],
    ['#ffebb3', '#f2c86d', 'star', '#80c9f2'],
  ] as const;

  for (let i = 0; i < 4; i++) {
    const gx = i % 2;
    const gy = Math.floor(i / 2);
    const [bg, border, motif, mcol] = palettes[i];
    const x = gx * half + 10;
    const y = gy * half + 10;
    const w = half - 20;
    const h = half - 20;

    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 32);
    ctx.fill();

    ctx.strokeStyle = border;
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.save();
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(x + 14, y + 14, w - 28, h - 28, 22);
    ctx.stroke();
    ctx.restore();

    if (motif === 'heart') drawHeart(ctx, x + w / 2, y + h / 2, 30, mcol);
    else drawStar(ctx, x + w / 2, y + h / 2, 34, mcol);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function makeCuteCandySnowIce(maxAniso: number): THREE.CanvasTexture {
  const S = 512;
  const half = S / 2;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#a8d6f5';
  ctx.fillRect(0, 0, S, S);

  const tiles = [
    { gx: 0, gy: 0, bg: '#d6f0ff', motif: 'star', col: '#ffffff' },
    { gx: 1, gy: 0, bg: '#ffe6f2', motif: 'heart', col: '#ff9ec2' },
    { gx: 0, gy: 1, bg: '#ffe6f2', motif: 'heart', col: '#ff9ec2' },
    { gx: 1, gy: 1, bg: '#d6f0ff', motif: 'star', col: '#ffffff' },
  ] as const;

  for (const t of tiles) {
    const x = t.gx * half + 10;
    const y = t.gy * half + 10;
    const w = half - 20;
    const h = half - 20;
    ctx.fillStyle = t.bg;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 32);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 4;
    ctx.stroke();

    if (t.motif === 'heart') drawHeart(ctx, x + w / 2, y + h / 2, 28, t.col);
    else drawStar(ctx, x + w / 2, y + h / 2, 32, t.col);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createPBRMaterialBank(maxAnisotropy: number): PBRMaterialBank {
  const playmat = makeCutePlaymatSet(maxAnisotropy);
  const clockTex = makeCuteMacaronClockTile(maxAnisotropy);
  const iceTex = makeCuteCandySnowIce(maxAnisotropy);

  const bank: PBRMaterialBank = {
    wood: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: playmat.map,
      normalMap: playmat.normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.56,
      metalness: 0.02,
    }),
    woodTrim: new THREE.MeshStandardMaterial({
      color: 0xc27b61,
      roughness: 0.5,
      metalness: 0.04,
    }),
    woodWall: new THREE.MeshStandardMaterial({
      color: 0xffd9a8,
      map: playmat.map,
      roughness: 0.48,
      metalness: 0.04,
      emissive: new THREE.Color('#522b18'),
      emissiveIntensity: 0.14,
    }),
    woodSlider: new THREE.MeshStandardMaterial({
      color: 0xffe4ad,
      map: playmat.map,
      roughness: 0.44,
      metalness: 0.08,
    }),
    snow: new THREE.MeshStandardMaterial({
      color: 0xfff8fc,
      map: iceTex,
      roughness: 0.72,
      metalness: 0.02,
    }),
    iceBlock: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: iceTex,
      roughness: 0.3,
      metalness: 0.05,
    }),
    iceTrim: new THREE.MeshStandardMaterial({
      color: 0x7cb5e8,
      roughness: 0.36,
      metalness: 0.1,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: clockTex,
      roughness: 0.4,
      metalness: 0.32,
    }),
    brassTrim: new THREE.MeshStandardMaterial({
      color: 0x9c5a73,
      roughness: 0.45,
      metalness: 0.3,
    }),
    brushedBrass: new THREE.MeshStandardMaterial({
      color: 0xf7c965,
      roughness: 0.28,
      metalness: 0.72,
    }),
    iron: new THREE.MeshStandardMaterial({
      color: 0x5d6882,
      roughness: 0.38,
      metalness: 0.62,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xc2f3ff,
      roughness: 0.08,
      metalness: 0.16,
      transparent: true,
      opacity: 0.54,
      emissive: new THREE.Color('#39b8e6'),
      emissiveIntensity: 0.28,
    }),
    magN: new THREE.MeshStandardMaterial({
      color: 0xff5277,
      roughness: 0.3,
      metalness: 0.38,
      emissive: new THREE.Color('#c22147'),
      emissiveIntensity: 0.35,
    }),
    magS: new THREE.MeshStandardMaterial({
      color: 0x45a6ff,
      roughness: 0.3,
      metalness: 0.38,
      emissive: new THREE.Color('#1862c4'),
      emissiveIntensity: 0.35,
    }),
    gold: new THREE.MeshStandardMaterial({
      color: 0xffd459,
      roughness: 0.24,
      metalness: 0.75,
      emissive: new THREE.Color('#a36c12'),
      emissiveIntensity: 0.38,
    }),
    dangerRed: new THREE.MeshStandardMaterial({
      color: 0xff4268,
      roughness: 0.25,
      metalness: 0.18,
      emissive: new THREE.Color('#ff1f4b'),
      emissiveIntensity: 1.05,
    }),
    cyanGlow: new THREE.MeshStandardMaterial({
      color: 0x47edff,
      roughness: 0.22,
      metalness: 0.22,
      emissive: new THREE.Color('#19c3d6'),
      emissiveIntensity: 0.85,
    }),
    coralGlow: new THREE.MeshStandardMaterial({
      color: 0xff6188,
      roughness: 0.3,
      metalness: 0.15,
      emissive: new THREE.Color('#d6315b'),
      emissiveIntensity: 0.48,
    }),
    amethystGlow: new THREE.MeshStandardMaterial({
      color: 0xc996ff,
      roughness: 0.24,
      metalness: 0.22,
      emissive: new THREE.Color('#954dff'),
      emissiveIntensity: 0.78,
    }),
    emeraldGlow: new THREE.MeshStandardMaterial({
      color: 0x4ce6b0,
      roughness: 0.25,
      metalness: 0.16,
      emissive: new THREE.Color('#18a374'),
      emissiveIntensity: 0.65,
    }),
    dispose: () => {
      playmat.map.dispose();
      playmat.normalMap.dispose();
      clockTex.dispose();
      iceTex.dispose();
      Object.values(bank).forEach((v) => {
        if (v instanceof THREE.Material) v.dispose();
      });
    },
  };

  return bank;
}

export function pickPlatformMaterial(
  mats: PBRMaterialBank,
  kind: string,
  material: SurfaceMaterial | undefined,
  polarity?: 'N' | 'S'
): THREE.MeshStandardMaterial {
  if (kind === 'wood_wall' || kind === 'boss_board') return mats.woodWall;
  if (kind === 'wood_slider') return mats.woodSlider;
  if (kind === 'mag_block' || kind === 'mag_gate') return polarity === 'S' ? mats.magS : mats.magN;
  if (kind === 'clock_bridge' || kind === 'clock_lift') return mats.brass;
  if (material === 'snow') return mats.iceBlock;
  if (material === 'brass') return mats.brass;
  if (material === 'iron' || material === 'stone') return mats.iron;
  return mats.wood;
}
