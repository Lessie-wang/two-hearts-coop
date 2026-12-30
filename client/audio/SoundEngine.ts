import type { ChapterTheme, SimEvent, SurfaceMaterial } from '@shared/types';

type BgmKey = 'town' | ChapterTheme;

const BGM_URLS: Record<BgmKey, string> = {
  town: '/audio/bgm_town.mp3',
  shed: '/audio/bgm_shed.mp3',
  snowglobe: '/audio/bgm_snowglobe.mp3',
  clockwork: '/audio/bgm_clockwork.mp3',
  boss: '/audio/bgm_boss.mp3',
};

interface ActiveTrack {
  key: BgmKey;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Studio Web Audio engine for 《双人成旅 3D · Two Hearts》:
 * - Real human-composed orchestral / pizzicato-flute / crystal-celesta / music-box BGM tracks
 *   with sample-accurate AudioBufferSourceNode seamless looping & 1.15s equal-smooth crossfades
 * - Dynamic low-pass warmth filter (mellows gently on menus/pause, opens full studio sparkle in play)
 * - Master DynamicsCompressorNode limiter + warm filtered foley SFX (zero harsh raw square/saw buzz!)
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private sfxWarmFilter: BiquadFilterNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmFilter: BiquadFilterNode | null = null;
  private reverbSend: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private muted = false;
  private theme: ChapterTheme = 'shed';
  private playing = false;
  private desiredTrack: BgmKey = 'town';
  private currentTrack: ActiveTrack | null = null;
  private bufferCache = new Map<BgmKey, AudioBuffer>();
  private loadingPromises = new Map<BgmKey, Promise<AudioBuffer | null>>();
  private bgmRequestToken = 0;
  private preloadedRest = false;
  private lastFootstepMs = 0;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) {
        this.ctx.suspend().catch(() => {});
      } else if (!this.muted) {
        this.ctx.resume().catch(() => {});
      }
    });
  }

  public unlock(): void {
    if (!this.ctx) {
      const AC =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -2.0;
      limiter.knee.value = 3.0;
      limiter.ratio.value = 14;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.2;
      limiter.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.82;
      this.masterGain.connect(limiter);

      // Warm low-pass filter on procedural SFX so zero harsh digital overtones pierce through!
      this.sfxWarmFilter = this.ctx.createBiquadFilter();
      this.sfxWarmFilter.type = 'lowpass';
      this.sfxWarmFilter.frequency.value = 3600;
      this.sfxWarmFilter.Q.value = 0.6;
      this.sfxWarmFilter.connect(this.masterGain);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.72;
      this.sfxGain.connect(this.sfxWarmFilter);

      // Dedicated Studio BGM bus with dynamic menu/gameplay warmth filter
      this.bgmFilter = this.ctx.createBiquadFilter();
      this.bgmFilter.type = 'lowpass';
      this.bgmFilter.frequency.value = this.playing ? 17500 : 4800;
      this.bgmFilter.Q.value = 0.5;
      this.bgmFilter.connect(this.masterGain);

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = 0.48;
      this.bgmGain.connect(this.bgmFilter);

      // Soft studio hall delay-reverb send for chimes & sparkles
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.22;
      const delayA = this.ctx.createDelay(0.5);
      delayA.delayTime.value = 0.145;
      const delayB = this.ctx.createDelay(0.5);
      delayB.delayTime.value = 0.23;
      const damp = this.ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 2100;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.3;
      this.reverbSend.connect(delayA);
      this.reverbSend.connect(delayB);
      delayA.connect(damp);
      delayB.connect(damp);
      damp.connect(fb);
      fb.connect(delayA);
      damp.connect(this.masterGain);

      const len = this.ctx.sampleRate * 1.0;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }

    if (this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }

    this.ensureTrackPlaying(this.desiredTrack);

    if (!this.preloadedRest) {
      this.preloadedRest = true;
      window.setTimeout(() => {
        (['shed', 'snowglobe', 'clockwork', 'boss', 'town'] as BgmKey[]).forEach((k) => {
          void this.loadBuffer(k);
        });
      }, 1400);
    }
  }

  private loadBuffer(key: BgmKey): Promise<AudioBuffer | null> {
    if (!this.ctx) return Promise.resolve(null);
    const cached = this.bufferCache.get(key);
    if (cached) return Promise.resolve(cached);
    const inflight = this.loadingPromises.get(key);
    if (inflight) return inflight;

    const ctx = this.ctx;
    const p = fetch(BGM_URLS[key])
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((ab) => ctx.decodeAudioData(ab))
      .then((buf) => {
        this.bufferCache.set(key, buf);
        this.loadingPromises.delete(key);
        return buf;
      })
      .catch(() => {
        this.loadingPromises.delete(key);
        return null;
      });

    this.loadingPromises.set(key, p);
    return p;
  }

  private ensureTrackPlaying(key: BgmKey): void {
    if (!this.ctx || !this.bgmGain) return;
    if (this.currentTrack && this.currentTrack.key === key) return;

    const token = ++this.bgmRequestToken;
    void this.loadBuffer(key).then((buf) => {
      if (!buf || !this.ctx || !this.bgmGain || token !== this.bgmRequestToken) return;
      if (this.currentTrack && this.currentTrack.key === key) return;

      const now = this.ctx.currentTime;
      const fadeSec = 1.15;

      // Smoothly fade out & stop previous track
      if (this.currentTrack) {
        const prev = this.currentTrack;
        try {
          prev.gain.gain.cancelScheduledValues(now);
          prev.gain.gain.setValueAtTime(Math.max(0.0001, prev.gain.gain.value), now);
          prev.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
          prev.source.stop(now + fadeSec + 0.05);
        } catch {
          // already stopped
        }
      }

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(1.0, now + fadeSec);

      src.connect(g);
      g.connect(this.bgmGain);
      src.start(now);

      this.currentTrack = { key, source: src, gain: g };
    });
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.82, this.ctx.currentTime, 0.05);
    }
    if (!m && this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setContext(theme: ChapterTheme, tension: number, playing: boolean): void {
    this.theme = theme;
    this.playing = playing;
    const nextTrack: BgmKey = playing ? theme : 'town';

    if (this.ctx && this.bgmFilter && this.bgmGain) {
      const targetCutoff = playing ? 17500 : 5200;
      const targetVol = playing ? 0.44 + Math.min(0.1, tension * 0.08) : 0.34;
      this.bgmFilter.frequency.setTargetAtTime(targetCutoff, this.ctx.currentTime, 0.35);
      this.bgmGain.gain.setTargetAtTime(targetVol, this.ctx.currentTime, 0.35);
    }

    if (nextTrack !== this.desiredTrack) {
      this.desiredTrack = nextTrack;
      if (this.ctx) {
        this.ensureTrackPlaying(nextTrack);
      }
    } else if (this.ctx && !this.currentTrack) {
      this.ensureTrackPlaying(nextTrack);
    }
  }

  private jitter(): number {
    return 1 + (Math.random() - 0.5) * 0.1;
  }

  private tone(
    freq: number,
    endFreq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    bus: AudioNode | null,
    delay = 0,
    reverb = false
  ): void {
    if (!this.ctx || !bus || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    // Replace harsh raw square/sawtooth waves with warm triangle/sine harmonics!
    osc.type = type === 'square' || type === 'sawtooth' ? 'triangle' : type;
    osc.frequency.setValueAtTime(Math.max(30, freq), t);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(bus);
    if (reverb && this.reverbSend) g.connect(this.reverbSend);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, freq: number, q: number, vol: number, filterType: BiquadFilterType = 'bandpass', delay = 0): void {
    if (!this.ctx || !this.noiseBuf || !this.sfxGain || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.sfxGain);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private playFootstep(mat: SurfaceMaterial = 'wood'): void {
    const now = performance.now();
    if (now - this.lastFootstepMs < 120) return;
    this.lastFootstepMs = now;
    const j = this.jitter();
    if (mat === 'snow') {
      this.noise(0.06, 2000 * j, 1.4, 0.055, 'bandpass');
    } else if (mat === 'brass' || mat === 'iron') {
      this.tone(390 * j, 210 * j, 0.045, 'sine', 0.045, this.sfxGain);
    } else {
      this.tone(145 * j, 82 * j, 0.05, 'sine', 0.05, this.sfxGain);
      this.noise(0.03, 850 * j, 1.6, 0.03, 'bandpass');
    }
  }

  public playEvent(ev: SimEvent): void {
    if (!this.ctx || this.muted) return;
    const j = this.jitter();
    switch (ev.type) {
      case 'footstep':
        this.playFootstep(ev.material);
        break;
      case 'jump':
        this.tone(280 * j, 520 * j, 0.13, 'sine', 0.12, this.sfxGain);
        break;
      case 'double_jump':
        this.tone(392 * j, 784 * j, 0.15, 'sine', 0.13, this.sfxGain, 0, true);
        this.tone(587 * j, 987 * j, 0.12, 'triangle', 0.07, this.sfxGain, 0.025);
        break;
      case 'land':
        this.tone(120 * j, 58, 0.08, 'sine', 0.1 * (ev.intensity ?? 0.6), this.sfxGain);
        this.noise(0.045, ev.material === 'snow' ? 2200 : 720, 1.2, 0.05 * (ev.intensity ?? 0.6));
        break;
      case 'dash':
        this.noise(0.13, 1400 * j, 0.9, 0.12, 'bandpass');
        this.tone(480, 240, 0.12, 'sine', 0.07, this.sfxGain);
        break;
      case 'nail_fire':
        this.tone(740 * j, 390 * j, 0.085, 'triangle', 0.09, this.sfxGain);
        this.noise(0.04, 3200, 2.2, 0.06, 'bandpass');
        break;
      case 'nail_stick':
        this.tone(330 * j, 140, 0.09, 'triangle', 0.13, this.sfxGain, 0, true);
        this.tone(1046 * j, 880, 0.07, 'sine', 0.07, this.sfxGain);
        break;
      case 'nail_pin':
        this.tone(523 * j, 784 * j, 0.14, 'triangle', 0.13, this.sfxGain, 0, true);
        this.tone(784 * j, 1174 * j, 0.18, 'sine', 0.11, this.sfxGain, 0.025, true);
        break;
      case 'nail_recall':
        this.tone(784, 392, 0.15, 'sine', 0.09, this.sfxGain);
        break;
      case 'hammer_swing':
        this.noise(0.12, 580 * j, 1.0, 0.13, 'bandpass');
        break;
      case 'hammer_smash':
        this.tone(135 * j, 46, 0.2, 'triangle', 0.22, this.sfxGain, 0, true);
        this.noise(0.1, 1100, 0.8, 0.16, 'lowpass');
        break;
      case 'glass_shatter':
        for (let k = 0; k < 4; k++) {
          this.tone((1320 + k * 360) * j, 880 + k * 190, 0.14 + k * 0.03, 'sine', 0.08, this.sfxGain, k * 0.028, true);
        }
        this.noise(0.18, 3600, 1.0, 0.14, 'highpass');
        break;
      case 'hook_latch':
        this.tone(523 * j, 880 * j, 0.11, 'sine', 0.12, this.sfxGain);
        break;
      case 'hook_release':
        this.tone(440 * j, 784 * j, 0.14, 'sine', 0.12, this.sfxGain, 0, true);
        break;
      case 'switch_hit':
        this.tone(523.25 * j, 659.25 * j, 0.14, 'sine', 0.13, this.sfxGain, 0, true);
        this.tone(783.99 * j, 1046.5 * j, 0.18, 'triangle', 0.11, this.sfxGain, 0.04, true);
        break;
      case 'seesaw_launch':
        this.tone(261.63, 783.99, 0.26, 'sine', 0.14, this.sfxGain, 0, true);
        this.tone(392.0, 1046.5, 0.22, 'triangle', 0.1, this.sfxGain, 0.03, true);
        break;
      case 'magnet_pulse':
        this.tone(260 * j, 440 * j, 0.2, 'sine', 0.11, this.sfxGain, 0, true);
        break;
      case 'magnet_launch':
        this.tone(220, 660, 0.26, 'sine', 0.13, this.sfxGain, 0, true);
        this.tone(330, 990, 0.22, 'triangle', 0.11, this.sfxGain, 0.03, true);
        break;
      case 'polarity_flip':
        this.tone(587, 880, 0.11, 'sine', 0.1, this.sfxGain);
        break;
      case 'time_rewind':
        [659.25, 587.33, 523.25, 440].forEach((f, i) =>
          this.tone(f, f * 1.12, 0.14, 'sine', 0.085, this.sfxGain, i * 0.045, true)
        );
        break;
      case 'time_freeze':
        this.tone(1046.5, 523.25, 0.42, 'sine', 0.14, this.sfxGain, 0, true);
        this.tone(1567.98, 783.99, 0.32, 'triangle', 0.07, this.sfxGain, 0.03, true);
        break;
      case 'clone_spawn':
        this.tone(392, 784, 0.22, 'sine', 0.12, this.sfxGain, 0, true);
        break;
      case 'clone_swap':
        this.tone(784, 392, 0.16, 'sine', 0.12, this.sfxGain, 0, true);
        this.tone(523, 1046, 0.16, 'sine', 0.09, this.sfxGain, 0.04, true);
        break;
      case 'icicle_drop':
        this.tone(1400, 620, 0.18, 'sine', 0.08, this.sfxGain, 0, true);
        break;
      case 'checkpoint':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          this.tone(f, f, 0.32, 'sine', 0.12, this.sfxGain, i * 0.07, true)
        );
        break;
      case 'portal_enter':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
          this.tone(f, f * 1.02, 0.34, 'sine', 0.13, this.sfxGain, i * 0.055, true)
        );
        break;
      case 'collect_spark':
        this.tone(880 * j, 1318.5 * j, 0.16, 'sine', 0.1, this.sfxGain, 0, true);
        break;
      case 'collect_star':
        [587.33, 739.99, 880, 1174.66].forEach((f, i) =>
          this.tone(f, f, 0.35, 'sine', 0.13, this.sfxGain, i * 0.06, true)
        );
        break;
      case 'player_death':
        this.tone(330, 146, 0.26, 'sine', 0.13, this.sfxGain, 0, true);
        break;
      case 'bubble_respawn':
        this.tone(440, 880, 0.2, 'sine', 0.12, this.sfxGain, 0, true);
        break;
      case 'boss_roar':
        this.tone(110, 58, 0.42, 'triangle', 0.18, this.sfxGain, 0, true);
        break;
      case 'boss_hit':
        this.tone(170, 52, 0.26, 'triangle', 0.18, this.sfxGain, 0, true);
        this.noise(0.15, 1000, 0.7, 0.18, 'lowpass');
        break;
      case 'boss_stun':
        [440, 392, 349, 293].forEach((f, i) => this.tone(f, f * 0.92, 0.2, 'sine', 0.12, this.sfxGain, i * 0.06));
        break;
      case 'boss_defeat':
      case 'chapter_clear':
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
          this.tone(f, f, 0.55, 'sine', 0.15, this.sfxGain, i * 0.09, true)
        );
        break;
      case 'shockwave':
        this.tone(95, 38, 0.3, 'sine', 0.22, this.sfxGain);
        this.noise(0.22, 400, 0.8, 0.14, 'lowpass');
        break;
      case 'emote':
        this.tone(659.25, 880, 0.11, 'sine', 0.1, this.sfxGain);
        break;
      case 'mg_hit':
        this.tone(523.25 * j, 783.99 * j, 0.12, 'sine', 0.13, this.sfxGain);
        break;
      case 'mg_miss':
        this.tone(240, 146, 0.18, 'sine', 0.11, this.sfxGain);
        break;
      case 'mg_round':
        [440, 554.37, 659.25].forEach((f, i) => this.tone(f, f, 0.24, 'sine', 0.13, this.sfxGain, i * 0.07, true));
        break;
    }
  }
}
