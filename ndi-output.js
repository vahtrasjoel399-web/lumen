// Lumen → NDI: renders the output page off-screen and sends it as an NDI source (default name "Lumen"),
// so ProPresenter can take it as a live video input. Uses the NDI runtime installed with NDI Tools
// (Processing.NDI.Lib.x64.dll) through koffi — no compiled addon of our own.
// NDI® is a registered trademark of Vizrt NDI AB.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const FOURCC_BGRA = 0x41524742; // 'B','G','R','A'
const FOURCC_RGBA = 0x41424752; // 'R','G','B','A'
const PROGRESSIVE = 1;
const TIMECODE_SYNTHESIZE = 9223372036854775807n; // INT64_MAX

function registryEnv(name) {
  try {
    const out = require('child_process').execFileSync('reg',
      ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', '/v', name],
      { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const m = /REG_(?:EXPAND_)?SZ\s+(.+)\r?$/m.exec(out);
    return m ? m[1].trim().replace(/%([^%]+)%/g, (_, k) => process.env[k] || '') : null;
  } catch (e) { return null; }
}

function candidates() {
  const list = [];
  if (process.env.LUMEN_NDI_LIB) list.push(process.env.LUMEN_NDI_LIB);
  if (process.platform === 'win32') {
    const dll = 'Processing.NDI.Lib.x64.dll';
    for (const v of ['NDI_RUNTIME_DIR_V6', 'NDI_RUNTIME_DIR_V5', 'NDI_RUNTIME_DIR_V4']) {
      if (process.env[v]) list.push(path.join(process.env[v], dll));
      const fromRegistry = registryEnv(v); // set by an installer after Lumen was started
      if (fromRegistry) list.push(path.join(fromRegistry, dll));
    }
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    for (const sub of ['NDI\\NDI 6 Runtime\\v6', 'NDI\\NDI 5 Runtime\\v5', 'NDI\\NDI 6 Tools\\Runtime', 'NDI\\NDI 5 Tools\\Runtime',
      'NDI\\NDI 6 SDK\\Bin\\x64', 'NewTek\\NDI 5 Runtime\\v5', 'NewTek\\NDI 4 Runtime\\v4'])
      list.push(path.join(pf, sub, dll));
    list.push(dll); // anywhere on PATH
  } else if (process.platform === 'darwin') {
    list.push('/usr/local/lib/libndi.dylib', '/Library/NDI SDK for Apple/lib/macOS/libndi.dylib', 'libndi.dylib');
  } else {
    list.push('libndi.so.6', 'libndi.so.5', 'libndi.so');
  }
  return list;
}

class NdiOutput {
  constructor({ BrowserWindow, page, preload, onState }) {
    this.BrowserWindow = BrowserWindow;
    this.page = page;
    this.preload = preload;
    this.onState = onState || (() => {});
    this.lib = null;
    this.libPath = null;
    this.sender = null;
    this.win = null;
    this.buffers = [null, null];
    this.flip = 0;
    this.running = false;
    this.error = '';
    this.name = 'Lumen';
    this.width = 1920;
    this.height = 1080;
    this.fps = 30;
    this.frames = 0;
    this.fpsMeasured = 0;
    this._fpsTimer = null;
    this._lastFrames = 0;
  }

  /** Load the NDI runtime once. Returns true when available. */
  load() {
    if (this.lib) return true;
    let koffi;
    try { koffi = require('koffi'); } catch (e) { this.error = 'Модуль koffi не найден: ' + e.message; return false; }
    let lastErr = null;
    for (const p of candidates()) {
      if (path.isAbsolute(p) && !fs.existsSync(p)) continue;
      try {
        const h = koffi.load(p);
        const SendCreate = koffi.struct('NDIlib_send_create_t', {
          p_ndi_name: 'const char *', p_groups: 'const char *', clock_video: 'bool', clock_audio: 'bool'
        });
        const Frame = koffi.struct('NDIlib_video_frame_v2_t', {
          xres: 'int', yres: 'int', FourCC: 'uint32_t', frame_rate_N: 'int', frame_rate_D: 'int',
          picture_aspect_ratio: 'float', frame_format_type: 'int', timecode: 'int64_t', p_data: 'void *',
          line_stride_in_bytes: 'int', p_metadata: 'const char *', timestamp: 'int64_t'
        });
        this.lib = {
          koffi, Frame, SendCreate,
          initialize: h.func('bool NDIlib_initialize()'),
          destroy: h.func('void NDIlib_destroy()'),
          sendCreate: h.func('void *NDIlib_send_create(const NDIlib_send_create_t *p)'),
          sendVideoAsync: h.func('void NDIlib_send_send_video_async_v2(void *s, const NDIlib_video_frame_v2_t *f)'),
          connections: h.func('int NDIlib_send_get_no_connections(void *s, uint32_t timeout)'),
          sendDestroy: h.func('void NDIlib_send_destroy(void *s)'),
          handle: h
        };
        this.libPath = p;
        if (!this.lib.initialize()) { this.lib = null; this.error = 'NDI не поддерживается этим процессором'; return false; }
        return true;
      } catch (e) { lastErr = e; }
    }
    this.error = 'NDI не установлен — «Установить NDI» в Lumen, вкладка «Вывод»';
    return false;
  }

  status() {
    let connections = 0;
    if (this.running && this.sender && this.lib) { try { connections = this.lib.connections(this.sender, 0); } catch (e) {} }
    return {
      available: !!this.lib || this.load(), running: this.running, name: this.name, source: `${os.hostname().toUpperCase()} (${this.name})`,
      width: this.width, height: this.height, fps: this.fps, measuredFps: this.fpsMeasured, connections, resized: !!this.resized, error: this.error
    };
  }

  start(opts = {}) {
    if (opts.width && opts.height) { this.width = opts.width | 0; this.height = opts.height | 0; }
    if (opts.fps) this.fps = Math.max(10, Math.min(60, opts.fps | 0));
    if (opts.name) this.name = String(opts.name).slice(0, 60);
    if (this.running) this.stop();
    this.error = '';
    if (!this.load()) { this.onState(); return false; }
    const L = this.lib;
    this.sender = L.sendCreate({ p_ndi_name: this.name, p_groups: null, clock_video: false, clock_audio: false });
    if (!this.sender) { this.error = 'NDI: не удалось создать источник'; this.onState(); return false; }

    const BW = this.BrowserWindow;
    this.win = new BW({
      width: this.width, height: this.height, show: false, frame: false, useContentSize: true, enableLargerThanScreen: true,
      webPreferences: {
        preload: this.preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
        offscreen: true, zoomFactor: 1
      }
    });
    this.win.setContentSize(this.width, this.height);
    const wc = this.win.webContents;
    wc.setFrameRate(this.fps);
    wc.on('did-finish-load', () => { wc.insertCSS('.ohint{display:none!important}*{cursor:none!important}').catch(() => {}); });
    wc.on('paint', (_e, _dirty, image) => this.frame(image));
    this.win.loadFile(this.page, { hash: 'output' });
    this.running = true;
    this.frames = 0; this._lastFrames = 0; this.resized = false;
    this._fpsTimer = setInterval(() => { this.fpsMeasured = this.frames - this._lastFrames; this._lastFrames = this.frames; }, 1000);
    this.onState();
    return true;
  }

  frame(image) {
    if (!this.running || !this.sender) return;
    let size = image.getSize();
    if (!size.width || !size.height) return;
    // Window clamped to the screen or scaled by Windows display scaling: deliver exactly width×height.
    if (size.width !== this.width || size.height !== this.height) {
      image = image.resize({ width: this.width, height: this.height, quality: 'good' });
      size = image.getSize();
      this.resized = true;
    }
    const w = size.width, h = size.height;
    const bmp = image.toBitmap(); // BGRA, top-down rows
    const len = w * h * 4;
    if (bmp.length < len) return;
    // Two persistent buffers: NDI's async send reads the previous frame until the next call.
    this.flip ^= 1;
    let buf = this.buffers[this.flip];
    if (!buf || buf.length !== len) buf = this.buffers[this.flip] = Buffer.allocUnsafeSlow(len);
    bmp.copy(buf, 0, 0, len);
    try {
      this.lib.sendVideoAsync(this.sender, {
        xres: w, yres: h, FourCC: FOURCC_BGRA, frame_rate_N: this.fps * 1000, frame_rate_D: 1000,
        picture_aspect_ratio: w / h, frame_format_type: PROGRESSIVE, timecode: TIMECODE_SYNTHESIZE,
        p_data: buf, line_stride_in_bytes: w * 4, p_metadata: null, timestamp: 0n
      });
      this.frames++;
    } catch (e) {
      this.error = 'NDI: ' + e.message;
      this.stop();
    }
  }

  stop() {
    const L = this.lib;
    this.running = false;
    if (this._fpsTimer) clearInterval(this._fpsTimer);
    this._fpsTimer = null;
    this.fpsMeasured = 0;
    if (this.win) { try { this.win.destroy(); } catch (e) {} this.win = null; }
    if (L && this.sender) {
      try { L.sendVideoAsync(this.sender, null); } catch (e) {} // flush: NDI stops reading our buffers
      try { L.sendDestroy(this.sender); } catch (e) {}
    }
    this.sender = null;
    this.buffers = [null, null];
    this.onState();
  }

  /** Bus messages (state/media) must reach the off-screen output window like a normal one. */
  get webContents() { return this.win && !this.win.isDestroyed() ? this.win.webContents : null; }
}

module.exports = { NdiOutput, FOURCC_BGRA, FOURCC_RGBA };
