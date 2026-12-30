import { EMPTY_INPUT, clamp } from '@shared/constants';
import type { InputState, Role } from '@shared/types';

export class InputManager {
  private keys = new Set<string>();
  private jumpEdge1 = false;
  private s1Edge1 = false;
  private s2Edge1 = false;
  private jumpEdge2 = false;
  private s1Edge2 = false;
  private s2Edge2 = false;
  private clickS1HoldTimer = 0;

  // Per-role independent 3rd-person orbit angles (0 = looking forward along -Z)
  private camYaw: Record<Role, number> = { p1: 0, p2: 0 };
  private camPitch: Record<Role, number> = { p1: 0.34, p2: 0.34 };
  private activeCamRole: Role = 'p1';

  // Touch thumbstick state
  private joyX = 0;
  private joyZ = 0;
  private touchJump = false;
  private touchS1 = false;
  private touchS2 = false;
  private touchJumpEdge = false;
  private touchS1Edge = false;
  private touchS2Edge = false;

  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyKnobEl: HTMLElement | null = null;

  // Camera drag look state
  private lookPointerId: number | null = null;
  private lookStartX = 0;
  private lookStartY = 0;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookDownMs = 0;
  private lookPointerType = 'mouse';

  // Maps raw browser clientX/clientY to rotated #app logical coordinates when mobile forced-landscape is active!
  public mapPointer: (clientX: number, clientY: number) => { x: number; y: number } = (x, y) => ({ x, y });

  public onSwitchRole?: () => void;
  public onSummonPartner?: () => void;
  public onToggleViewMode?: () => void;
  public onEmote?: (idx: number) => void;
  public onAnyGesture?: () => void;

  constructor(canvas?: HTMLCanvasElement) {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    if (canvas) this.bindCameraDragSurface(canvas, true);
  }

  public setActiveCameraRole(role: Role): void {
    this.activeCamRole = role;
  }

  public resetCameras(): void {
    this.camYaw.p1 = 0;
    this.camYaw.p2 = 0;
    this.camPitch.p1 = 0.34;
    this.camPitch.p2 = 0.34;
  }

  public getPitch(role: Role): number {
    return this.camPitch[role];
  }

  public setCameraAngles(role: Role, yaw: number, pitch: number): void {
    this.camYaw[role] = yaw;
    this.camPitch[role] = clamp(pitch, 0.05, 0.82);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.onAnyGesture?.();
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const code = e.code;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(code)) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'Tab') {
        this.onSwitchRole?.();
        return;
      }
      if (code === 'KeyC') {
        this.onSummonPartner?.();
        return;
      }
      if (code === 'KeyV') {
        this.onToggleViewMode?.();
        return;
      }
      if (code === 'KeyR') {
        this.camYaw[this.activeCamRole] = 0;
        this.camPitch[this.activeCamRole] = 0.34;
      }
      if (code === 'Digit1') this.onEmote?.(0);
      if (code === 'Digit2') this.onEmote?.(1);
      if (code === 'Digit3') this.onEmote?.(2);
      if (code === 'Digit4') this.onEmote?.(3);

      // P1 / Single-player primary bindings (Space = Jump; F/J/Z = Shoot Nail / Swing Giant Hammer!)
      if (code === 'Space') this.jumpEdge1 = true;
      if (code === 'KeyF' || code === 'KeyJ' || code === 'KeyZ') this.s1Edge1 = true;
      if (code === 'KeyG' || code === 'KeyX' || code === 'ShiftLeft') this.s2Edge1 = true;

      // P2 Local Dual keyboard bindings (M / Numpad0 = Jump; K / Enter / Slash = Giant Hammer!)
      if (code === 'KeyM' || code === 'Numpad0' || code === 'AltRight') this.jumpEdge2 = true;
      if (code === 'KeyK' || code === 'Enter' || code === 'Slash') {
        this.s1Edge2 = true;
      }
      if (code === 'KeyL' || code === 'ShiftRight') this.s2Edge2 = true;
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  public bindCameraDragSurface(el: HTMLElement | null, allowMouseClickAttack = false): void {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      this.onAnyGesture?.();
      if (this.lookPointerId !== null) return;
      this.lookPointerId = e.pointerId;
      this.lookPointerType = e.pointerType;
      const pt = this.mapPointer(e.clientX, e.clientY);
      this.lookStartX = this.lookLastX = pt.x;
      this.lookStartY = this.lookLastY = pt.y;
      this.lookDownMs = performance.now();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // synthetic pointer event
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      const pt = this.mapPointer(e.clientX, e.clientY);
      const dx = pt.x - this.lookLastX;
      const dy = pt.y - this.lookLastY;
      this.lookLastX = pt.x;
      this.lookLastY = pt.y;
      const sens = e.pointerType === 'touch' ? 0.0065 : 0.0052;
      this.camYaw[this.activeCamRole] -= dx * sens;
      this.camPitch[this.activeCamRole] = clamp(this.camPitch[this.activeCamRole] + dy * sens * 0.75, 0.05, 0.82);
    });

    const endLook = (e: PointerEvent) => {
      if (e.pointerId !== this.lookPointerId) return;
      const pt = this.mapPointer(e.clientX, e.clientY);
      const moved = Math.hypot(pt.x - this.lookStartX, pt.y - this.lookStartY);
      const held = performance.now() - this.lookDownMs;
      this.lookPointerId = null;
      // Short desktop left-click on canvas fires Nailgun / swings May's Giant Warhammer!
      if (allowMouseClickAttack && this.lookPointerType === 'mouse' && e.button === 0 && moved < 8 && held < 240) {
        this.s1Edge1 = true;
        this.clickS1HoldTimer = 0.12;
      }
    };
    el.addEventListener('pointerup', endLook);
    el.addEventListener('pointercancel', endLook);
  }

  public bindTouchElements(
    joyBase: HTMLElement | null,
    joyKnob: HTMLElement | null,
    camLookPad: HTMLElement | null,
    btnJump: HTMLElement | null,
    btnS1: HTMLElement | null,
    btnS2: HTMLElement | null
  ): void {
    this.joyKnobEl = joyKnob;
    this.bindCameraDragSurface(camLookPad, false);

    if (joyBase) {
      joyBase.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onAnyGesture?.();
        if (this.joyPointerId !== null) return;
        this.joyPointerId = e.pointerId;
        try {
          joyBase.setPointerCapture(e.pointerId);
        } catch {
          // synthetic pointer
        }
        const r = joyBase.getBoundingClientRect();
        const origin = this.mapPointer(r.left + r.width / 2, r.top + r.height / 2);
        this.joyOriginX = origin.x;
        this.joyOriginY = origin.y;
        const pt = this.mapPointer(e.clientX, e.clientY);
        this.updateJoy(pt.x, pt.y);
      });
      joyBase.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        const pt = this.mapPointer(e.clientX, e.clientY);
        this.updateJoy(pt.x, pt.y);
      });
      const release = (e: PointerEvent) => {
        if (e.pointerId !== this.joyPointerId) return;
        this.joyPointerId = null;
        this.joyX = 0;
        this.joyZ = 0;
        if (this.joyKnobEl) this.joyKnobEl.style.transform = 'translate(0px, 0px)';
      };
      joyBase.addEventListener('pointerup', release);
      joyBase.addEventListener('pointercancel', release);
    }

    const bindBtn = (el: HTMLElement | null, onDown: () => void, onUp: () => void) => {
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onAnyGesture?.();
        el.classList.add('is-pressed');
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // synthetic
        }
        onDown();
      });
      const up = () => {
        el.classList.remove('is-pressed');
        onUp();
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };

    bindBtn(
      btnJump,
      () => {
        this.touchJump = true;
        this.touchJumpEdge = true;
      },
      () => {
        this.touchJump = false;
      }
    );
    bindBtn(
      btnS1,
      () => {
        this.touchS1 = true;
        this.touchS1Edge = true;
      },
      () => {
        this.touchS1 = false;
      }
    );
    bindBtn(
      btnS2,
      () => {
        this.touchS2 = true;
        this.touchS2Edge = true;
      },
      () => {
        this.touchS2 = false;
      }
    );
  }

  private updateJoy(cx: number, cy: number): void {
    const maxR = 44;
    const dx = cx - this.joyOriginX;
    const dy = cy - this.joyOriginY;
    const d = Math.hypot(dx, dy);
    const ratio = d > maxR ? maxR / d : 1;
    const nx = dx * ratio;
    const ny = dy * ratio;
    this.joyX = Math.abs(nx / maxR) < 0.13 ? 0 : clamp(nx / maxR, -1, 1);
    this.joyZ = Math.abs(ny / maxR) < 0.13 ? 0 : clamp(ny / maxR, -1, 1);
    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = `translate(${nx}px, ${ny}px)`;
    }
  }

  public samplePrimary(role: Role, includeArrows = true, dt = 1 / 60): InputState {
    this.activeCamRole = role;
    if (this.clickS1HoldTimer > 0) this.clickS1HoldTimer = Math.max(0, this.clickS1HoldTimer - dt);

    // Q / E smooth 3D camera yaw orbit
    if (this.keys.has('KeyQ')) this.camYaw[role] += 2.1 * dt;
    if (this.keys.has('KeyE')) this.camYaw[role] -= 2.1 * dt;

    let mx = this.joyX;
    let mz = this.joyZ;
    if (this.keys.has('KeyA') || (includeArrows && this.keys.has('ArrowLeft'))) mx -= 1;
    if (this.keys.has('KeyD') || (includeArrows && this.keys.has('ArrowRight'))) mx += 1;
    if (this.keys.has('KeyW') || (includeArrows && this.keys.has('ArrowUp'))) mz -= 1;
    if (this.keys.has('KeyS') || (includeArrows && this.keys.has('ArrowDown'))) mz += 1;

    // Gentle auto-follow camera alignment when strafing & not manually dragging look
    if (this.lookPointerId === null && Math.abs(mx) > 0.25 && mz <= 0) {
      this.camYaw[role] -= mx * 0.42 * dt;
    }

    const jump = this.touchJump || this.keys.has('Space') || (includeArrows && this.keys.has('KeyM'));
    const skill1 =
      this.touchS1 ||
      this.clickS1HoldTimer > 0 ||
      this.keys.has('KeyF') ||
      this.keys.has('KeyJ') ||
      this.keys.has('KeyZ') ||
      (includeArrows && this.keys.has('Enter'));
    const skill2 =
      this.touchS2 ||
      this.keys.has('KeyG') ||
      this.keys.has('KeyX') ||
      this.keys.has('ShiftLeft') ||
      (includeArrows && this.keys.has('KeyK'));

    const out: InputState = {
      moveX: clamp(mx, -1, 1),
      moveZ: clamp(mz, -1, 1),
      camYaw: this.camYaw[role],
      camPitch: this.camPitch[role],
      jump,
      jumpPressed: this.jumpEdge1 || this.touchJumpEdge || (includeArrows && this.jumpEdge2),
      skill1,
      skill1Pressed: this.s1Edge1 || this.touchS1Edge || (includeArrows && this.s1Edge2),
      skill2,
      skill2Pressed: this.s2Edge1 || this.touchS2Edge,
    };

    this.jumpEdge1 = false;
    this.s1Edge1 = false;
    this.s2Edge1 = false;
    this.touchJumpEdge = false;
    this.touchS1Edge = false;
    this.touchS2Edge = false;
    if (includeArrows) {
      this.jumpEdge2 = false;
      this.s1Edge2 = false;
    }
    return out;
  }

  public sampleSecondaryP2(dt = 1 / 60): InputState {
    if (this.keys.has('KeyU') || this.keys.has('Comma')) this.camYaw.p2 += 2.1 * dt;
    if (this.keys.has('KeyO') || this.keys.has('Period')) this.camYaw.p2 -= 2.1 * dt;

    let mx = 0;
    let mz = 0;
    if (this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('ArrowRight')) mx += 1;
    if (this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('ArrowDown')) mz += 1;

    if (Math.abs(mx) > 0.25 && mz <= 0) {
      this.camYaw.p2 -= mx * 0.45 * dt;
    }

    const out: InputState = {
      ...EMPTY_INPUT,
      moveX: clamp(mx, -1, 1),
      moveZ: clamp(mz, -1, 1),
      camYaw: this.camYaw.p2,
      camPitch: this.camPitch.p2,
      jump: this.keys.has('KeyM') || this.keys.has('Numpad0') || this.keys.has('AltRight'),
      jumpPressed: this.jumpEdge2,
      skill1: this.keys.has('KeyK') || this.keys.has('Enter') || this.keys.has('Slash'),
      skill1Pressed: this.s1Edge2,
      skill2: this.keys.has('KeyL') || this.keys.has('ShiftRight'),
      skill2Pressed: this.s2Edge2,
    };
    this.jumpEdge2 = false;
    this.s1Edge2 = false;
    this.s2Edge2 = false;
    return out;
  }
}
