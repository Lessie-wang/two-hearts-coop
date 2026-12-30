import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = path.resolve('tests/e2e/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error('Wrangler dev server did not become healthy in time');
}

async function main() {
  const serverProc = spawn(
    'node',
    ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--local', '--ip', '127.0.0.1'],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    }
  );
  let serverLog = '';
  serverProc.stdout.on('data', (d) => (serverLog += d.toString()));
  serverProc.stderr.on('data', (d) => (serverLog += d.toString()));

  let browser;
  try {
    const health = await waitForServer(BASE);
    console.log('[e2e-cf] Health:', health);
    assert(health.ok && health.runtime === 'cloudflare-workers', `Unexpected health: ${JSON.stringify(health)}`);

    // 0. Verify HTTP/2-3 Fast-RPC Fallback Endpoint (/api/room-rpc/:code) directly on Cloudflare Durable Object!
    const rpcCreateRes = await fetch(`${BASE}/api/room-rpc/RPCT`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgs: [{ type: 'create_room', name: 'HTTPFallbackP1', preferredRole: 'p1', chapterId: 'ch1_shed' }],
      }),
    });
    assert(rpcCreateRes.ok, `Expected HTTP 200 from /api/room-rpc/RPCT, got ${rpcCreateRes.status}`);
    const rpcCreateJson = await rpcCreateRes.json();
    const rpcWelcome = (rpcCreateJson.messages || []).find((m) => m.type === 'welcome');
    assert(
      rpcWelcome && rpcWelcome.code === 'RPCT' && rpcWelcome.token,
      `Expected welcome from HTTP-RPC fallback, got ${JSON.stringify(rpcCreateJson)}`
    );
    const rpcJoinRes = await fetch(`${BASE}/api/room-rpc/RPCT`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgs: [{ type: 'join_room', code: 'RPCT', name: 'HTTPFallbackP2' }, { type: 'start_game' }],
      }),
    });
    const rpcJoinJson = await rpcJoinRes.json();
    assert(
      (rpcJoinJson.messages || []).some((m) => m.type === 'world_snapshot'),
      `Expected world_snapshot over HTTP-RPC fallback, got ${JSON.stringify(rpcJoinJson).slice(0, 240)}`
    );
    console.log('[e2e-cf] HTTP/2-3 Fast-RPC fallback (/api/room-rpc/RPCT) verified!');

    browser = await chromium.launch({
      executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--use-gl=angle',
        '--use-angle=metal',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });

    const errors = [];
    const failedAssets = [];
    const ctx1 = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
    const ctx2 = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
    const ctxPortrait = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const ctxDesktop = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: false });
    const p1 = await ctx1.newPage();
    const p2 = await ctx2.newPage();
    const portraitPhone = await ctxPortrait.newPage();
    const desk = await ctxDesktop.newPage();

    for (const [label, page] of [
      ['P1', p1],
      ['P2', p2],
      ['PORTRAIT_PHONE', portraitPhone],
      ['DESK', desk],
    ]) {
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${label} console.error: ${m.text()}`);
      });
      page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
      page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('favicon')) {
          failedAssets.push(`${label} HTTP ${res.status()} ${res.url()}`);
        }
      });
    }

    // 1. Live 3D Title Screen with GLB Characters & Role Picker
    await p1.goto(BASE, { waitUntil: 'networkidle' });
    await p1.waitForTimeout(900);
    const titleState = await p1.evaluate(() => window.__GAME_DEBUG__.getState());
    assert(titleState.webgl === true, 'WebGL failed to initialize in Chrome!');
    await p1.screenshot({ path: path.join(SHOTS, '00_title.png') });

    // 1b. Portrait-Locked Mobile Phone (390x844, e.g. WeChat / In-App WebView): Auto 90-deg Forced-Landscape & Rotated Thumbstick!
    await portraitPhone.goto(BASE, { waitUntil: 'networkidle' });
    await portraitPhone.waitForTimeout(600);
    const portTitleState = await portraitPhone.evaluate(() => window.__GAME_DEBUG__.getState());
    console.log('[e2e-cf] Portrait-locked phone auto-landscape:', portTitleState.orientation);
    assert(
      portTitleState.orientation.rotDeg === 90 &&
        portTitleState.orientation.width === 844 &&
        portTitleState.orientation.height === 390,
      `Expected 390x844 phone to auto-rotate #app into 844x390 (+90deg), got ${JSON.stringify(portTitleState.orientation)}`
    );
    await portraitPhone.click('#btn-local-solo');
    await portraitPhone.waitForSelector('#game-hud:not(.hidden)', { timeout: 8000 });
    await portraitPhone.waitForTimeout(350);

    // Drag virtual thumbstick toward physical landscape UP (+clientX on +90deg rotated screen) -> character MUST run forward (-Z)!
    const joyRect = await portraitPhone.locator('#joy-base').boundingBox();
    assert(joyRect !== null, 'Expected #joy-base visible in forced-landscape mobile view!');
    const jcx = joyRect.x + joyRect.width / 2;
    const jcy = joyRect.y + joyRect.height / 2;
    await portraitPhone.mouse.move(jcx, jcy);
    await portraitPhone.mouse.down();
    await portraitPhone.mouse.move(jcx + 42, jcy, { steps: 4 });
    await portraitPhone.waitForTimeout(420);
    await portraitPhone.screenshot({ path: path.join(SHOTS, '00b_mobile_forced_landscape.png') });
    await portraitPhone.mouse.up();
    const portPlayState = await portraitPhone.evaluate(() => window.__GAME_DEBUG__.getState());
    console.log('[e2e-cf] Portrait-locked phone thumbstick forward result:', portPlayState.p1);
    assert(
      portPlayState.p1.z < 14.8,
      `Expected physical landscape-UP thumb swipe on 90deg forced-landscape phone to move forward from z=15.8 (z < 14.8), got z=${portPlayState.p1.z}`
    );

    // 2. Two Phones Online via Cloudflare Durable Object Room
    await p1.click('#btn-create-room');
    await p1.waitForSelector('#screen-lobby:not(.hidden)', { timeout: 8000 });
    await p1.waitForTimeout(400);
    const code = await p1.evaluate(() => window.__GAME_DEBUG__.getRoomCode());
    assert(code && code.length === 4, `Expected 4-char room code, got: ${code}`);
    console.log('[e2e-cf] Durable Object room created:', code);

    await p2.goto(`${BASE}/?room=${code}`, { waitUntil: 'networkidle' });
    await p2.waitForTimeout(350);
    await p2.click('#btn-join-room');
    await p2.waitForSelector('#screen-lobby:not(.hidden)', { timeout: 8000 });
    await p1.waitForTimeout(550);
    await p1.screenshot({ path: path.join(SHOTS, '01_lobby.png') });

    // 3. Start Chapter 1 Online: Independent 3D Mobile Follow Cameras + May's Giant Warhammer Glass Shatter!
    await p1.click('#btn-start-game');
    await p1.waitForSelector('#game-hud:not(.hidden)', { timeout: 8000 });
    await p2.waitForSelector('#game-hud:not(.hidden)', { timeout: 8000 });
    await p1.waitForTimeout(700);

    // P2 (May) runs forward in 3D (-Z) from z=15.8 up to z1_glass (z = 10.8)
    await p2.keyboard.down('KeyW');
    await p2.waitForTimeout(850);
    await p2.keyboard.up('KeyW');

    // May swings Giant Warhammer to shatter 3D cracked glass!
    await p2.keyboard.press('KeyF');
    await p2.waitForTimeout(160);
    await p2.screenshot({ path: path.join(SHOTS, '02b_p2_phone_follow.png') });

    // P1 (Cody) runs forward + right in 3D, orbits camera right, and fires 3D Nailgun!
    await p1.keyboard.down('KeyW');
    await p1.keyboard.down('KeyD');
    await p1.keyboard.down('KeyE');
    await p1.waitForTimeout(350);
    await p1.keyboard.up('KeyD');
    await p1.keyboard.up('KeyE');
    await p1.waitForTimeout(550);
    await p1.keyboard.up('KeyW');
    await p1.keyboard.press('KeyF');
    await p1.waitForTimeout(350);
    await p1.screenshot({ path: path.join(SHOTS, '02a_p1_phone_follow.png') });

    const s1 = await p1.evaluate(() => window.__GAME_DEBUG__.getState());
    const s2 = await p2.evaluate(() => window.__GAME_DEBUG__.getState());
    console.log('[e2e-cf] Online 3D DO sync:', { s1, s2 });

    assert(s1.role === 'p1' && s2.role === 'p2', `Expected roles p1/p2, got ${s1.role}/${s2.role}`);
    assert(s1.camera.viewMode === 'single' && s2.camera.viewMode === 'single', 'Expected single 3rd-person follow on each phone');
    assert(
      s1.p1.z < 14.5 && s1.p1.x > -0.2 && s2.p2.z < 13.5,
      `Expected camera-relative 3D movement from z=15.8, got p1=(${s1.p1.x},${s1.p1.z}) p2=(${s2.p2.x},${s2.p2.z})`
    );
    assert(s1.intactGlass === 1 && s2.intactGlass === 1, `Expected May Giant Warhammer to shatter warmup glass (2->1), got ${s1.intactGlass}/${s2.intactGlass}`);
    assert(
      Math.hypot(s1.camera.p1Eye[0] - s2.camera.p2Eye[0], s1.camera.p1Eye[2] - s2.camera.p2Eye[2]) > 1.5,
      'Expected P1 phone and P2 phone to render distinct independent 3D follow camera viewpoints!'
    );

    // 4. Desktop/Tablet True It-Takes-Two Dual Split-Screen (1280x720) — Picking May (Giant Warhammer) Upfront!
    await desk.goto(BASE, { waitUntil: 'networkidle' });
    await desk.waitForTimeout(700);
    await desk.click('#btn-pick-p2'); // Pick May (Giant Warhammer) directly!
    await desk.click('#btn-local-solo');
    await desk.waitForSelector('#game-hud:not(.hidden)', { timeout: 8000 });
    await desk.waitForTimeout(500);

    // Capture close-up FRONT view of both girls (Blue Hooded Cloak Girl & Pink Teddy-Bear-Hood Cute Girl) in center of sunlit floor!
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.placePlayer('p1', -0.85, 0.05, 14.2);
      window.__GAME_DEBUG__.placePlayer('p2', 0.85, 0.05, 14.2);
    });
    await desk.keyboard.down('KeyS');
    await desk.waitForTimeout(140);
    await desk.keyboard.up('KeyS');
    await desk.keyboard.press('Tab');
    await desk.keyboard.down('KeyS');
    await desk.waitForTimeout(140);
    await desk.keyboard.up('KeyS');
    await desk.keyboard.press('Tab');
    await desk.waitForTimeout(220);
    await desk.screenshot({ path: path.join(SHOTS, '03a_girls_front_closeup.png') });
    await desk.keyboard.press('KeyR');
    await desk.waitForTimeout(120);

    // Pitch cameras upward to showcase the 4-Story 15m Vertical Spiral Grand Atrium & Floating Attic Sanctuary overhead!
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.setCameraAngles('p1', -0.22, 0.14);
      window.__GAME_DEBUG__.setCameraAngles('p2', 0.16, 0.15);
    });
    await desk.keyboard.down('KeyW');
    await desk.waitForTimeout(350);
    await desk.keyboard.up('KeyW');
    await desk.keyboard.press('KeyF');
    await desk.waitForTimeout(90);
    const deskState = await desk.evaluate(() => window.__GAME_DEBUG__.getState());
    assert(deskState.role === 'p2', `Expected upfront May selection p2, got ${deskState.role}`);
    assert(deskState.camera.viewMode === 'split', `Expected split-screen on desktop, got ${deskState.camera.viewMode}`);
    assert(deskState.p2.hammerSwingTimer > 0, 'Expected active Warhammer swing animation!');
    await desk.screenshot({ path: path.join(SHOTS, '03_split_screen_shed.png') });

    // 4a. Story 1 Co-op Dual-Lock Gate (Left Hammer Switch + Right Aerial Star-Bullseye Target + Ascending East Spiral Stairs)!
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.setCameraAngles('p1', -0.18, 0.16);
      window.__GAME_DEBUG__.setCameraAngles('p2', -0.15, 0.22);
      window.__GAME_DEBUG__.placePlayer('p1', 2.0, 0.1, 9.6);
      window.__GAME_DEBUG__.placePlayer('p2', -3.0, 0.3, 8.8);
    });
    await desk.waitForTimeout(260);
    await desk.keyboard.press('KeyF'); // May slams left co-op hammer button (1/2 unlocked!)
    await desk.waitForTimeout(260);
    await desk.screenshot({ path: path.join(SHOTS, '03_zone1_coop_dual_lock.png') });

    // 4a-2. Checkpoint Flag Respawn E2E Assertion: Activate Story 2 SE Deck cp_1 (16.8, 3.6, 1.5), fall into abyss -> respawn AT cp_1 (y=3.6m)!
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.placePlayer('p1', 16.8, 3.7, 1.5);
    });
    await desk.waitForTimeout(250);
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.placePlayer('p1', 16.8, -12.0, -10.0);
    });
    await desk.waitForFunction(() => window.__GAME_DEBUG__.getState().p1.y > 3.0, { timeout: 4000 });
    const cpRespawnState = await desk.evaluate(() => window.__GAME_DEBUG__.getState());
    console.log('[e2e-cf] Story 2 Checkpoint Flag respawn:', cpRespawnState.p1);
    assert(
      Math.abs(cpRespawnState.p1.x - 15.9) < 1.8 && Math.abs(cpRespawnState.p1.z - 1.5) < 1.5 && cpRespawnState.p1.y >= 3.5,
      `Expected dead player to respawn at activated Story 2 Checkpoint Flag (16.8, 3.6, 1.5), got (${cpRespawnState.p1.x}, ${cpRespawnState.p1.y}, ${cpRespawnState.p1.z})`
    );

    // 4b. Story 2 -> Story 3 Vertical Spring Catapult (Y = 3.6m NE Deck -> Y = 7.8m North Mezzanine)!
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.setCameraAngles('p1', 0.45, 0.22);
      window.__GAME_DEBUG__.setCameraAngles('p2', 0.35, 0.22);
      window.__GAME_DEBUG__.placePlayer('p1', 15.2, 3.75, -15.2);
      window.__GAME_DEBUG__.placePlayer('p2', 16.4, 4.1, -18.4);
    });
    await desk.waitForTimeout(350);
    const onBtnState = await desk.evaluate(() => window.__GAME_DEBUG__.getState());
    assert(onBtnState.p2.y >= 3.8, `Expected May standing ON TOP of Story 2 switch pedestal (no clipping!), got y=${onBtnState.p2.y}`);
    await desk.screenshot({ path: path.join(SHOTS, '03b_spring_catapult_zone2.png') });

    // May hammers Red Charge Button (16.4, 3.6, -18.4), steps onto Spring Pad (12.2, 3.6, -16.8) & catapults UP onto Y=7.8m Story 3 Mezzanine!
    await desk.keyboard.press('KeyF');
    await desk.waitForTimeout(200);
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.setCameraAngles('p2', 0, 0.28);
      window.__GAME_DEBUG__.placePlayer('p2', 12.2, 3.85, -16.8);
    });
    await desk.waitForTimeout(1100);
    const launchedState = await desk.evaluate(() => window.__GAME_DEBUG__.getState());
    console.log('[e2e-cf] Story 2->3 Spring Catapult result:', launchedState.p2);
    assert(launchedState.p2.y >= 7.7, `Expected Spring Pad to catapult May UP onto y=7.8m Story 3 North Mezzanine, got y=${launchedState.p2.y}`);

    // Walk up to Story 3 Mezzanine FloorLever (`sw_z2_gate` at 4.6, 7.8, -18.6) and capture BEFORE & AFTER lever pull!
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.setCameraAngles('p1', 0.4, 0.26);
      window.__GAME_DEBUG__.setCameraAngles('p2', 0.0, 0.30);
      window.__GAME_DEBUG__.placePlayer('p1', 3.2, 7.85, -16.6);
      window.__GAME_DEBUG__.placePlayer('p2', 4.6, 7.85, -17.0);
    });
    await desk.waitForTimeout(260);
    const beforeLever = await desk.evaluate(() => window.__GAME_DEBUG__.getState());
    console.log('[e2e-cf] Before Story 3 lever pull:', beforeLever.p2);
    await desk.screenshot({ path: path.join(SHOTS, '03c_rafter_lever_before.png') });

    await desk.keyboard.down('KeyW');
    await desk.waitForTimeout(280);
    await desk.keyboard.up('KeyW');
    await desk.keyboard.press('KeyF');
    await desk.waitForTimeout(450);
    await desk.screenshot({ path: path.join(SHOTS, '03d_rafter_lever_pulled.png') });

    // 5. Chapter 2 (360° Alpine Snow Peak), Chapter 3 (360° Vertical Clocktower), Chapter 4 (360° Vacuum Boss)
    await desk.evaluate(() => {
      window.__GAME_DEBUG__.jumpToChapter('ch2_snowglobe');
      window.__GAME_DEBUG__.setCameraAngles('p1', -0.18, 0.16);
      window.__GAME_DEBUG__.setCameraAngles('p2', 0.18, 0.16);
    });
    await desk.waitForTimeout(750);
    await desk.keyboard.down('KeyF');
    await desk.waitForTimeout(200);
    await desk.screenshot({ path: path.join(SHOTS, '04_ch2_snowglobe.png') });
    await desk.keyboard.up('KeyF');

    await desk.evaluate(() => {
      window.__GAME_DEBUG__.jumpToChapter('ch3_clockwork');
      window.__GAME_DEBUG__.setCameraAngles('p1', -0.22, 0.16);
      window.__GAME_DEBUG__.setCameraAngles('p2', 0.18, 0.16);
    });
    await desk.waitForTimeout(750);
    await desk.keyboard.press('KeyF'); // May drops 3D Clone
    await desk.waitForTimeout(250);
    await desk.screenshot({ path: path.join(SHOTS, '05_ch3_clockwork.png') });

    await desk.evaluate(() => window.__GAME_DEBUG__.jumpToChapter('ch4_boss'));
    await desk.waitForTimeout(850);
    const bossState = await desk.evaluate(() => window.__GAME_DEBUG__.getState());
    assert(bossState.bossHp === 300, `Expected Boss HP 300, got ${bossState.bossHp}`);
    await desk.screenshot({ path: path.join(SHOTS, '06_ch4_boss.png') });

    if (failedAssets.length > 0) {
      throw new Error(`Asset load errors:\n${failedAssets.join('\n')}`);
    }
    if (errors.length > 0) {
      throw new Error(`Browser errors detected:\n${errors.join('\n')}`);
    }
    console.log('[e2e-cf] ALL CLOUDFLARE DO + 3D SPLIT-SCREEN & MOBILE FOLLOW CHECKS PASSED — 0 errors, 0 404s!');
  } finally {
    await browser?.close().catch(() => {});
    try {
      process.kill(-serverProc.pid, 'SIGTERM');
    } catch {
      serverProc.kill('SIGKILL');
    }
    if (serverLog.trim()) {
      console.log('[e2e-cf] wrangler log:', serverLog.trim().split('\n').slice(-6).join(' | '));
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('[e2e-cf] FAILED:', err);
  process.exit(1);
});
