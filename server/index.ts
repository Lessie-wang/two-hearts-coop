import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomManager } from './roomManager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || (isProd ? 3000 : 3001));
const CLIENT_DIST = path.resolve(__dirname, '../dist/client');

function getLanUrls(port: number): string[] {
  const ifaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
};

const displayPort = isProd ? PORT : 5173;
const lanUrls = getLanUrls(displayPort);
const roomManager = new RoomManager(lanUrls);

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/api/health') {
    const stats = roomManager.getStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...stats, uptime: Math.round(process.uptime()) }));
    return;
  }

  if (url.pathname === '/api/lan-info') {
    const urls = getLanUrls(displayPort);
    roomManager.setLanUrls(urls);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ port: displayPort, urls }));
    return;
  }

  if (url.pathname === '/api/rooms' && req.method === 'POST') {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code }));
    return;
  }

  if (url.pathname.startsWith('/api/room-rpc/') && req.method === 'POST') {
    const rawCode = url.pathname.slice('/api/room-rpc/'.length).split('/')[0] || '';
    let body = '';
    req.on('data', (chunk) => {
      if (body.length < 65536) body += chunk.toString();
    });
    req.on('end', () => {
      try {
        const parsed = body ? JSON.parse(body) : {};
        const out = roomManager.handleHttpRpc(rawCode, parsed.token, Array.isArray(parsed.msgs) ? parsed.msgs : []);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(out));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Bad JSON' }));
      }
    });
    return;
  }

  // Static serving in production (or whenever dist/client exists)
  if (fs.existsSync(CLIENT_DIST)) {
    let filePath = path.join(CLIENT_DIST, decodeURIComponent(url.pathname === '/' ? 'index.html' : url.pathname));
    if (!filePath.startsWith(CLIENT_DIST)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(CLIENT_DIST, 'index.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Two Hearts Co-op WebSocket Server running. Run `npm run build` for static bundle.');
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/ws' || url.pathname.startsWith('/ws/room/')) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws, req) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const prefCode = reqUrl.pathname.startsWith('/ws/room/')
    ? reqUrl.pathname.slice('/ws/room/'.length).split('/')[0]
    : undefined;
  ws.on('message', (data) => {
    roomManager.handleMessage(ws, data.toString(), prefCode);
  });
  ws.on('close', () => {
    roomManager.handleDisconnect(ws);
  });
  ws.on('error', () => {
    roomManager.handleDisconnect(ws);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[two-hearts] server listening on http://localhost:${PORT}`);
  if (lanUrls.length > 0) {
    console.log(`[two-hearts] LAN URLs for phones: ${lanUrls.join(', ')}`);
  }
});

process.on('SIGINT', () => {
  roomManager.destroy();
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  roomManager.destroy();
  server.close(() => process.exit(0));
});
