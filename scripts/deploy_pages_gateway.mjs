import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT, 'dist', 'client');
const OUT_DIR = path.join(ROOT, 'dist', 'pages');
const PAGES_CWD = path.join(ROOT, 'pages-gateway');

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.cpSync(SRC_DIR, OUT_DIR, { recursive: true });

const workerBridge = `const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, runtime: 'cloudflare-pages-do-gateway' });
    }

    if (url.pathname === '/api/lan-info') {
      return Response.json({ urls: [url.origin] });
    }

    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      return Response.json({ code: generateCode() });
    }

    if (url.pathname.startsWith('/ws/room/') || url.pathname.startsWith('/api/room-rpc/')) {
      const code = (url.pathname.split('/').pop() || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(code)) {
        return new Response('Invalid room code', { status: 400 });
      }
      const id = env.GAME_ROOMS.idFromName(code);
      const stub = env.GAME_ROOMS.get(id);
      return stub.fetch(request);
    }

    const res = await env.ASSETS.fetch(request);
    if (res.status === 404 && request.method === 'GET' && !url.pathname.includes('.')) {
      return env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), request));
    }
    return res;
  },
};
`;

fs.writeFileSync(path.join(OUT_DIR, '_worker.js'), workerBridge, 'utf8');

const wranglerBin = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const ciEnv = { ...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true' };

try {
  execFileSync(
    'node',
    [wranglerBin, 'pages', 'project', 'create', 'two-hearts-coop', '--production-branch', 'main', '--force'],
    { cwd: PAGES_CWD, env: ciEnv, stdio: 'pipe' }
  );
  console.log('[pages-gateway] Created Cloudflare Pages project two-hearts-coop (*.pages.dev)');
} catch {
  // Already exists
}

execFileSync(
  'node',
  [wranglerBin, 'pages', 'deploy', '../dist/pages', '--project-name', 'two-hearts-coop', '--branch', 'main', '--commit-dirty=true'],
  { cwd: PAGES_CWD, env: ciEnv, stdio: 'inherit' }
);
