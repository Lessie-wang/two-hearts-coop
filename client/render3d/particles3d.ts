import * as THREE from 'three';
import type { SimEvent } from '@shared/types';

interface Particle3D {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  scale: number;
  gravity: number;
  rotSpeed: number;
  color: THREE.Color;
}

const MAX_P = 180;

export class Particles3D {
  private mesh: THREE.InstancedMesh;
  private pool: Particle3D[] = [];
  private dummy = new THREE.Object3D();
  private scratchCol = new THREE.Color();
  private activeCount = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.OctahedronGeometry(0.12, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_P);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    for (let i = 0; i < MAX_P; i++) {
      this.pool.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.5,
        scale: 0,
        gravity: 9,
        rotSpeed: 6,
        color: new THREE.Color(0xffffff),
      });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.set(0, 0, 0);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, new THREE.Color(0xffffff));
    }
  }

  public burst(
    x: number,
    y: number,
    z: number,
    count: number,
    hex: string,
    speed = 4.8,
    gravity = 10,
    scale = 1.0
  ): void {
    this.scratchCol.set(hex);
    let spawned = 0;
    for (const p of this.pool) {
      if (p.active) continue;
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.85);
      p.active = true;
      this.activeCount += 1;
      p.x = x + (Math.random() - 0.5) * 0.35;
      p.y = y + (Math.random() - 0.5) * 0.25;
      p.z = z + (Math.random() - 0.5) * 0.35;
      p.vx = Math.cos(a) * spd;
      p.vy = Math.random() * spd * 0.8 + 1.8;
      p.vz = Math.sin(a) * spd;
      p.life = 0.34 + Math.random() * 0.44;
      p.maxLife = p.life;
      p.scale = scale * (0.7 + Math.random() * 0.7);
      p.gravity = gravity;
      p.rotSpeed = (Math.random() - 0.5) * 14;
      p.color.copy(this.scratchCol);
      spawned += 1;
      if (spawned >= count) return;
    }
  }

  public emitFromEvent(ev: SimEvent): void {
    const x = ev.x ?? 0;
    const y = ev.y ?? 0.5;
    const z = ev.z ?? 0;
    switch (ev.type) {
      case 'jump':
        this.burst(x, y, z, 7, ev.material === 'snow' ? '#e8f7ff' : '#f2d9b6', 2.4, 4, 0.75);
        break;
      case 'double_jump':
        this.burst(x, y, z, 11, ev.role === 'p1' ? '#45e1ed' : '#ff8c69', 3.6, 2, 0.9);
        break;
      case 'land':
        this.burst(x, y, z, 6, ev.material === 'snow' ? '#eef7ff' : '#d8b48c', 2.2, 5, 0.7);
        break;
      case 'nail_fire':
        this.burst(x, y, z, 6, '#45e1ed', 3.2, 2, 0.65);
        break;
      case 'nail_stick':
      case 'nail_pin':
        this.burst(x, y, z, 14, '#45e1ed', 4.6, 8, 0.95);
        break;
      case 'hammer_swing':
        this.burst(x, y, z, 14, '#ffd152', 5.0, 7, 1.05);
        break;
      case 'hammer_smash':
      case 'switch_hit':
      case 'seesaw_launch':
        this.burst(x, y, z, 22, '#ffd152', 6.4, 9, 1.25);
        break;
      case 'glass_shatter':
        this.burst(x, y, z, 28, '#b8f0ff', 7.2, 13, 1.45);
        break;
      case 'magnet_launch':
      case 'magnet_pulse':
        this.burst(x, y, z, 16, '#ff4f6d', 6.0, 2, 1.15);
        this.burst(x, y, z, 12, '#3ea8ff', 5.2, 2, 1.05);
        break;
      case 'time_rewind':
      case 'time_freeze':
        this.burst(x, y, z, 18, '#ffd152', 4.6, -1.5, 1.05);
        break;
      case 'clone_spawn':
      case 'clone_swap':
        this.burst(x, y, z, 16, '#c28cff', 4.2, -1, 1.05);
        break;
      case 'collect_spark':
        this.burst(x, y, z, 12, '#ffe382', 3.8, 2, 0.9);
        break;
      case 'collect_star':
      case 'checkpoint':
        this.burst(x, y, z, 24, '#ffd152', 5.8, 3, 1.3);
        break;
      case 'portal_enter':
        this.burst(x, y, z, 20, ev.role === 'p1' ? '#4fc3f7' : '#ff7eb3', 6.2, 2.5, 1.35);
        this.burst(x, y, z, 14, '#5ef2c0', 5.2, 2.0, 1.15);
        break;
      case 'boss_hit':
        this.burst(x, y, z, 30, '#ff6b4a', 7.8, 10, 1.45);
        break;
      case 'boss_defeat':
      case 'chapter_clear':
        this.burst(x, y, z, 36, '#ffd152', 8.5, 5, 1.65);
        this.burst(x, y, z, 24, '#5ef2c0', 7.5, 5, 1.45);
        break;
      case 'player_death':
        this.burst(x, y, z, 18, ev.role === 'p1' ? '#45e1ed' : '#ff6b4a', 5.2, 6, 1.1);
        break;
    }
  }

  public update(dt: number): void {
    if (this.activeCount === 0) return;
    let anyDirty = false;
    let anyColor = false;
    for (let i = 0; i < MAX_P; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      anyDirty = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.life / p.maxLife;
      const s = p.scale * t;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rotSpeed * t, p.rotSpeed * 0.7 * t, 0);
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, p.color);
      anyColor = true;
    }
    if (anyDirty) this.mesh.instanceMatrix.needsUpdate = true;
    if (anyColor && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
