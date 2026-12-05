// Lumen Remote API — HTTP server for remote control from the local network (ProPresenter Remote "Фон" → Lumen).
// Docs: API.md. No dependencies: Node's http module only.
'use strict';
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API_VERSION = 1;
const DEFAULT_PORT = 47800;

function createRemoteApi({ app, getMainWin, ipcMain, displays, openOutput, closeOutput, outputInfo, ndi }) {
  const file = path.join(app.getPath('userData'), 'remote-api.json');
  let cfg = load();
  let server = null, listening = false, lastError = '';
  const clients = new Map(); // ip -> last seen ms
  const pending = new Map();
  let seq = 0;

  function load() {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {}
    if (typeof c.enabled !== 'boolean') c.enabled = true;
    if (!Number.isInteger(c.port) || c.port < 1024 || c.port > 65535) c.port = DEFAULT_PORT;
    if (!/^\d{6}$/.test(String(c.key || ''))) c.key = newKey();
    return c;
  }
  function save() { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(cfg, null, 2)); } catch (e) {} }
  function newKey() { return String(crypto.randomInt(0, 1000000)).padStart(6, '0'); }

  function addresses() {
    const out = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push({ name, ip: a.address, url: `http://${a.address}:${cfg.port}` });
    }
    return out;
  }

  function info() {
    const now = Date.now();
    return {
      enabled: cfg.enabled, port: cfg.port, key: cfg.key, listening, error: lastError, addresses: addresses(),
      clients: [...clients.entries()].filter(([, t]) => now - t < 15000).map(([ip]) => ip)
    };
  }

  // ---- ask the operator window (renderer) — it owns the background state
  function ask(op, args) {
    const win = getMainWin();
    if (!win || win.isDestroyed()) return Promise.reject(httpError(503, 'Окно Lumen не открыто'));
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(httpError(504, 'Lumen не ответил')); }, 8000);
      pending.set(id, { resolve, reject, timer });
      win.webContents.send('api', { id, op, args: args || {} });
    });
  }
  ipcMain.on('api-reply', (_e, id, ok, result) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    if (ok) p.resolve(result); else p.reject(httpError(result && result.status || 400, (result && result.error) || 'Ошибка'));
  });
  ipcMain.handle('remote-info', () => info());
  ipcMain.handle('remote-config', (_e, patch) => {
    patch = patch || {};
    if (patch.regenerate) cfg.key = newKey();
    if (typeof patch.enabled === 'boolean') cfg.enabled = patch.enabled;
    if (Number.isInteger(patch.port) && patch.port >= 1024 && patch.port <= 65535) cfg.port = patch.port;
    save();
    restart();
    return info();
  });

  function ndiPublic(s) {
    return { available: !!s.available, enabled: !!s.enabled, running: !!s.running, source: s.source, name: s.name, size: s.size,
      width: s.width, height: s.height, fps: s.fps, measuredFps: s.measuredFps, connections: s.connections, error: s.error || '' };
  }
  function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

  // ---- HTTP
  function send(res, status, body, type) {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Lumen-Key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Private-Network': 'true',
      'Cache-Control': 'no-store'
    };
    if (body === undefined || body === null) { res.writeHead(status, headers); return res.end(); }
    if (Buffer.isBuffer(body)) {
      headers['Content-Type'] = type || 'application/octet-stream';
      headers['Cache-Control'] = 'private, max-age=300';
      headers['Content-Length'] = body.length;
      res.writeHead(status, headers);
      return res.end(body);
    }
    const data = Buffer.from(JSON.stringify(body));
    headers['Content-Type'] = 'application/json; charset=utf-8';
    headers['Content-Length'] = data.length;
    res.writeHead(status, headers);
    res.end(data);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > 64 * 1024) { reject(httpError(413, 'Слишком большой запрос')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        if (!raw) return resolve({});
        try { resolve(JSON.parse(raw)); } catch (e) { reject(httpError(400, 'Тело запроса должно быть JSON')); }
      });
      req.on('error', reject);
    });
  }

  function image(dataUrl) {
    const m = /^data:(image\/[a-z+]+);base64,(.*)$/s.exec(String(dataUrl || ''));
    if (!m) throw httpError(404, 'Миниатюры нет');
    return { type: m[1], buf: Buffer.from(m[2], 'base64') };
  }

  const num = v => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const bool = v => (v === undefined ? undefined : v === true || v === 'true' || v === 1 || v === '1' || v === 'on');

  async function route(req, res) {
    const url = new URL(req.url, 'http://lumen');
    const p = url.pathname.replace(/\/+$/, '') || '/';
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (req.method === 'OPTIONS') return send(res, 204);

    if (p === '/api/v1/ping' && req.method === 'GET')
      return send(res, 200, { app: 'Lumen', version: app.getVersion(), api: API_VERSION, auth: true });

    const key = req.headers['x-lumen-key'] || url.searchParams.get('key');
    if (String(key || '') !== cfg.key) return send(res, 401, { error: 'Неверный код подключения' });
    clients.set(ip, Date.now());

    const body = req.method === 'POST' ? await readBody(req) : {};
    const q = Object.fromEntries(url.searchParams.entries());
    const arg = (k) => (body[k] !== undefined ? body[k] : q[k]);
    let m;

    if (req.method === 'GET') {
      if (p === '/api/v1/status') {
        const s = await ask('status');
        return send(res, 200, Object.assign(s, { output: outputInfo() }));
      }
      if (p === '/api/v1/backgrounds') return send(res, 200, await ask('backgrounds'));
      if ((m = /^\/api\/v1\/backgrounds\/([\w-]+)\/thumbnail$/.exec(p))) {
        const im = image(await ask('thumbnail', { id: m[1] }));
        return send(res, 200, im.buf, im.type);
      }
      if (p === '/api/v1/presets') return send(res, 200, await ask('presets'));
      if ((m = /^\/api\/v1\/presets\/([\w-]+)\/thumbnail$/.exec(p))) {
        const im = image(await ask('presetThumbnail', { id: m[1] }));
        return send(res, 200, im.buf, im.type);
      }
      if (p === '/api/v1/displays') return send(res, 200, { displays: displays(), output: outputInfo() });
      if (p === '/api/v1/ndi') return send(res, 200, ndiPublic(ndi.status()));
    }

    if (req.method === 'POST') {
      if ((m = /^\/api\/v1\/backgrounds\/([\w-]+)\/show$/.exec(p)))
        return send(res, 200, await ask('show', { id: m[1], palette: arg('palette'), params: arg('params'), speed: num(arg('speed')), bright: num(arg('bright')) }));
      if ((m = /^\/api\/v1\/presets\/([\w-]+)\/show$/.exec(p))) return send(res, 200, await ask('preset', { id: m[1] }));
      if (p === '/api/v1/black') return send(res, 200, await ask('black', { on: bool(arg('on')) }));
      if (p === '/api/v1/pause') return send(res, 200, await ask('pause', { on: bool(arg('on')) }));
      if (p === '/api/v1/speed') return send(res, 200, await ask('speed', { value: num(arg('value')) }));
      if (p === '/api/v1/brightness') return send(res, 200, await ask('bright', { value: num(arg('value')) }));
      if (p === '/api/v1/transition') return send(res, 200, await ask('transition', { value: num(arg('value')) }));
      if (p === '/api/v1/fx') return send(res, 200, await ask('fx', { bloom: arg('bloom'), grain: arg('grain'), vig: arg('vig') }));
      if (p === '/api/v1/params') return send(res, 200, await ask('params', { params: arg('params') }));
      if (p === '/api/v1/custom') return send(res, 200, await ask('custom', { c1: arg('c1'), c2: arg('c2'), bg: arg('bg') }));
      if (p === '/api/v1/palette') return send(res, 200, await ask('palette', { id: arg('id') }));
      if (p === '/api/v1/output/open') {
        const list = displays();
        let id = num(arg('display'));
        if (id === undefined) { const ext = list.find(d => !d.primary); id = (ext || list[0] || {}).id; }
        if (!list.some(d => d.id === id)) throw httpError(404, 'Экран не найден');
        await openOutput(id);
        return send(res, 200, { output: outputInfo() });
      }
      if (p === '/api/v1/output/close') { await closeOutput(); return send(res, 200, { output: outputInfo() }); }
      if (p === '/api/v1/ndi') {
        const patch = {};
        const on = bool(arg('on'));
        if (on !== undefined) patch.enabled = on;
        const size = arg('size'); if (size !== undefined) { if (size !== '1080p' && size !== '720p') throw httpError(400, 'size: 1080p или 720p'); patch.size = size; }
        const fps = num(arg('fps')); if (fps !== undefined) { if (![25, 30, 50, 60].includes(fps)) throw httpError(400, 'fps: 25, 30, 50 или 60'); patch.fps = fps; }
        const st = ndi.apply(patch);
        if (patch.enabled && !st.running) throw httpError(503, st.error || 'NDI не запустился');
        return send(res, 200, ndiPublic(st));
      }
    }
    return send(res, 404, { error: 'Нет такого метода API' });
  }

  function start() {
    if (!cfg.enabled || server) return;
    lastError = '';
    server = http.createServer((req, res) => {
      route(req, res).catch(e => { try { send(res, e.status || 500, { error: e.message || 'Ошибка' }); } catch (_) {} });
    });
    server.on('error', e => { lastError = e.code === 'EADDRINUSE' ? `Порт ${cfg.port} занят` : e.message; listening = false; server = null; });
    server.listen(cfg.port, '0.0.0.0', () => { listening = true; });
  }
  function stop() { if (server) { try { server.close(); } catch (e) {} } server = null; listening = false; }
  function restart() { stop(); start(); }

  save();
  return { start, stop, info };
}

module.exports = { createRemoteApi, DEFAULT_PORT, API_VERSION };
