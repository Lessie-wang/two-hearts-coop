import { getSkillLabels } from '@shared/constants';
import { CHAPTER_CARDS } from '@shared/levels';
import type { ChapterId, ClearStats, EmoteType, Role, RoomStatePayload, WorldState } from '@shared/types';
import type { CameraViewMode } from '../render3d/Renderer3D';

export type ScreenName = 'title' | 'lobby' | 'playing' | 'paused' | 'cleared';

export interface UIActions {
  onCreateRoom: (name: string, preferredRole: Role) => void;
  onJoinRoom: (code: string, name: string) => void;
  onStartLocalSolo: (preferredRole: Role) => void;
  onStartLocalDual: () => void;
  onSwapRole: () => void;
  onSelectChapter: (id: ChapterId) => void;
  onStartGame: () => void;
  onToggleMute: () => void;
  onToggleViewMode: () => void;
  onCycleOrientation: () => void;
  onSwitchActiveRole: () => void;
  onSummonPartner: () => void;
  onEmote: (emote: EmoteType) => void;
  onPause: () => void;
  onResume: () => void;
  onRestartCheckpoint: () => void;
  onReturnLobby: () => void;
  onReturnTitle: () => void;
  onNextChapter: () => void;
}

export class UIController {
  private root: HTMLElement;
  private actions: UIActions;
  private screen: ScreenName = 'title';
  private toastTimer: number | null = null;
  private preferredRole: Role = 'p1';

  public joyBaseEl: HTMLElement | null = null;
  public joyKnobEl: HTMLElement | null = null;
  public camLookPadEl: HTMLElement | null = null;
  public btnJumpEl: HTMLElement | null = null;
  public btnS1El: HTMLElement | null = null;
  public btnS2El: HTMLElement | null = null;

  constructor(root: HTMLElement, actions: UIActions) {
    this.root = root;
    this.actions = actions;
    this.buildDOM();
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <button id="btn-orient-float" class="orient-float-btn hidden" type="button" title="翻转横屏">
        ↻ 横屏
      </button>

      <div id="ui-toast" class="ui-toast hidden"></div>

      <!-- TITLE SCREEN -->
      <section id="screen-title" class="overlay-screen">
        <div class="title-wrap">
          <h1 class="game-title">双人成旅</h1>
          <div class="game-subtitle">TWO HEARTS</div>

          <div class="title-actions diorama-card">
            <div class="role-pick-row">
              <button id="btn-pick-p1" class="role-pick-btn is-active" type="button">
                <span class="rp-dot p1"></span>
                <span>星凛 · 钉枪</span>
              </button>
              <button id="btn-pick-p2" class="role-pick-btn" type="button">
                <span class="rp-dot p2"></span>
                <span>小梅 · 巨锤</span>
              </button>
            </div>

            <div class="name-row">
              <input id="inp-player-name" type="text" maxlength="12" placeholder="输入昵称（选填）" value="" />
            </div>

            <button id="btn-create-room" class="btn-primary">创建联机房间</button>
            <div class="join-row">
              <input id="inp-room-code" type="text" maxlength="4" placeholder="4位房间码" />
              <button id="btn-join-room" class="btn-brass">加入</button>
            </div>
            <div class="local-row">
              <button id="btn-local-solo" class="btn-ghost">单人畅玩</button>
              <button id="btn-local-dual" class="btn-ghost">同屏双人</button>
            </div>
          </div>
        </div>
      </section>

      <!-- ROOM LOBBY -->
      <section id="screen-lobby" class="overlay-screen hidden">
        <div class="diorama-card lobby-panel">
          <div class="lobby-header">
            <div class="lobby-room-pill">
              <span class="label-chip">房间</span>
              <span id="lobby-code" class="room-code">----</span>
            </div>
            <div class="lobby-header-btns">
              <button id="btn-copy-link" class="btn-brass btn-sm">复制链接</button>
              <button id="btn-lobby-back" class="btn-ghost btn-sm">退出</button>
            </div>
          </div>

          <div id="lobby-lan-hint" class="lan-hint hidden"></div>

          <div class="lobby-roles">
            <div id="role-card-p1" class="role-card p1">
              <div class="role-avatar">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#35d0dc" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h12l4-2-4-2H4z"/><path d="M7 12v4a1 1 0 0 0 1 1h2"/><path d="M19 10h2"/></svg>
              </div>
              <div class="role-info">
                <strong>星凛</strong>
                <span id="role-p1-player">等待加入</span>
              </div>
            </div>
            <button id="btn-swap-role" class="btn-brass btn-swap" title="互换角色">⇄</button>
            <div id="role-card-p2" class="role-card p2">
              <div class="role-avatar">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ff7aa2" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5l5 5-3 3-5-5z"/><path d="M11 8L5 14l2 2 6-6"/><path d="M4 19l3-3"/></svg>
              </div>
              <div class="role-info">
                <strong>小梅</strong>
                <span id="role-p2-player">等待加入</span>
              </div>
            </div>
          </div>

          <div class="chapter-grid" id="lobby-chapters"></div>

          <div class="lobby-footer">
            <span id="lobby-status-text" class="lobby-status">1/2 等待好友</span>
            <button id="btn-start-game" class="btn-primary">开始游戏 ▶</button>
          </div>
        </div>
      </section>

      <!-- HUD -->
      <header id="game-hud" class="game-hud hidden">
        <div class="hud-left">
          <div class="hud-pill"><span id="hud-chapter">木工阁楼</span></div>
          <div class="hud-pill hud-stars" id="hud-stars">★ 0/3</div>
          <div class="hud-pill hud-net hidden" id="hud-net">--</div>
        </div>
        <div class="hud-center" id="hud-center-banner">
          <div id="boss-hud-wrap" class="boss-hp-bar hidden">
            <div id="boss-hp-fill" class="boss-hp-fill" style="width:100%"></div>
            <span id="boss-hp-lbl">吸尘巨兽</span>
          </div>
        </div>
        <div class="hud-right">
          <button id="btn-switch-role" class="hud-btn hidden" title="切换角色 (Tab)">星凛 ⇄</button>
          <button id="btn-summon-partner" class="hud-btn hidden" title="召集队友 (C)">集合</button>
          <button id="btn-hud-view" class="hud-btn" title="切换分屏 / 单屏 (V)">分屏</button>
          <button id="btn-hud-orient" class="hud-btn hidden" title="翻转横屏">↻</button>
          <button id="btn-hud-mute" class="hud-btn hud-icon-btn" title="静音">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff4da" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9 9 0 0 1 0 13.6"/></svg>
          </button>
          <button id="btn-hud-pause" class="hud-btn hud-icon-btn" title="暂停">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="#fff4da"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
          </button>
        </div>
      </header>

      <!-- TOUCH & 3D CAMERA ORBIT LAYER -->
      <div id="touch-layer" class="touch-layer hidden">
        <div id="cam-look-pad" class="cam-look-pad"></div>

        <div class="emote-bar">
          <button class="emote-btn" data-emote="here">过来</button>
          <button class="emote-btn" data-emote="ready">准备</button>
          <button class="emote-btn" data-emote="help">帮我</button>
          <button class="emote-btn" data-emote="nice">漂亮</button>
        </div>

        <div id="joy-base" class="joy-base">
          <div id="joy-knob" class="joy-knob"></div>
        </div>

        <div class="action-cluster">
          <button id="btn-touch-s2" class="touch-btn btn-s2">
            <span class="btn-lbl" id="lbl-s2">召回</span>
          </button>
          <button id="btn-touch-s1" class="touch-btn btn-s1">
            <span class="btn-lbl" id="lbl-s1">钉枪</span>
          </button>
          <button id="btn-touch-jump" class="touch-btn btn-jump">
            <span class="btn-lbl">跳跃</span>
          </button>
        </div>
      </div>

      <!-- PAUSE MODAL -->
      <section id="screen-paused" class="overlay-screen hidden">
        <div class="diorama-card modal-card">
          <h2>已暂停</h2>
          <p class="modal-tip">
            WASD 移动 · 拖拽/QE 视角 · 空格 跳跃 · 左键/F 主技能 · G 副技能 · Tab 切角色 · V 分屏
          </p>
          <div class="modal-btns">
            <button id="btn-resume" class="btn-primary">继续游戏</button>
            <button id="btn-restart-cp" class="btn-brass">回到存档旗</button>
            <button id="btn-pause-lobby" class="btn-ghost">选择章节</button>
            <button id="btn-pause-title" class="btn-ghost">主菜单</button>
          </div>
        </div>
      </section>

      <!-- CLEAR / VICTORY MODAL -->
      <section id="screen-cleared" class="overlay-screen hidden">
        <div class="diorama-card modal-card clear-card">
          <div id="clear-rating" class="clear-rating">S</div>
          <h2 id="clear-title">章节完成</h2>
          <div id="clear-stats" class="clear-stats"></div>
          <div class="modal-btns">
            <button id="btn-next-chapter" class="btn-primary">下一章 ▶</button>
            <button id="btn-replay-chapter" class="btn-brass">再玩一次</button>
            <button id="btn-clear-lobby" class="btn-ghost">返回房间</button>
          </div>
        </div>
      </section>
    `;

    const thumbMap: Record<ChapterId, string> = {
      ch1_shed: '/assets/backdrops/bg_shed.jpg',
      ch2_snowglobe: '/assets/backdrops/bg_snowglobe.jpg',
      ch3_clockwork: '/assets/backdrops/bg_clockwork.jpg',
      ch4_boss: '/assets/backdrops/bg_boss.jpg',
      mg_rope: '/assets/backdrops/mg_rope.jpg',
      mg_whack: '/assets/backdrops/mg_whack.jpg',
    };
    const grid = this.root.querySelector('#lobby-chapters') as HTMLElement;
    grid.innerHTML = CHAPTER_CARDS.map(
      (c) => `
      <button class="chapter-card" data-chapter="${c.id}" style="--thumb:url('${thumbMap[c.id]}')">
        <span class="ch-badge ${c.kind}">${c.badge}</span>
        <strong>${c.title}</strong>
        <small>${c.subtitle}</small>
      </button>
    `
    ).join('');

    grid.querySelectorAll('.chapter-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.chapter as ChapterId;
        this.actions.onSelectChapter(id);
      });
    });

    this.joyBaseEl = this.root.querySelector('#joy-base');
    this.joyKnobEl = this.root.querySelector('#joy-knob');
    this.camLookPadEl = this.root.querySelector('#cam-look-pad');
    this.btnJumpEl = this.root.querySelector('#btn-touch-jump');
    this.btnS1El = this.root.querySelector('#btn-touch-s1');
    this.btnS2El = this.root.querySelector('#btn-touch-s2');

    // Upfront Role Picker on Title Screen!
    const pickP1 = this.root.querySelector('#btn-pick-p1') as HTMLElement;
    const pickP2 = this.root.querySelector('#btn-pick-p2') as HTMLElement;
    const setRolePick = (r: Role) => {
      this.preferredRole = r;
      pickP1.classList.toggle('is-active', r === 'p1');
      pickP2.classList.toggle('is-active', r === 'p2');
    };
    pickP1.addEventListener('click', () => setRolePick('p1'));
    pickP2.addEventListener('click', () => setRolePick('p2'));

    const getCustomName = () => {
      const raw = (this.root.querySelector('#inp-player-name') as HTMLInputElement).value.trim();
      if (!raw || raw === '冒险少女' || raw === '冒险家') return '';
      return raw;
    };
    const getCode = () => (this.root.querySelector('#inp-room-code') as HTMLInputElement).value.trim().toUpperCase();

    this.root.querySelector('#btn-create-room')?.addEventListener('click', () => {
      const custom = getCustomName();
      this.actions.onCreateRoom(custom || (this.preferredRole === 'p1' ? '星凛' : '小梅'), this.preferredRole);
    });
    this.root.querySelector('#btn-join-room')?.addEventListener('click', () => {
      const code = getCode();
      if (!code) {
        this.showToast('请输入 4 位房间码');
        return;
      }
      // Pass empty string when user didn't type a custom name so server auto-names them after their assigned role (星凛 / 小梅)!
      this.actions.onJoinRoom(code, getCustomName());
    });
    this.root.querySelector('#btn-local-solo')?.addEventListener('click', () => {
      this.actions.onStartLocalSolo(this.preferredRole);
    });
    this.root.querySelector('#btn-local-dual')?.addEventListener('click', () => this.actions.onStartLocalDual());
    this.root.querySelector('#btn-swap-role')?.addEventListener('click', () => this.actions.onSwapRole());
    this.root.querySelector('#btn-start-game')?.addEventListener('click', () => this.actions.onStartGame());
    this.root.querySelector('#btn-lobby-back')?.addEventListener('click', () => this.actions.onReturnTitle());
    this.root.querySelector('#btn-copy-link')?.addEventListener('click', () => this.copyInviteLink());

    this.root.querySelector('#btn-hud-mute')?.addEventListener('click', () => this.actions.onToggleMute());
    this.root.querySelector('#btn-hud-view')?.addEventListener('click', () => this.actions.onToggleViewMode());
    this.root.querySelector('#btn-hud-orient')?.addEventListener('click', () => this.actions.onCycleOrientation());
    this.root.querySelector('#btn-orient-float')?.addEventListener('click', () => this.actions.onCycleOrientation());
    this.root.querySelector('#btn-hud-pause')?.addEventListener('click', () => this.actions.onPause());
    this.root.querySelector('#btn-switch-role')?.addEventListener('click', () => this.actions.onSwitchActiveRole());
    this.root.querySelector('#btn-summon-partner')?.addEventListener('click', () => this.actions.onSummonPartner());

    this.root.querySelectorAll('.emote-btn').forEach((b) => {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const em = (b as HTMLElement).dataset.emote as EmoteType;
        this.actions.onEmote(em);
      });
    });

    this.root.querySelector('#btn-resume')?.addEventListener('click', () => this.actions.onResume());
    this.root.querySelector('#btn-restart-cp')?.addEventListener('click', () => this.actions.onRestartCheckpoint());
    this.root.querySelector('#btn-pause-lobby')?.addEventListener('click', () => this.actions.onReturnLobby());
    this.root.querySelector('#btn-pause-title')?.addEventListener('click', () => this.actions.onReturnTitle());

    this.root.querySelector('#btn-next-chapter')?.addEventListener('click', () => this.actions.onNextChapter());
    this.root.querySelector('#btn-replay-chapter')?.addEventListener('click', () => this.actions.onRestartCheckpoint());
    this.root.querySelector('#btn-clear-lobby')?.addEventListener('click', () => this.actions.onReturnLobby());

    const isMobile =
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      Math.min(window.innerWidth, window.innerHeight) <= 560;
    this.root.querySelector('#btn-orient-float')?.classList.toggle('hidden', !isMobile);
    this.root.querySelector('#btn-hud-orient')?.classList.toggle('hidden', !isMobile);

    const params = new URLSearchParams(location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      const inp = this.root.querySelector('#inp-room-code') as HTMLInputElement;
      inp.value = roomParam.toUpperCase().slice(0, 4);
    }
  }

  private lastInviteUrl = '';

  private copyInviteLink(): void {
    const url = this.lastInviteUrl || location.href;
    navigator.clipboard?.writeText(url).then(
      () => this.showToast('已复制房间链接'),
      () => this.showToast(url)
    );
  }

  public showToast(msg: string): void {
    const el = this.root.querySelector('#ui-toast') as HTMLElement;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.add('hidden'), 1900);
  }

  public setViewModeLabel(mode: CameraViewMode): void {
    const b = this.root.querySelector('#btn-hud-view') as HTMLElement | null;
    if (b) b.textContent = mode === 'split' ? '分屏' : '单屏';
  }

  public setScreen(screen: ScreenName, touchVisible = false): void {
    this.screen = screen;
    const show = (id: string, on: boolean) => {
      this.root.querySelector(id)?.classList.toggle('hidden', !on);
    };
    show('#screen-title', screen === 'title');
    show('#screen-lobby', screen === 'lobby');
    show('#screen-paused', screen === 'paused');
    show('#screen-cleared', screen === 'cleared');
    show('#game-hud', screen === 'playing' || screen === 'paused');
    show('#touch-layer', screen === 'playing' && touchVisible);
    const isMobile =
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      Math.min(window.innerWidth, window.innerHeight) <= 560;
    show('#btn-orient-float', isMobile && (screen === 'title' || screen === 'lobby'));
  }

  public setTouchVisible(visible: boolean): void {
    if (this.screen !== 'playing') return;
    this.root.querySelector('#touch-layer')?.classList.toggle('hidden', !visible);
  }

  public setMuteIcon(muted: boolean): void {
    const b = this.root.querySelector('#btn-hud-mute');
    if (b) {
      b.innerHTML = muted
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ff99aa" stroke-width="2.2" stroke-linecap="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#fff4da" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9 9 0 0 1 0 13.6"/></svg>';
    }
  }

  public updateLobby(room: RoomStatePayload, localRole: Role): void {
    const codeEl = this.root.querySelector('#lobby-code');
    if (codeEl) codeEl.textContent = room.code;

    const p1 = room.members.find((m) => m.role === 'p1');
    const p2 = room.members.find((m) => m.role === 'p2');
    const p1El = this.root.querySelector('#role-p1-player');
    const p2El = this.root.querySelector('#role-p2-player');
    if (p1El) p1El.textContent = p1 ? `${p1.name}${p1.connected ? '' : ' · 离线'}` : '等待加入';
    if (p2El) p2El.textContent = p2 ? `${p2.name}${p2.connected ? '' : ' · 离线'}` : '等待加入';

    this.root.querySelector('#role-card-p1')?.classList.toggle('is-me', localRole === 'p1');
    this.root.querySelector('#role-card-p2')?.classList.toggle('is-me', localRole === 'p2');

    this.root.querySelectorAll('.chapter-card').forEach((card) => {
      card.classList.toggle('is-selected', (card as HTMLElement).dataset.chapter === room.chapterId);
    });

    const shareUrl = room.lanUrls?.[0] || `${location.origin}/?room=${room.code}`;
    this.lastInviteUrl = shareUrl;
    this.root.querySelector('#lobby-lan-hint')?.classList.add('hidden');

    const status = this.root.querySelector('#lobby-status-text');
    if (status) {
      status.textContent = room.members.length >= 2 ? '双人就绪' : `${room.members.length}/2 等待好友`;
    }
  }

  public updateHud(
    world: WorldState,
    activeRole: Role,
    mode: 'online' | 'solo_switch' | 'local_dual',
    rttMs: number,
    connected: boolean,
    isP2P = false
  ): void {
    const chMeta = CHAPTER_CARDS.find((c) => c.id === world.chapterId);
    const chEl = this.root.querySelector('#hud-chapter');
    if (chEl && chMeta) chEl.textContent = chMeta.title;

    const stars = world.collectibles.filter((c) => c.kind === 'star_gear' && c.collected).length;
    const totalStars = world.collectibles.filter((c) => c.kind === 'star_gear').length;
    const starEl = this.root.querySelector('#hud-stars');
    if (starEl) {
      if (world.boss) {
        starEl.textContent = `阶段 ${world.boss.phase}/3 · HP ${Math.ceil(world.boss.hp)}`;
      } else if (world.ropeGame) {
        starEl.textContent = `第${world.ropeGame.round}局 · ${world.ropeGame.p1Rounds}:${world.ropeGame.p2Rounds}`;
      } else if (world.whackGame) {
        starEl.textContent = `${Math.ceil(world.whackGame.timeLeft)}s · ${world.players.p1.score}:${world.players.p2.score}`;
      } else {
        starEl.textContent = `★ ${stars}/${totalStars}`;
      }
    }

    const netEl = this.root.querySelector('#hud-net') as HTMLElement;
    if (mode === 'online') {
      netEl.classList.remove('hidden');
      netEl.textContent = connected ? (isP2P ? `⚡ ${rttMs}ms` : `${rttMs}ms`) : '重连中';
    } else {
      netEl.classList.add('hidden');
    }

    const bossWrap = this.root.querySelector('#boss-hud-wrap') as HTMLElement | null;
    if (bossWrap) {
      if (world.boss && world.boss.state !== 'defeated') {
        bossWrap.classList.remove('hidden');
        const pct = Math.max(0, (world.boss.hp / world.boss.maxHp) * 100);
        const fill = this.root.querySelector('#boss-hp-fill') as HTMLElement | null;
        const lbl = this.root.querySelector('#boss-hp-lbl') as HTMLElement | null;
        if (fill) fill.style.width = `${pct.toFixed(1)}%`;
        if (lbl) lbl.textContent = `吸尘巨兽 · P${world.boss.phase}`;
      } else {
        bossWrap.classList.add('hidden');
      }
    }

    const swBtn = this.root.querySelector('#btn-switch-role') as HTMLElement;
    const sumBtn = this.root.querySelector('#btn-summon-partner') as HTMLElement;
    if (mode === 'solo_switch') {
      swBtn.classList.remove('hidden');
      swBtn.textContent = activeRole === 'p1' ? '星凛 ⇄' : '小梅 ⇄';
      sumBtn.classList.remove('hidden');
    } else {
      swBtn.classList.add('hidden');
      sumBtn.classList.add('hidden');
    }

    const labels = getSkillLabels(world.chapterId, activeRole);
    const l1 = this.root.querySelector('#lbl-s1');
    const l2 = this.root.querySelector('#lbl-s2');
    if (l1) l1.textContent = labels.s1;
    if (l2) l2.textContent = labels.s2;
  }

  public showClear(world: WorldState, stats: ClearStats | null): void {
    const ratingEl = this.root.querySelector('#clear-rating') as HTMLElement;
    const titleEl = this.root.querySelector('#clear-title') as HTMLElement;
    const statsEl = this.root.querySelector('#clear-stats') as HTMLElement;
    const nextBtn = this.root.querySelector('#btn-next-chapter') as HTMLElement;

    if (world.ropeGame) {
      ratingEl.textContent = '🏆';
      titleEl.textContent = world.ropeGame.matchWinner === 'p1' ? '星凛赢得拔河大赛！' : '小梅赢得拔河大赛！';
      statsEl.innerHTML = `<div><span>最终局分</span><strong>${world.ropeGame.p1Rounds} : ${world.ropeGame.p2Rounds}</strong></div>`;
      nextBtn.classList.add('hidden');
      this.setScreen('cleared');
      return;
    }

    if (world.whackGame) {
      ratingEl.textContent = '🏆';
      const w = world.whackGame.matchWinner;
      titleEl.textContent = w === 'draw' ? '平局激战！' : w === 'p1' ? '星凛赢得打地鼠！' : '小梅赢得打地鼠！';
      statsEl.innerHTML = `<div><span>最终得分</span><strong>${world.players.p1.score} : ${world.players.p2.score}</strong></div>`;
      nextBtn.classList.add('hidden');
      this.setScreen('cleared');
      return;
    }

    if (stats) {
      ratingEl.textContent = stats.rating;
      titleEl.textContent = world.status === 'victory' ? '终章完成' : '章节完成';
      statsEl.innerHTML = `
        <div><span>用时</span><strong>${stats.timeSec}s</strong></div>
        <div><span>失误</span><strong>${stats.deaths}</strong></div>
        <div><span>星章</span><strong>${stats.starGears}/${stats.totalStarGears}</strong></div>
        <div><span>连携</span><strong>${stats.synergyCombos}</strong></div>
      `;
      nextBtn.classList.toggle('hidden', !stats.nextChapter);
    }
    this.setScreen('cleared');
  }
}
