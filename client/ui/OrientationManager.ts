export type ForcedLandscapePref = 'landscape_cw' | 'landscape_ccw' | 'portrait_allow';

/**
 * Guarantees full-screen 3D landscape gameplay on EVERY mobile browser — including
 * WeChat built-in WebView, Xiaohongshu, iOS Safari, and portrait-locked browsers where
 * OS auto-rotate does not rotate the web container!
 */
export class OrientationManager {
  private appEl: HTMLElement;
  private pref: ForcedLandscapePref = 'landscape_cw';
  private rotDeg: 0 | 90 | -90 = 0;
  private vw = window.innerWidth;
  private vh = window.innerHeight;
  private logicalW = window.innerWidth;
  private logicalH = window.innerHeight;
  private onLayoutChange?: () => void;

  constructor(appEl: HTMLElement, onLayoutChange?: () => void) {
    this.appEl = appEl;
    this.onLayoutChange = onLayoutChange;

    const sync = () => this.applyLayout();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', () => {
      this.applyLayout();
      window.setTimeout(sync, 120);
      window.setTimeout(sync, 320);
    });
    window.visualViewport?.addEventListener('resize', sync);
    this.applyLayout();
  }

  public isMobileTouch(): boolean {
    return (
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      Math.min(window.innerWidth, window.innerHeight) <= 560
    );
  }

  public getRotationDeg(): 0 | 90 | -90 {
    return this.rotDeg;
  }

  public getLogicalSize(): { width: number; height: number } {
    return { width: this.logicalW, height: this.logicalH };
  }

  /**
   * Maps raw browser PointerEvent (clientX, clientY) into `#app`'s rotated logical coordinates
   * so virtual thumbstick & 3D camera orbit drag match physical thumb motion 1:1!
   */
  public toLogicalPoint(clientX: number, clientY: number): { x: number; y: number } {
    if (this.rotDeg === 90) {
      return { x: clientY, y: this.vw - clientX };
    }
    if (this.rotDeg === -90) {
      return { x: this.vh - clientY, y: clientX };
    }
    return { x: clientX, y: clientY };
  }

  /**
   * Cycles orientation when user taps the mobile orientation button, and attempts
   * native Fullscreen + Screen Orientation lock where supported (Android Chrome/Edge).
   */
  public cycleOrientation(): string {
    // Best-effort native fullscreen + landscape lock on browsers that allow it
    const docEl = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    if (!document.fullscreenElement && docEl.requestFullscreen && this.pref !== 'landscape_ccw') {
      docEl
        .requestFullscreen()
        .then(() => {
          const ori = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          ori?.lock?.('landscape').catch(() => {});
        })
        .catch(() => {});
    }

    // If native window is already physically wide (landscape), flip or toggle fullscreen
    if (this.vw >= this.vh) {
      this.applyLayout();
      return '当前已是原生横屏满屏视野';
    }

    if (this.pref === 'landscape_cw') {
      this.pref = 'landscape_ccw';
      this.applyLayout();
      return '已翻转横屏方向（手机顶部朝右）';
    }
    if (this.pref === 'landscape_ccw') {
      this.pref = 'portrait_allow';
      this.applyLayout();
      return '已切换为竖屏视野（再点一次恢复满屏横屏）';
    }
    this.pref = 'landscape_cw';
    this.applyLayout();
    return '已开启满屏横屏模式（手机顶部朝左）';
  }

  public applyLayout(): void {
    const vv = window.visualViewport;
    const vw = Math.max(240, Math.round(vv?.width || window.innerWidth));
    const vh = Math.max(240, Math.round(vv?.height || window.innerHeight));
    const offLeft = Math.round(vv?.offsetLeft || 0);
    const offTop = Math.round(vv?.offsetTop || 0);
    this.vw = vw;
    this.vh = vh;

    const shouldForceRotate = vw < vh && this.isMobileTouch() && this.pref !== 'portrait_allow';

    if (shouldForceRotate) {
      this.logicalW = vh;
      this.logicalH = vw;
      this.appEl.style.width = `${vh}px`;
      this.appEl.style.height = `${vw}px`;
      this.appEl.style.transformOrigin = '0 0';
      if (this.pref === 'landscape_ccw') {
        this.rotDeg = -90;
        this.appEl.style.transform = `translate(${offLeft}px, ${offTop + vh}px) rotate(-90deg)`;
      } else {
        this.rotDeg = 90;
        this.appEl.style.transform = `translate(${offLeft + vw}px, ${offTop}px) rotate(90deg)`;
      }
      this.appEl.dataset.forcedLandscape = String(this.rotDeg);
    } else {
      this.rotDeg = 0;
      this.logicalW = vw;
      this.logicalH = vh;
      this.appEl.style.width = `${vw}px`;
      this.appEl.style.height = `${vh}px`;
      this.appEl.style.transformOrigin = '0 0';
      this.appEl.style.transform = offLeft || offTop ? `translate(${offLeft}px, ${offTop}px)` : 'none';
      delete this.appEl.dataset.forcedLandscape;
    }

    this.appEl.classList.toggle('is-compact-landscape', this.logicalH <= 460 && this.logicalW > this.logicalH);
    this.onLayoutChange?.();
  }
}
