import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { clamp, dist3D, getSkillLabels, lerp } from '@shared/constants';
import { isPlatformSolid, platformToBox, rayIntersectBox3D } from '@shared/sim/physics';
import type { ChapterTheme, EmoteType, PlayerState, Role, SimEvent, WorldState } from '@shared/types';
import {
  createCharacterRig,
  createCloneRig,
  updateCharacterRig,
  updateCloneRig,
  type CharacterRig3D,
} from './characters3d';
import { buildDioramaEnvironment, updateDioramaEnvironment, type DioramaEnvironment } from './dioramaProps';
import { preloadAllGLBs } from './gltfAssets';
import { Particles3D } from './particles3d';
import { createPBRMaterialBank, type PBRMaterialBank } from './pbrMaterials';
import { WorldSync3D } from './worldSync3d';

export type CameraViewMode = 'split' | 'single';

const EMOTE_TEXT: Record<EmoteType, string> = {
  here: '过来!',
  ready: '准备!',
  help: '拉我!',
  nice: '太棒了!',
};

const THEME_LIGHTING: Record<
  ChapterTheme,
  { fog: number; fogDensity: number; key: number; keyInt: number; hemiSky: number; hemiGnd: number; rim: number; bg: number }
> = {
  shed: { fog: 0xdba874, fogDensity: 0.0055, key: 0xfff0cc, keyInt: 2.65, hemiSky: 0xfff4db, hemiGnd: 0x73482b, rim: 0x62d9eb, bg: 0x6e4326 },
  snowglobe: { fog: 0xcbe8fc, fogDensity: 0.005, key: 0xffffff, keyInt: 2.35, hemiSky: 0xdbf2ff, hemiGnd: 0x6a9bc4, rim: 0x5ef2c0, bg: 0x6eb2e8 },
  clockwork: { fog: 0x452736, fogDensity: 0.006, key: 0xffe4a8, keyInt: 2.55, hemiSky: 0xffd98e, hemiGnd: 0x573440, rim: 0xc28cff, bg: 0x2b1924 },
  boss: { fog: 0x3b2434, fogDensity: 0.0065, key: 0xffe0ba, keyInt: 2.5, hemiSky: 0xc7afd9, hemiGnd: 0x663428, rim: 0xff5e78, bg: 0x261928 },
};

interface ChaseCamState {
  camera: THREE.PerspectiveCamera;
  eye: THREE.Vector3;
  look: THREE.Vector3;
  initialized: boolean;
  lastAspect: number;
  lastFov: number;
  currentDist: number;
}

interface ViewportRect {
  x: number;
  y: number;
  w: number;
  h: number;
  role: Role;
  cam: THREE.PerspectiveCamera;
}

export class Renderer3D {
  private webglCanvas: HTMLCanvasElement;
  private overlayCanvas: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();

  private camP1: ChaseCamState;
  private camP2: ChaseCamState;
  private titleCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.2, 260);

  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;

  private mats: PBRMaterialBank;
  private worldSync: WorldSync3D;
  private p1Rig: CharacterRig3D;
  private p2Rig: CharacterRig3D;
  private cloneRig: THREE.Group;
  private particles: Particles3D;
  private env: DioramaEnvironment | null = null;
  private envChapterKey = '';

  private viewW = 844;
  private viewH = 390;
  private viewMode: CameraViewMode = 'split';
  private projVec = new THREE.Vector3();
  private desiredEye = new THREE.Vector3();
  private desiredLook = new THREE.Vector3();
  private playerAnchor = new THREE.Vector3();
  private isMobileGPU = false;
  private maxDpr = 1.5;
  private currentDpr = 1.5;
  private frameCounter = 0;
  private slowFrameAvg = 0.0166;
  private perfCooldown = 0;

  constructor(webglCanvas: HTMLCanvasElement, overlayCanvas: HTMLCanvasElement) {
    this.webglCanvas = webglCanvas;
    this.overlayCanvas = overlayCanvas;
    this.octx = overlayCanvas.getContext('2d')!;

    preloadAllGLBs();

    const isMobileGPU =
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      Math.min(window.innerWidth, window.innerHeight) <= 560;
    this.isMobileGPU = isMobileGPU;
    this.maxDpr = Math.min(window.devicePixelRatio || 1, isMobileGPU ? 1.2 : 1.5);
    this.currentDpr = this.maxDpr;

    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: !isMobileGPU,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.34;
    pmrem.dispose();

    this.camP1 = {
      camera: new THREE.PerspectiveCamera(50, 1, 0.2, 260),
      eye: new THREE.Vector3(-1.6, 4, 8),
      look: new THREE.Vector3(-1.6, 1.2, 0),
      initialized: false,
      lastAspect: 0,
      lastFov: 0,
      currentDist: 7.2,
    };
    this.camP2 = {
      camera: new THREE.PerspectiveCamera(50, 1, 0.2, 260),
      eye: new THREE.Vector3(1.6, 4, 8),
      look: new THREE.Vector3(1.6, 1.2, 0),
      initialized: false,
      lastAspect: 0,
      lastFov: 0,
      currentDist: 7.2,
    };

    this.hemiLight = new THREE.HemisphereLight(0xffe7c2, 0x52321f, 0.95);
    this.scene.add(this.hemiLight);

    const shadowRes = isMobileGPU ? 512 : 1024;
    this.keyLight = new THREE.DirectionalLight(0xfff0cc, 2.65);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.width = shadowRes;
    this.keyLight.shadow.mapSize.height = shadowRes;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 64;
    this.keyLight.shadow.camera.left = -24;
    this.keyLight.shadow.camera.right = 24;
    this.keyLight.shadow.camera.top = 24;
    this.keyLight.shadow.camera.bottom = -24;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.035;
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0x62d9eb, 1.0);
    this.rimLight.position.set(-12, 14, -18);
    this.scene.add(this.rimLight);

    this.mats = createPBRMaterialBank(Math.min(4, this.renderer.capabilities.getMaxAnisotropy()));
    this.worldSync = new WorldSync3D(this.mats);
    this.scene.add(this.worldSync.group);

    this.p1Rig = createCharacterRig('p1');
    this.p2Rig = createCharacterRig('p2');
    this.cloneRig = createCloneRig();
    this.scene.add(this.p1Rig.root, this.p1Rig.shadow, this.p2Rig.root, this.p2Rig.shadow, this.cloneRig);

    this.particles = new Particles3D(this.scene);
    this.resize();
  }

  public isWebGLActive(): boolean {
    return Boolean(this.renderer.getContext());
  }

  public setViewMode(mode: CameraViewMode): void {
    this.viewMode = mode;
  }

  public getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  public toggleViewMode(): CameraViewMode {
    this.viewMode = this.viewMode === 'split' ? 'single' : 'split';
    return this.viewMode;
  }

  public getCameraSnapshot(): {
    viewMode: CameraViewMode;
    p1Eye: [number, number, number];
    p2Eye: [number, number, number];
  } {
    return {
      viewMode: this.viewMode,
      p1Eye: [
        Number(this.camP1.eye.x.toFixed(2)),
        Number(this.camP1.eye.y.toFixed(2)),
        Number(this.camP1.eye.z.toFixed(2)),
      ],
      p2Eye: [
        Number(this.camP2.eye.x.toFixed(2)),
        Number(this.camP2.eye.y.toFixed(2)),
        Number(this.camP2.eye.z.toFixed(2)),
      ],
    };
  }

  public emitEvent(ev: SimEvent): void {
    this.particles.emitFromEvent(ev);
  }

  public resize(): void {
    // Use unrotated local CSS layout clientWidth/clientHeight so CSS 90-deg forced-landscape renders crisp widescreen!
    const cw = this.webglCanvas.clientWidth;
    const ch = this.webglCanvas.clientHeight;
    const rect = this.webglCanvas.getBoundingClientRect();
    this.viewW = Math.max(240, cw || rect.width || window.innerWidth);
    this.viewH = Math.max(240, ch || rect.height || window.innerHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    this.renderer.setSize(this.viewW, this.viewH, false);
    this.overlayCanvas.width = Math.floor(this.viewW * dpr);
    this.overlayCanvas.height = Math.floor(this.viewH * dpr);
    this.octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private ensureEnvironment(world: WorldState): void {
    const key = `${world.chapterId}:${world.theme}`;
    if (this.envChapterKey === key && this.env) return;
    if (this.env) this.scene.remove(this.env.group);
    this.envChapterKey = key;
    this.env = buildDioramaEnvironment(world.theme, this.mats);
    this.scene.add(this.env.group);
    this.camP1.initialized = false;
    this.camP2.initialized = false;

    const lt = THEME_LIGHTING[world.theme];
    this.scene.background = new THREE.Color(lt.bg);
    this.scene.fog = new THREE.FogExp2(lt.fog, lt.fogDensity);
    this.scene.environmentIntensity = world.theme === 'snowglobe' ? 0.36 : 0.48;
    this.keyLight.color.setHex(lt.key);
    this.keyLight.intensity = lt.keyInt;
    this.hemiLight.color.setHex(lt.hemiSky);
    this.hemiLight.groundColor.setHex(lt.hemiGnd);
    this.rimLight.color.setHex(lt.rim);
  }

  private updateChaseCamera(
    cs: ChaseCamState,
    p: PlayerState,
    world: WorldState,
    camPitch: number,
    aspect: number,
    dt: number
  ): void {
    const speedBoost = Math.min(5.5, Math.max(0, (Math.hypot(p.vx, p.vy * 0.6, p.vz) - 8.2) * 0.55));
    const targetFov = (aspect < 1.05 ? 58 : 50) + speedBoost;
    if (Math.abs(cs.lastAspect - aspect) > 0.002 || Math.abs(cs.lastFov - targetFov) > 0.08) {
      cs.camera.aspect = aspect;
      cs.camera.fov = lerp(cs.camera.fov, targetFov, cs.lastAspect === 0 ? 1 : 0.22);
      cs.camera.updateProjectionMatrix();
      cs.lastAspect = aspect;
      cs.lastFov = cs.camera.fov;
    }

    if (world.ropeGame) {
      const sideX = p.role === 'p1' ? -1.4 : 1.4;
      this.desiredEye.set(sideX, 5.2, 8.8);
      this.desiredLook.set((world.ropeGame.ropePos / 100) * 1.4, 1.0, 0);
      cs.eye.lerp(this.desiredEye, Math.min(1, 7 * dt));
      cs.look.lerp(this.desiredLook, Math.min(1, 9 * dt));
      cs.camera.position.copy(cs.eye);
      cs.camera.lookAt(cs.look);
      return;
    }

    const yaw = p.camYaw;
    const pitch = clamp(camPitch, 0.05, 0.82);
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);

    let targetDist = world.boss ? 8.4 : world.whackGame ? 7.6 : 7.2;
    const horizDist = Math.cos(pitch) * targetDist;
    const vertOff = Math.sin(pitch) * targetDist;

    const anchorX = p.x;
    const anchorY = p.y + 1.32;
    const anchorZ = p.z;

    const rayDx = -fwdX * (horizDist / targetDist);
    const rayDy = vertOff / targetDist;
    const rayDz = -fwdZ * (horizDist / targetDist);

    // Anti-occlusion spring-arm check against all solid platforms/walls behind player (skip floor under feet!)
    for (const plat of world.platforms) {
      if (!isPlatformSolid(plat) || plat.h < 1.1) continue;
      if (plat.kind === 'cracked_glass') continue;
      if (plat.id === p.standingPlatformId || plat.y <= p.y + 0.55) continue;
      const hit = rayIntersectBox3D(anchorX, anchorY, anchorZ, rayDx, rayDy, rayDz, targetDist, platformToBox(plat));
      if (hit !== null && hit > 1.2) {
        targetDist = Math.min(targetDist, Math.max(2.6, hit - 0.55));
      }
    }

    if (!cs.initialized) {
      cs.currentDist = targetDist;
    } else {
      const rate = targetDist < cs.currentDist ? 10 : 4.2;
      cs.currentDist = lerp(cs.currentDist, targetDist, Math.min(1, rate * dt));
    }

    this.desiredEye.set(
      anchorX + rayDx * cs.currentDist,
      Math.max(p.y + 0.72, anchorY + rayDy * cs.currentDist),
      anchorZ + rayDz * cs.currentDist
    );

    if (world.boss && world.boss.state !== 'defeated') {
      this.desiredLook.set(
        lerp(p.x + fwdX * 2.0, world.boss.x, 0.38),
        p.y + 1.35,
        lerp(p.z + fwdZ * 2.0, world.boss.z, 0.38)
      );
    } else {
      this.desiredLook.set(p.x + fwdX * 1.9, p.y + 1.22, p.z + fwdZ * 1.9);
    }

    if (!cs.initialized) {
      cs.eye.copy(this.desiredEye);
      cs.look.copy(this.desiredLook);
      cs.initialized = true;
    } else {
      cs.eye.lerp(this.desiredEye, Math.min(1, 11 * dt));
      cs.look.lerp(this.desiredLook, Math.min(1, 14 * dt));
    }

    const shake = world.shakeMag > 0.2 ? (Math.random() - 0.5) * world.shakeMag * 0.025 : 0;
    cs.camera.position.set(cs.eye.x + shake, cs.eye.y + shake, cs.eye.z);
    cs.camera.lookAt(cs.look);
  }

  public render(
    world: WorldState,
    localRole: Role,
    dt: number,
    isTitle = false,
    p1Pitch = 0.34,
    p2Pitch = 0.34
  ): void {
    this.ensureEnvironment(world);
    this.worldSync.sync(world, dt);
    updateCharacterRig(this.p1Rig, world.players.p1, world, dt);
    updateCharacterRig(this.p2Rig, world.players.p2, world, dt);
    updateCloneRig(this.cloneRig, world.clone, world.time);
    this.particles.update(dt);

    const midX = (world.players.p1.x + world.players.p2.x) * 0.5;
    const midY = (world.players.p1.y + world.players.p2.y) * 0.5;
    const midZ = (world.players.p1.z + world.players.p2.z) * 0.5;

    this.frameCounter += 1;
    // Adaptive Frame-Rate Governor: smoothly drops pixelRatio if a low-end phone/WebView dips below ~47 FPS!
    if (dt > 0.004 && dt < 0.049) {
      this.slowFrameAvg = this.slowFrameAvg * 0.94 + dt * 0.06;
      this.perfCooldown = Math.max(0, this.perfCooldown - dt);
      if (this.slowFrameAvg > 0.0215 && this.perfCooldown <= 0 && this.currentDpr > 0.85) {
        this.currentDpr = Math.max(0.85, Number((this.currentDpr - 0.2).toFixed(2)));
        this.renderer.setPixelRatio(this.currentDpr);
        this.renderer.setSize(this.viewW, this.viewH, false);
        this.perfCooldown = 2.0;
      }
    }

    // Update shadow map AT MOST ONCE per frame (never 2x in split-screen!), and at 30Hz on mobile GPUs!
    const shouldRefreshShadow = !this.isMobileGPU || (this.frameCounter & 1) === 0;
    if (shouldRefreshShadow) {
      this.keyLight.position.set(midX + 13, midY + 24, midZ + 14);
      this.keyLight.target.position.set(midX, midY, midZ);
      this.keyLight.target.updateMatrixWorld();
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.env) {
      updateDioramaEnvironment(this.env, world.time, midX, midZ, dt);
    }

    // Title & Lobby Cinematic Hero Orbit: Frame 星凛 & 小梅 in front of the 4-story sunlit atrium!
    if (isTitle) {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, this.viewW, this.viewH);
      this.titleCam.aspect = this.viewW / this.viewH;
      this.titleCam.updateProjectionMatrix();
      const heroX = (world.players.p1.x + world.players.p2.x) * 0.5;
      const heroY = Math.max(world.players.p1.y, world.players.p2.y);
      const heroZ = (world.players.p1.z + world.players.p2.z) * 0.5;
      const orbitA = Math.sin(world.time * 0.32) * 0.14;
      this.titleCam.position.set(heroX + Math.sin(orbitA) * 5.2, heroY + 1.50, heroZ + Math.cos(orbitA) * 5.6);
      this.titleCam.lookAt(heroX, heroY + 1.00, heroZ - 0.6);
      this.worldSync.resetCameraOcclusion();
      this.renderer.render(this.scene, this.titleCam);
      this.octx.clearRect(0, 0, this.viewW, this.viewH);
      return;
    }

    const viewports: ViewportRect[] = [];

    if (this.viewMode === 'split') {
      // TRUE IT-TAKES-TWO DUAL SPLIT-SCREEN: Left = Cody 3rd-Person | Right = May 3rd-Person!
      const leftW = Math.floor(this.viewW / 2);
      const rightW = this.viewW - leftW;
      const p1Follow = world.players.p1.portalEntered && !world.players.p2.portalEntered ? world.players.p2 : world.players.p1;
      const p2Follow = world.players.p2.portalEntered && !world.players.p1.portalEntered ? world.players.p1 : world.players.p2;

      this.updateChaseCamera(this.camP1, p1Follow, world, p1Pitch, leftW / this.viewH, dt);
      this.updateChaseCamera(this.camP2, p2Follow, world, p2Pitch, rightW / this.viewH, dt);

      this.renderer.setScissorTest(true);

      this.renderer.setViewport(0, 0, leftW, this.viewH);
      this.renderer.setScissor(0, 0, leftW, this.viewH);
      this.playerAnchor.set(p1Follow.x, p1Follow.y + 1.1, p1Follow.z);
      this.worldSync.updateCameraOcclusion(this.camP1.camera.position, this.playerAnchor);
      this.renderer.render(this.scene, this.camP1.camera);

      this.renderer.setViewport(leftW, 0, rightW, this.viewH);
      this.renderer.setScissor(leftW, 0, rightW, this.viewH);
      this.playerAnchor.set(p2Follow.x, p2Follow.y + 1.1, p2Follow.z);
      this.worldSync.updateCameraOcclusion(this.camP2.camera.position, this.playerAnchor);
      this.renderer.render(this.scene, this.camP2.camera);

      this.renderer.setScissorTest(false);

      viewports.push(
        { x: 0, y: 0, w: leftW, h: this.viewH, role: 'p1', cam: this.camP1.camera },
        { x: leftW, y: 0, w: rightW, h: this.viewH, role: 'p2', cam: this.camP2.camera }
      );
    } else {
      // FULL-SCREEN DEDICATED 3RD-PERSON FOLLOW CAMERA (Ideal for each player's mobile phone online!)
      const activeCam = localRole === 'p1' ? this.camP1 : this.camP2;
      const partnerRole: Role = localRole === 'p1' ? 'p2' : 'p1';
      const activePlayer =
        world.players[localRole].portalEntered && !world.players[partnerRole].portalEntered
          ? world.players[partnerRole]
          : world.players[localRole];
      const pitch = localRole === 'p1' ? p1Pitch : p2Pitch;
      this.updateChaseCamera(activeCam, activePlayer, world, pitch, this.viewW / this.viewH, dt);

      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, this.viewW, this.viewH);
      this.playerAnchor.set(activePlayer.x, activePlayer.y + 1.1, activePlayer.z);
      this.worldSync.updateCameraOcclusion(activeCam.camera.position, this.playerAnchor);
      this.renderer.render(this.scene, activeCam.camera);

      viewports.push({ x: 0, y: 0, w: this.viewW, h: this.viewH, role: localRole, cam: activeCam.camera });
    }

    this.renderOverlay(world, localRole, viewports);
  }

  private projectInViewport(
    wx: number,
    wy: number,
    wz: number,
    vp: ViewportRect
  ): { sx: number; sy: number; visible: boolean } {
    this.projVec.set(wx, wy, wz);
    this.projVec.project(vp.cam);
    return {
      sx: vp.x + (this.projVec.x * 0.5 + 0.5) * vp.w,
      sy: vp.y + (-this.projVec.y * 0.5 + 0.5) * vp.h,
      visible: this.projVec.z >= -1 && this.projVec.z <= 1,
    };
  }

  private renderOverlay(world: WorldState, localRole: Role, viewports: ViewportRect[]): void {
    const ctx = this.octx;
    ctx.clearRect(0, 0, this.viewW, this.viewH);

    // 1. Minimalist Split-Screen Hairline Divider & Symmetrical Outer-Corner Role Tags
    if (viewports.length === 2) {
      const splitX = viewports[1].x;
      ctx.fillStyle = 'rgba(255, 224, 152, 0.72)';
      ctx.fillRect(splitX - 1, 0, 2, this.viewH);

      const l1 = getSkillLabels(world.chapterId, 'p1').s1;
      const l2 = getSkillLabels(world.chapterId, 'p2').s1;
      this.drawCornerBadge(ctx, 12, 46, `星凛 · ${l1}`, '#35d0dc', localRole === 'p1', false);
      this.drawCornerBadge(ctx, this.viewW - 12, 46, `小梅 · ${l2}`, '#ff7aa2', localRole === 'p2', true);
    }

    // 2. Per-Viewport Crisp Name Tags, Emotes & Non-Intrusive Micro-Prompts
    for (const vp of viewports) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(vp.x, vp.y, vp.w, vp.h);
      ctx.clip();

      const owner = world.players[vp.role];
      const partnerRole: Role = vp.role === 'p1' ? 'p2' : 'p1';
      const partner = world.players[partnerRole];

      if (owner.portalEntered && !partner.portalEntered) {
        const waitTxt = '✦ 已进入传送门 · 观战伙伴 (1/2)';
        ctx.font = '700 12px system-ui, sans-serif';
        const ww = ctx.measureText(waitTxt).width + 24;
        const wx = vp.x + (vp.w - ww) / 2;
        const wy = viewports.length === 2 ? 72 : 48;
        ctx.fillStyle = 'rgba(14, 34, 28, 0.86)';
        ctx.strokeStyle = '#5ef2c0';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(wx, wy, ww, 24, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#eafff7';
        ctx.textAlign = 'center';
        ctx.fillText(waitTxt, vp.x + vp.w / 2, wy + 16);
      }

      // Partner 3D name badge / off-screen directional beacon
      const pTag = this.projectInViewport(partner.x, partner.y + 1.95, partner.z, vp);
      const pColor = partnerRole === 'p1' ? '#35d0dc' : '#ff7aa2';
      if (pTag.visible && pTag.sx >= vp.x + 20 && pTag.sx <= vp.x + vp.w - 20 && pTag.sy >= 45 && pTag.sy <= vp.h - 20) {
        ctx.font = '600 11px system-ui, sans-serif';
        const lbl = world.abilityKit === 'magnet' ? `${partner.name}·${partner.polarity}` : partner.name;
        const tw = ctx.measureText(lbl).width + 12;
        ctx.fillStyle = 'rgba(18, 12, 10, 0.72)';
        ctx.strokeStyle = pColor;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(pTag.sx - tw / 2, pTag.sy - 17, tw, 18, 9);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff8ec';
        ctx.textAlign = 'center';
        ctx.fillText(lbl, pTag.sx, pTag.sy - 4);
      } else if (viewports.length === 1) {
        const dx = partner.x - owner.x;
        const dz = partner.z - owner.z;
        const relAngle = Math.atan2(dx, dz) - owner.camYaw;
        const bx = clamp(vp.x + vp.w / 2 + Math.sin(relAngle) * (vp.w * 0.38), vp.x + 36, vp.x + vp.w - 36);
        const by = clamp(vp.y + vp.h / 2 + Math.cos(relAngle) * (vp.h * 0.32), 62, vp.h - 76);
        ctx.fillStyle = 'rgba(18, 12, 10, 0.82)';
        ctx.strokeStyle = pColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(bx - 28, by - 11, 56, 22, 11);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = pColor;
        ctx.font = '700 10.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${Math.round(Math.hypot(dx, dz))}m`, bx, by + 3.5);
      }

      // Emote Bubbles
      for (const pl of [owner, partner]) {
        if (!pl.emote) continue;
        const ep = this.projectInViewport(pl.x, pl.y + 2.35, pl.z, vp);
        if (!ep.visible) continue;
        const txt = EMOTE_TEXT[pl.emote];
        ctx.font = '700 12px system-ui, sans-serif';
        const w = ctx.measureText(txt).width + 18;
        ctx.fillStyle = pl.role === 'p1' ? '#35d0dc' : '#ff7aa2';
        ctx.beginPath();
        ctx.roundRect(ep.sx - w / 2, ep.sy - 22, w, 22, 11);
        ctx.fill();
        ctx.fillStyle = '#19100b';
        ctx.textAlign = 'center';
        ctx.fillText(txt, ep.sx, ep.sy - 7);
      }

      // Clean Minimal 3D Micro-Badges ONLY on Unsolved Interactive Targets (disappear cleanly once solved!)
      for (const sw of world.switches) {
        if (sw.kind !== 'escapement_lever' && sw.kind !== 'nail_target' && !sw.pairId) continue;
        const d = dist3D(owner.x, owner.y, owner.z, sw.x, sw.y, sw.z);
        const maxD = sw.kind === 'nail_target' ? 7.8 : 4.6;
        if (d >= maxD) continue;

        const pairGroup = sw.pairId ? world.switches.filter((s) => s.pairId === sw.pairId) : [];
        const pairDone = pairGroup.filter((s) => s.active).length;
        const allPairDone = pairGroup.length > 0 && pairDone === pairGroup.length;
        if (allPairDone) continue;

        let label = '';
        if (sw.kind === 'escapement_lever') {
          if (sw.active) continue;
          label = '🕹️ 拉动';
        } else if (sw.kind === 'nail_target') {
          label = sw.active ? `${pairDone}/${pairGroup.length}` : '🎯 射钉';
        } else if (sw.pairId && sw.active) {
          label = `${pairDone}/${pairGroup.length}`;
        }
        if (!label) continue;

        const lp = this.projectInViewport(sw.x, sw.kind === 'nail_target' ? sw.y + 1.1 : sw.y + 1.75, sw.z, vp);
        if (!lp.visible) continue;
        ctx.font = '700 11px system-ui, sans-serif';
        const lw = ctx.measureText(label).width + 16;
        ctx.fillStyle = 'rgba(20, 14, 11, 0.84)';
        ctx.strokeStyle = sw.active ? '#45e0a8' : sw.kind === 'nail_target' ? '#3be8fa' : '#ffd166';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.roundRect(lp.sx - lw / 2, lp.sy - 11, lw, 20, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fff8ec';
        ctx.textAlign = 'center';
        ctx.fillText(label, lp.sx, lp.sy + 3);
      }

      // Compact Portal Pill
      for (const pt of world.portals) {
        const d = dist3D(owner.x, owner.y, owner.z, pt.x, pt.y, pt.z);
        if (d < pt.radius + 2.2) {
          const pp = this.projectInViewport(pt.x, pt.y + 2.6, pt.z, vp);
          if (pp.visible) {
            const label = pt.kind === 'arcade' ? `${pt.label} [G]` : pt.label;
            ctx.font = '700 11px system-ui, sans-serif';
            const pw = ctx.measureText(label).width + 16;
            ctx.fillStyle = 'rgba(16, 28, 24, 0.86)';
            ctx.strokeStyle = '#5ef2c0';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.roundRect(pp.sx - pw / 2, pp.sy - 11, pw, 20, 10);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#eafff7';
            ctx.textAlign = 'center';
            ctx.fillText(label, pp.sx, pp.sy + 3);
          }
        }
      }

      ctx.restore();
    }

    // 3. Single Non-Duplicated Micro-Hint Pill at Bottom Center (auto-fades & never duplicated across split-screen!)
    const activePlayer = world.players[localRole];
    let nearestHint = null;
    let bestHD = 8.5;
    for (const h of world.hints) {
      const d = dist3D(activePlayer.x, activePlayer.y, activePlayer.z, h.x, h.y, h.z);
      if (d < bestHD) {
        bestHD = d;
        nearestHint = h;
      }
    }
    if (nearestHint && world.elapsedSec < 180) {
      ctx.font = '600 12px system-ui, sans-serif';
      const tw = ctx.measureText(nearestHint.text).width + 26;
      const bx = (this.viewW - tw) / 2;
      const by = this.viewH - (this.viewH < 500 ? 64 : 42);
      ctx.fillStyle = 'rgba(18, 12, 10, 0.72)';
      ctx.strokeStyle = 'rgba(255, 214, 122, 0.48)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff5df';
      ctx.textAlign = 'center';
      ctx.fillText(nearestHint.text, this.viewW / 2, by + 16);
    }

    // 4. Co-op Synergy Speed Boost Micro-Spark ("同心加速")
    if (world.synergyCombos >= 1 && world.lastSynergyTimer > 1.8 && !world.boss && !world.ropeGame) {
      const alpha = clamp((world.lastSynergyTimer - 1.8) / 1.2, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha * 0.92;
      const txt = `✦ 同心加速 ×${world.synergyCombos}`;
      ctx.font = '700 11.5px system-ui, sans-serif';
      const w = ctx.measureText(txt).width + 20;
      const bx = (this.viewW - w) / 2;
      ctx.fillStyle = 'rgba(32, 22, 12, 0.82)';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, 12, w, 22, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffe599';
      ctx.textAlign = 'center';
      ctx.fillText(txt, this.viewW / 2, 27);
      ctx.restore();
    }

    // 5. Tug-of-War Rhythm Sweet-Spot Gauge
    if (world.ropeGame) {
      const rg = world.ropeGame;
      const bw = Math.min(320, this.viewW * 0.52);
      const bx = (this.viewW - bw) / 2;
      const by = 52;
      ctx.fillStyle = 'rgba(20, 12, 9, 0.88)';
      ctx.strokeStyle = '#f3c460';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 20, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(249, 199, 79, 0.42)';
      ctx.fillRect(bx + rg.sweetStart * bw, by + 3, rg.sweetWidth * bw, 14);
      ctx.fillStyle = '#5ef2c0';
      ctx.fillRect(bx + (rg.sweetStart + rg.sweetWidth * 0.22) * bw, by + 3, rg.sweetWidth * 0.56 * bw, 14);

      const cx = bx + rg.cursor * bw;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 2, by - 3, 4, 26);
    }
  }

  private drawCornerBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    text: string,
    accent: string,
    isActive: boolean,
    alignRight = false
  ): void {
    ctx.save();
    ctx.font = '600 11px system-ui, sans-serif';
    const w = ctx.measureText(text).width + 20;
    const rx = alignRight ? x - w : x;
    ctx.fillStyle = isActive ? 'rgba(24, 16, 12, 0.84)' : 'rgba(18, 12, 10, 0.58)';
    ctx.strokeStyle = isActive ? accent : 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(rx, y, w, 20, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(rx + 9, y + 10, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff5df';
    ctx.textAlign = 'left';
    ctx.fillText(text, rx + 16, y + 13.5);
    ctx.restore();
  }
}
