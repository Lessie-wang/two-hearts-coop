import * as THREE from 'three';
import type { ChapterTheme } from '@shared/types';
import { cloneNamedProp } from './gltfAssets';
import { buildMergedStaticMesh, prepGeoForMerge, type PBRMaterialBank } from './pbrMaterials';

export interface DioramaEnvironment {
  group: THREE.Group;
  skyDome: THREE.Mesh;
  animatedGears: Array<{ obj: THREE.Object3D; speed: number }>;
  swayingBulbs: Array<{ group: THREE.Group; phase: number }>;
  auroraMesh: THREE.Mesh | null;
  auroraMesh2: THREE.Mesh | null;
  snowParticles: THREE.Points | null;
  ambientMotes: THREE.Points | null;
  pendulum: THREE.Group | null;
}

const SKY_PALETTES: Record<ChapterTheme, { bottom: string; horizon: string; top: string }> = {
  shed: { bottom: '#4a2e1b', horizon: '#e8b478', top: '#fff1cf' },
  snowglobe: { bottom: '#cbe6fa', horizon: '#e8f6ff', top: '#5aa6e8' },
  clockwork: { bottom: '#2b1924', horizon: '#b87b42', top: '#4a2b42' },
  boss: { bottom: '#261928', horizon: '#7a4854', top: '#2e2038' },
};

function createSkyDome(theme: ChapterTheme): THREE.Mesh {
  const pal = SKY_PALETTES[theme];
  const cBot = new THREE.Color(pal.bottom);
  const cHor = new THREE.Color(pal.horizon);
  const cTop = new THREE.Color(pal.top);

  const geo = new THREE.SphereGeometry(170, 32, 20);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const ny = pos.getY(i) / 170;
    if (ny < 0) {
      tmp.copy(cHor).lerp(cBot, Math.min(1, -ny * 1.7));
    } else {
      tmp.copy(cHor).lerp(cTop, Math.pow(ny, 0.65));
    }
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

  return new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    })
  );
}

function makeSunbeamMaterial(hex: number, opacity = 0.13): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function buildDioramaEnvironment(theme: ChapterTheme, mats: PBRMaterialBank): DioramaEnvironment {
  const group = new THREE.Group();
  const animatedGears: Array<{ obj: THREE.Object3D; speed: number }> = [];
  const swayingBulbs: Array<{ group: THREE.Group; phase: number }> = [];
  let auroraMesh: THREE.Mesh | null = null;
  let auroraMesh2: THREE.Mesh | null = null;
  let snowParticles: THREE.Points | null = null;
  let ambientMotes: THREE.Points | null = null;
  let pendulum: THREE.Group | null = null;

  const skyDome = createSkyDome(theme);
  group.add(skyDome);

  if (theme === 'shed') {
    // Soaring 360-deg Multi-Story Sunlit Grand Workshop Atrium — Merged by Material into 5 Draw Calls!
    const wallPlaster = new THREE.MeshStandardMaterial({ color: 0xf4e2c9, roughness: 0.85 });
    const wainscotMat = new THREE.MeshStandardMaterial({ color: 0x875330, roughness: 0.72 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x5c3922, roughness: 0.88 });
    const windowGlow = new THREE.MeshBasicMaterial({ color: 0xfff6d6 });
    const sunbeamMat = makeSunbeamMaterial(0xffe6a3, 0.11);

    const roomFloor = new THREE.Mesh(new THREE.PlaneGeometry(66, 66), floorMat);
    roomFloor.rotation.x = -Math.PI / 2;
    roomFloor.position.set(0, -7.2, 0);
    roomFloor.matrixAutoUpdate = false;
    roomFloor.updateMatrix();
    group.add(roomFloor);

    const plasterGeos: THREE.BufferGeometry[] = [];
    const wainscotGeos: THREE.BufferGeometry[] = [];
    const trimGeos: THREE.BufferGeometry[] = [];
    const winGeos: THREE.BufferGeometry[] = [];
    const beamGeos: THREE.BufferGeometry[] = [];
    const shelfGeos: THREE.BufferGeometry[] = [];

    const ewWallBox = new THREE.BoxGeometry(1.2, 36, 56);
    const ewWainBox = new THREE.BoxGeometry(1.5, 7.5, 56);
    const nsWallBox = new THREE.BoxGeometry(56, 36, 1.2);
    const nsWainBox = new THREE.BoxGeometry(56, 7.5, 1.5);
    for (const side of [-1, 1]) {
      plasterGeos.push(prepGeoForMerge(ewWallBox, side * 26.5, 10.5, 0));
      wainscotGeos.push(prepGeoForMerge(ewWainBox, side * 26.2, -3.5, 0));
      plasterGeos.push(prepGeoForMerge(nsWallBox, 0, 10.5, side * 26.5));
      wainscotGeos.push(prepGeoForMerge(nsWainBox, 0, -3.5, side * 26.2));
    }
    ewWallBox.dispose();
    ewWainBox.dispose();
    nsWallBox.dispose();
    nsWainBox.dispose();

    const trussBox = new THREE.BoxGeometry(53, 1.0, 1.0);
    const winBox = new THREE.BoxGeometry(0.3, 5.4, 5.0);
    const frameHBox = new THREE.BoxGeometry(0.45, 0.25, 5.2);
    const frameVBox = new THREE.BoxGeometry(0.45, 5.6, 0.25);
    const shaftPlane = new THREE.PlaneGeometry(22, 6.2);
    const shelfBox = new THREE.BoxGeometry(4.6, 1.0, 7.2);
    const toyBlockGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5);
    const toySpoolGeo = new THREE.CylinderGeometry(0.85, 0.85, 1.6, 12);
    const toyCoralGeos: THREE.BufferGeometry[] = [];
    const toyTealGeos: THREE.BufferGeometry[] = [];
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xffc864, emissiveIntensity: 1.8 });
    const propCycle = ['WorkTable', 'ToolShelf', 'ToolboxProp', 'WoodBarrel'] as const;

    for (let i = 0; i < 5; i++) {
      const coord = -18 + i * 9;
      trimGeos.push(prepGeoForMerge(trussBox, 0, 26.5, coord));

      for (const winY of [6.5, 17.5]) {
        if ((i + Math.round(winY)) % 2 === 0) {
          winGeos.push(prepGeoForMerge(winBox, 25.7, winY, coord));
          trimGeos.push(prepGeoForMerge(frameHBox, 25.65, winY, coord));
          trimGeos.push(prepGeoForMerge(frameVBox, 25.65, winY, coord));
          beamGeos.push(prepGeoForMerge(shaftPlane, 14.5, winY - 3.2, coord, 0, 0, -0.42));
        }
      }

      if (i % 2 === 0) {
        for (const side of [-1, 1]) {
          shelfGeos.push(prepGeoForMerge(shelfBox, side * 23.4, -3.5, coord));
          // Upper-level workshop shelves (Y=7.5m & Y=15.0m) + colorful oversized toy blocks/spools!
          shelfGeos.push(prepGeoForMerge(shelfBox, side * 23.6, 7.5, coord));
          shelfGeos.push(prepGeoForMerge(shelfBox, side * 23.6, 15.0, coord));
          toyCoralGeos.push(prepGeoForMerge(toyBlockGeo, side * 23.4, 8.75, coord - 1.5, 0, 0.25 * side, 0));
          toyTealGeos.push(prepGeoForMerge(toySpoolGeo, side * 23.4, 8.8, coord + 1.6));
          toyTealGeos.push(prepGeoForMerge(toyBlockGeo, side * 23.4, 16.25, coord + 1.2, 0, -0.3 * side, 0));
          toyCoralGeos.push(prepGeoForMerge(toySpoolGeo, side * 23.4, 16.3, coord - 1.6));

          const propHolder = new THREE.Group();
          propHolder.position.set(side * 23.2, -2.95, coord);
          propHolder.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
          cloneNamedProp(propCycle[(i + (side === 1 ? 2 : 0)) % propCycle.length], propHolder, 1.55);
          group.add(propHolder);
        }

        const bulbGroup = new THREE.Group();
        bulbGroup.position.set((i % 4 === 0 ? -1 : 1) * 7.5, 26.2, coord);
        const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 5.2, 6), mats.woodTrim);
        cord.position.y = -2.6;
        const shade = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.46, 12), mats.iron);
        shade.position.y = -5.15;
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 10), bulbMat);
        bulb.position.y = -5.4;
        bulbGroup.add(cord, shade, bulb);
        group.add(bulbGroup);
        swayingBulbs.push({ group: bulbGroup, phase: i * 1.1 });
      }
    }
    trussBox.dispose();
    winBox.dispose();
    frameHBox.dispose();
    frameVBox.dispose();
    shaftPlane.dispose();
    shelfBox.dispose();
    toyBlockGeo.dispose();
    toySpoolGeo.dispose();

    const toyCoralMat = new THREE.MeshStandardMaterial({ color: 0xff8a75, roughness: 0.6 });
    const toyTealMat = new THREE.MeshStandardMaterial({ color: 0x5ccfd9, roughness: 0.6 });
    for (const m of [
      buildMergedStaticMesh(plasterGeos, wallPlaster),
      buildMergedStaticMesh(wainscotGeos, wainscotMat),
      buildMergedStaticMesh(trimGeos, mats.woodTrim),
      buildMergedStaticMesh(winGeos, windowGlow),
      buildMergedStaticMesh(beamGeos, sunbeamMat),
      buildMergedStaticMesh(shelfGeos, mats.wood),
      buildMergedStaticMesh(toyCoralGeos, toyCoralMat),
      buildMergedStaticMesh(toyTealGeos, toyTealMat),
    ]) {
      if (m) group.add(m);
    }

    // Soft rising sunlit dust motes
    const moteCount = 96;
    const mPos = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      mPos[i * 3] = (Math.random() - 0.5) * 44;
      mPos[i * 3 + 1] = Math.random() * 24 - 2;
      mPos[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    const mGeo = new THREE.BufferGeometry();
    mGeo.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
    ambientMotes = new THREE.Points(
      mGeo,
      new THREE.PointsMaterial({ color: 0xffe9a6, size: 0.22, transparent: true, opacity: 0.72, depthWrite: false })
    );
    group.add(ambientMotes);
  } else if (theme === 'snowglobe') {
    const snowGeos: THREE.BufferGeometry[] = [
      prepGeoForMerge(new THREE.CircleGeometry(78, 32), 0, -5.8, 0, -Math.PI / 2, 0, 0),
    ];

    const domeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(72, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.62),
      new THREE.MeshBasicMaterial({
        color: 0xd9f2ff,
        transparent: true,
        opacity: 0.13,
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    domeMesh.position.set(0, -8, 0);
    domeMesh.matrixAutoUpdate = false;
    domeMesh.updateMatrix();
    group.add(domeMesh);

    auroraMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(52, 58, 16, 24, 1, true, 0, Math.PI * 1.6),
      new THREE.MeshBasicMaterial({
        color: 0x54f5c8,
        transparent: true,
        opacity: 0.26,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    auroraMesh.position.set(0, 27, 0);
    group.add(auroraMesh);

    auroraMesh2 = new THREE.Mesh(
      new THREE.CylinderGeometry(46, 52, 12, 24, 1, true, 1.2, Math.PI * 1.4),
      new THREE.MeshBasicMaterial({
        color: 0x7c9eff,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    auroraMesh2.position.set(0, 32, 0);
    group.add(auroraMesh2);

    const hillProto = new THREE.CylinderGeometry(5.0, 7.8, 5.6, 12);
    const spireProto = new THREE.ConeGeometry(1.9, 13.5, 6);
    const iceSpireGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const rad = 25.5 + (i % 2) * 2.5;
      const hx = Math.cos(ang) * rad;
      const hz = Math.sin(ang) * rad;
      const yBase = (i % 3) * 2.2 - 1.0;

      snowGeos.push(prepGeoForMerge(hillProto, hx, yBase - 2.8, hz));
      const sang = ang + Math.PI / 8;
      iceSpireGeos.push(
        prepGeoForMerge(spireProto, Math.cos(sang) * 29.0, 4.5 + (i % 2) * 2.0, Math.sin(sang) * 29.0, 0.08 * (i % 2 ? 1 : -1), sang, 0.06)
      );

      const treeHolder = new THREE.Group();
      treeHolder.position.set(hx * 0.94, yBase, hz * 0.94);
      cloneNamedProp('SnowPineTree', treeHolder, 1.45 + (i % 3) * 0.25);
      group.add(treeHolder);

      if (i % 2 === 0) {
        const chaletHolder = new THREE.Group();
        chaletHolder.position.set(hx * 1.02, yBase, hz * 1.02);
        chaletHolder.lookAt(0, yBase, 0);
        cloneNamedProp('AlpineChalet', chaletHolder, 1.85);
        group.add(chaletHolder);
      }
    }
    hillProto.dispose();
    spireProto.dispose();

    const mergedSnow = buildMergedStaticMesh(snowGeos, mats.snow);
    if (mergedSnow) group.add(mergedSnow);
    const mergedSpires = buildMergedStaticMesh(
      iceSpireGeos,
      new THREE.MeshStandardMaterial({ color: 0xaee6ff, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.72 })
    );
    if (mergedSpires) group.add(mergedSpires);

    const count = 160;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 48;
      positions[i * 3 + 1] = Math.random() * 26;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 48;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    snowParticles = new THREE.Points(
      snowGeo,
      new THREE.PointsMaterial({ color: 0xffffff, size: 0.24, transparent: true, opacity: 0.86 })
    );
    group.add(snowParticles);
  } else if (theme === 'clockwork') {
    const towerWallMat = new THREE.MeshStandardMaterial({ color: 0x3b2330, roughness: 0.82 });
    const wallGeos: THREE.BufferGeometry[] = [];
    const ewProto = new THREE.BoxGeometry(1.2, 38, 54);
    const nsProto = new THREE.BoxGeometry(54, 38, 1.2);
    for (const side of [-1, 1]) {
      wallGeos.push(prepGeoForMerge(ewProto, side * 25.5, 11, 0));
      wallGeos.push(prepGeoForMerge(nsProto, 0, 11, side * 25.5));
    }
    ewProto.dispose();
    nsProto.dispose();
    const mergedWalls = buildMergedStaticMesh(wallGeos, towerWallMat);
    if (mergedWalls) group.add(mergedWalls);

    // 4 Giant Glowing Golden Clock-Dial Halos mounted high on the 4 tower walls
    const dialGeo = new THREE.TorusGeometry(6.8, 0.32, 8, 36);
    const dialGeos: THREE.BufferGeometry[] = [
      prepGeoForMerge(dialGeo, 0, 14.2, -24.6),
      prepGeoForMerge(dialGeo, 0, 14.2, 24.6),
      prepGeoForMerge(dialGeo, -24.6, 14.2, 0, 0, Math.PI / 2, 0),
      prepGeoForMerge(dialGeo, 24.6, 14.2, 0, 0, Math.PI / 2, 0),
    ];
    dialGeo.dispose();
    const mergedDials = buildMergedStaticMesh(
      dialGeos,
      new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xc98a24, emissiveIntensity: 0.55, metalness: 0.7, roughness: 0.3 })
    );
    if (mergedDials) group.add(mergedDials);

    const sparkCount = 90;
    const sPos = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      sPos[i * 3] = (Math.random() - 0.5) * 44;
      sPos[i * 3 + 1] = Math.random() * 24 - 2;
      sPos[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    ambientMotes = new THREE.Points(
      sGeo,
      new THREE.PointsMaterial({ color: 0xffd97d, size: 0.24, transparent: true, opacity: 0.75, depthWrite: false })
    );
    group.add(ambientMotes);

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const gx = Math.cos(ang) * 21.5;
      const gz = Math.sin(ang) * 21.5;
      const gy = 2.5 + (i % 4) * 5.0;
      const gearSpin = new THREE.Group();
      gearSpin.position.set(gx, gy, gz);
      gearSpin.lookAt(0, gy, 0);
      cloneNamedProp('SpokedClockGear', gearSpin, 1.6 + (i % 2) * 0.55);
      group.add(gearSpin);
      animatedGears.push({ obj: gearSpin, speed: i % 2 === 0 ? 0.42 : -0.34 });
    }

    pendulum = new THREE.Group();
    pendulum.position.set(0, 25.0, 2.0);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 15, 10), mats.brushedBrass);
    rod.position.y = -7.5;
    const bob = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.48, 20), mats.gold);
    bob.rotation.x = Math.PI / 2;
    bob.position.y = -15;
    pendulum.add(rod, bob);
    group.add(pendulum);
  } else {
    const atticWallMat = new THREE.MeshStandardMaterial({ color: 0x452d36, roughness: 0.85 });
    const arenaSkirt = new THREE.Mesh(
      new THREE.CylinderGeometry(24, 26, 2.4, 24),
      new THREE.MeshStandardMaterial({ color: 0x332028, roughness: 0.88 })
    );
    arenaSkirt.position.set(0, -2.5, -3.5);
    arenaSkirt.matrixAutoUpdate = false;
    arenaSkirt.updateMatrix();
    group.add(arenaSkirt);

    const bossProps = ['ToolboxProp', 'WorkTable', 'WoodBarrel', 'ToolShelf'] as const;
    const sunbeamMat = makeSunbeamMaterial(0xffd996, 0.11);
    const wallGeos: THREE.BufferGeometry[] = [];
    const trimGeos: THREE.BufferGeometry[] = [];
    const wallProto = new THREE.BoxGeometry(15.5, 14, 0.9);
    const postProto = new THREE.BoxGeometry(1.1, 13, 1.1);
    const lanternPostGeo = new THREE.CylinderGeometry(0.14, 0.18, 2.8, 8);
    const lanternBulbGeo = new THREE.SphereGeometry(0.32, 10, 10);
    const lanternPostGeos: THREE.BufferGeometry[] = [];
    const lanternBulbGeos: THREE.BufferGeometry[] = [];

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const rx = Math.cos(ang) * 18.5;
      const rz = -3.5 + Math.sin(ang) * 18.5;
      wallGeos.push(
        prepGeoForMerge(wallProto, Math.cos(ang) * 21.5, 5.5, -3.5 + Math.sin(ang) * 21.5, 0, -ang + Math.PI / 2, 0)
      );
      trimGeos.push(prepGeoForMerge(postProto, rx, 5.0, rz));
      lanternPostGeos.push(prepGeoForMerge(lanternPostGeo, Math.cos(ang) * 13.4, 1.4, -3.5 + Math.sin(ang) * 13.4));
      lanternBulbGeos.push(prepGeoForMerge(lanternBulbGeo, Math.cos(ang) * 13.4, 2.95, -3.5 + Math.sin(ang) * 13.4));

      if (i % 2 === 0) {
        const pHolder = new THREE.Group();
        pHolder.position.set(Math.cos(ang) * 15.6, 0, -3.5 + Math.sin(ang) * 15.6);
        pHolder.rotation.y = -ang + Math.PI / 2;
        cloneNamedProp(bossProps[(i / 2) % bossProps.length], pHolder, 1.35);
        group.add(pHolder);
      } else {
        const win = new THREE.Mesh(
          new THREE.PlaneGeometry(3.6, 4.2),
          new THREE.MeshBasicMaterial({ color: 0xfff0c2, side: THREE.DoubleSide })
        );
        win.position.set(Math.cos(ang) * 20.6, 5.8, -3.5 + Math.sin(ang) * 20.6);
        win.lookAt(0, 4.5, -3.5);
        const beam = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.5), sunbeamMat);
        beam.position.set(Math.cos(ang) * 14, 3.8, -3.5 + Math.sin(ang) * 14);
        beam.lookAt(0, 1.5, -3.5);
        group.add(win, beam);
      }
    }
    wallProto.dispose();
    postProto.dispose();
    lanternPostGeo.dispose();
    lanternBulbGeo.dispose();
    for (const m of [
      buildMergedStaticMesh(wallGeos, atticWallMat),
      buildMergedStaticMesh(trimGeos, mats.woodTrim),
      buildMergedStaticMesh(lanternPostGeos, mats.brushedBrass),
      buildMergedStaticMesh(lanternBulbGeos, new THREE.MeshBasicMaterial({ color: 0xffdf91 })),
    ]) {
      if (m) group.add(m);
    }
  }

  return {
    group,
    skyDome,
    animatedGears,
    swayingBulbs,
    auroraMesh,
    auroraMesh2,
    snowParticles,
    ambientMotes,
    pendulum,
  };
}

export function updateDioramaEnvironment(
  env: DioramaEnvironment,
  time: number,
  camFocusX: number,
  camFocusZ: number,
  dt: number
): void {
  env.skyDome.position.set(camFocusX, 0, camFocusZ);

  for (const g of env.animatedGears) {
    g.obj.rotation.x += g.speed * dt;
  }
  for (const b of env.swayingBulbs) {
    b.group.rotation.z = Math.sin(time * 1.4 + b.phase) * 0.07;
  }
  if (env.auroraMesh) {
    const mat = env.auroraMesh.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.24 + Math.sin(time * 1.2) * 0.08;
    env.auroraMesh.rotation.y = Math.sin(time * 0.15) * 0.12;
  }
  if (env.auroraMesh2) {
    const mat2 = env.auroraMesh2.material as THREE.MeshBasicMaterial;
    mat2.opacity = 0.18 + Math.cos(time * 0.95) * 0.06;
    env.auroraMesh2.rotation.y = -Math.sin(time * 0.12) * 0.16;
  }
  if (env.ambientMotes) {
    const pos = env.ambientMotes.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) + dt * 0.45;
      if (y > 22) y = -2;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
  }
  if (env.pendulum) {
    env.pendulum.rotation.z = Math.sin(time * 1.35) * 0.34;
  }
  if (env.snowParticles) {
    const pos = env.snowParticles.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - dt * 1.8;
      if (y < -2) y = 20;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;
  }
}
