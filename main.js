const { app, BrowserWindow, ipcMain, screen, dialog, shell, powerSaveBlocker, Menu, net, Tray, nativeImage, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const { createRemoteApi } = require('./remote-api');
const { NdiOutput } = require('./ndi-output');
const RELEASES_API = 'https://api.github.com/repos/vahtrasjoel399-web/lumen/releases/latest';

const APP_PAGE = path.join(__dirname, 'site', 'app', 'index.html');
let mainWin = null;
let outWin = null;
let blocker = null;

let outDisplay = null;
let remoteApi = null;
let ndi = null;
const NDI_SIZES = { '1080p': [1920, 1080], '720p': [1280, 720] };
function ndiFile() { return path.join(app.getPath('userData'), 'ndi.json'); }
function ndiLoad() { try { return Object.assign({ enabled: false, size: '1080p', fps: 30, name: 'Lumen' }, JSON.parse(fs.readFileSync(ndiFile(), 'utf8'))); } catch (e) { return { enabled: false, size: '1080p', fps: 30, name: 'Lumen' }; } }
function ndiSave(c) { try { fs.writeFileSync(ndiFile(), JSON.stringify(c, null, 2)); } catch (e) {} }
let ndiCfg = null;
function ndiStatus() { return Object.assign(ndi.status(), { enabled: ndiCfg.enabled, size: ndiCfg.size, libPath: ndi.libPath, install: ndiInstall }); }

// One-click install of the official NDI Runtime (ndi.video). The user accepts NDI's license in its own installer.
const NDI_RUNTIME_URL = process.env.LUMEN_NDI_INSTALLER_URL || 'https://ndi.link/NDIRedistV6';
let ndiInstall = { phase: 'idle', progress: 0, error: '' };
function ndiNotify() { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('bus', { type: 'ndi-state' }); }
async function ndiInstallRuntime() {
  if (ndiInstall.phase === 'download' || ndiInstall.phase === 'run') return ndiStatus();
  if (process.platform !== 'win32' && !process.env.LUMEN_NDI_INSTALLER_URL) {
    ndiInstall = { phase: 'error', progress: 0, error: 'Автоустановка только для Windows' }; ndiNotify(); return ndiStatus();
  }
  ndiInstall = { phase: 'download', progress: 0, error: '' }; ndiNotify();
  try {
    const res = await net.fetch(NDI_RUNTIME_URL, { redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length')) || 0;
    const chunks = []; let got = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value)); got += value.length;
      if (total) { const p = Math.floor(got * 100 / total); if (p !== ndiInstall.progress) { ndiInstall.progress = p; ndiNotify(); } }
    }
    const buf = Buffer.concat(chunks);
    if (buf.length < 1000000 || buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error('загружен не установщик');
    const file = path.join(app.getPath('temp'), 'NDI 6 Runtime.exe');
    await fs.promises.writeFile(file, buf);
    ndiInstall = { phase: 'run', progress: 100, error: '' }; ndiNotify();
    const err = await shell.openPath(file); // UAC prompt + NDI's own installer with its license
    if (err) throw new Error(err);
    // wait until the runtime appears, then switch NDI on
    const started = Date.now();
    const timer = setInterval(() => {
      if (ndi.load()) {
        clearInterval(timer);
        ndiInstall = { phase: 'done', progress: 100, error: '' };
        ndiApply({ enabled: true });
        ndiNotify();
      } else if (Date.now() - started > 20 * 60 * 1000) {
        clearInterval(timer);
        ndiInstall = { phase: 'error', progress: 0, error: 'Установка не завершена' }; ndiNotify();
      }
    }, 3000);
  } catch (e) {
    ndiInstall = { phase: 'error', progress: 0, error: 'Не удалось скачать NDI: ' + e.message }; ndiNotify();
  }
  return ndiStatus();
}
function ndiApply(patch) {
  patch = patch || {};
  if (patch.size && NDI_SIZES[patch.size]) ndiCfg.size = patch.size;
  if (patch.fps === 25 || patch.fps === 30 || patch.fps === 50 || patch.fps === 60) ndiCfg.fps = patch.fps;
  if (typeof patch.name === 'string' && patch.name.trim()) ndiCfg.name = patch.name.trim().slice(0, 60);
  if (typeof patch.enabled === 'boolean') ndiCfg.enabled = patch.enabled;
  ndiSave(ndiCfg);
  const [w, h] = NDI_SIZES[ndiCfg.size];
  if (ndiCfg.enabled) ndi.start({ width: w, height: h, fps: ndiCfg.fps, name: ndiCfg.name }); else ndi.stop();
  return ndiStatus();
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', showMain);

/* The close button only hides Lumen (taskbar on Windows, Dock on Mac): NDI, the second screen and the phone
   remote keep running, and everything is exactly as it was when you open it again. Quit: tray icon → «Выйти»,
   Cmd+Q on Mac. */
let quitting = false, tray = null;
function showMain() { if (!mainWin) { createMain(); return; } if (mainWin.isMinimized()) mainWin.restore(); mainWin.show(); mainWin.focus(); }
function quitApp() { quitting = true; app.quit(); }
function setupTray() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'));
    tray = new Tray(img.isEmpty() ? img : img.resize({ width: process.platform === 'darwin' ? 18 : 16, height: process.platform === 'darwin' ? 18 : 16 }));
    tray.setToolTip('Lumen — фоны для служения');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Открыть Lumen', click: showMain },
      { type: 'separator' },
      { label: 'Выйти из Lumen', click: quitApp }
    ]));
    tray.on('click', showMain);
  } catch (e) { tray = null; }
}

function webPrefs() {
  return { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false };
}

function createMain() {
  mainWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 640,
    backgroundColor: '#0a0a0d', title: 'Lumen', autoHideMenuBar: true, show: false,
    webPreferences: webPrefs()
  });
  mainWin.loadFile(APP_PAGE);
  mainWin.once('ready-to-show', () => mainWin.show());
  mainWin.webContents.once('did-finish-load', () => setTimeout(setupUpdates, 4000));
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWin.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    if (process.platform === 'darwin') mainWin.hide(); else mainWin.minimize();
  });
  mainWin.on('closed', () => { mainWin = null; if (outWin) outWin.close(); if (ndi) ndi.stop(); });
}

// relay messages between the control window and the output window
ipcMain.on('bus', (e, msg) => {
  for (const w of BrowserWindow.getAllWindows()) if (w.webContents !== e.sender) w.webContents.send('bus', msg);
});

function listDisplays() {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id, label: `Экран ${i + 1}`, w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor), primary: d.id === primary
  }));
}

function openOutput(id) {
  const d = screen.getAllDisplays().find(x => x.id === id) || screen.getPrimaryDisplay();
  if (outWin) { outWin.close(); outWin = null; }
  outDisplay = d.id;
  outWin = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    frame: false, backgroundColor: '#000000', title: 'Lumen — вывод', show: false, webPreferences: webPrefs()
  });
  outWin.loadFile(APP_PAGE, { hash: 'output' });
  outWin.once('ready-to-show', () => { outWin.show(); outWin.setFullScreen(true); });
  if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  const self = outWin;
  outWin.on('closed', () => {
    if (outWin === self) { outWin = null; outDisplay = null; }
    if (!outWin && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    if (mainWin) mainWin.webContents.send('bus', { type: 'out-closed' });
  });
  return true;
}

function closeOutput() { if (outWin) outWin.close(); return true; }

function outputInfo() {
  if (!outWin) return { open: false, display: null, label: null };
  const d = listDisplays().find(x => x.id === outDisplay);
  return { open: true, display: outDisplay, label: d ? d.label : null };
}

ipcMain.handle('displays', () => listDisplays());
ipcMain.handle('open-output', (e, id) => openOutput(id));
ipcMain.handle('close-output', () => closeOutput());

ipcMain.handle('save-file', async (e, name, buf) => {
  const ext = String(name).split('.').pop();
  const r = await dialog.showSaveDialog(mainWin, {
    title: 'Сохранить видео', defaultPath: path.join(app.getPath('videos'), name),
    filters: [{ name: 'Видео', extensions: [ext] }]
  });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(buf));
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});

// network helpers for the Pexels search (avoids browser CORS limits)
const ALLOWED = /^https:\/\/([a-z0-9.-]*\.pexels\.com|player\.vimeo\.com)\//;
ipcMain.handle('net-json', async (e, url, headers) => {
  if (!ALLOWED.test(url)) throw new Error('blocked');
  const r = await net.fetch(url, { headers: headers || {} });
  return r.json();
});
ipcMain.handle('net-buf', async (e, url) => {
  if (!ALLOWED.test(url)) throw new Error('blocked');
  const r = await net.fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.arrayBuffer();
});


// ---------- updates for everyone ----------
// Windows: download in the background, then offer "Restart". Mac (unsigned): macOS will not let an
// unsigned app replace itself, so we compare versions with the latest GitHub release and offer the .dmg.
let updStarted = false;
function toUI(msg) { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('bus', Object.assign({ type: 'upd' }, msg)); }
function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) > (pb[i] || 0)) return true; if ((pa[i] || 0) < (pb[i] || 0)) return false; }
  return false;
}
async function checkManual() {
  try {
    const r = await net.fetch(RELEASES_API, { headers: { 'User-Agent': 'Lumen', Accept: 'application/vnd.github+json' } });
    if (!r.ok) return;
    const j = await r.json(), v = String(j.tag_name || '').replace(/^v/, '');
    if (!v || !newer(v, app.getVersion())) return;
    const want = process.platform === 'darwin' ? `Lumen-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}.dmg` : 'Lumen-Setup.exe';
    const asset = (j.assets || []).find(a => a.name === want);
    toUI({ state: 'manual', version: v, url: asset ? asset.browser_download_url : j.html_url });
  } catch (e) { /* offline is fine */ }
}
function setupUpdates() {
  if (updStarted || !app.isPackaged) return;
  updStarted = true;
  if (process.platform === 'win32') {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', i => toUI({ state: 'downloading', version: i.version, percent: 0 }));
    autoUpdater.on('download-progress', p => toUI({ state: 'downloading', percent: Math.round(p.percent || 0) }));
    autoUpdater.on('update-downloaded', i => toUI({ state: 'ready', version: i.version }));
    autoUpdater.on('error', () => checkManual());
    const run = () => autoUpdater.checkForUpdates().catch(() => checkManual());
    run(); setInterval(run, 3 * 3600 * 1000);
  } else {
    checkManual(); setInterval(checkManual, 3 * 3600 * 1000);
  }
}
ipcMain.handle('upd-install', () => { autoUpdater.quitAndInstall(false, true); return true; });
ipcMain.handle('open-release', (e, url) => { if (/^https:\/\/github\.com\/vahtrasjoel399-web\/lumen\//.test(url)) shell.openExternal(url); return true; });
ipcMain.handle('app-version', () => app.getVersion());

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }
    ]));
  } else {
    Menu.setApplicationMenu(null);
  }
  createMain();
  ndiCfg = ndiLoad();
  ndi = new NdiOutput({ BrowserWindow, page: APP_PAGE, preload: path.join(__dirname, 'preload.js'),
    onState: () => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('bus', { type: 'ndi-state' }); } });
  ipcMain.handle('ndi-status', () => ndiStatus());
  ipcMain.handle('ndi-config', (_e, patch) => ndiApply(patch));
  ipcMain.handle('ndi-install', () => ndiInstallRuntime());
  if (ndiCfg.enabled) mainWin.webContents.once('did-finish-load', () => setTimeout(() => ndiApply({}), 1500));
  remoteApi = createRemoteApi({
    app, ipcMain, ndi: { status: () => ndiStatus(), apply: (p) => ndiApply(p) }, getMainWin: () => mainWin, displays: listDisplays,
    openOutput: async (id) => { openOutput(id); if (mainWin) mainWin.webContents.send('bus', { type: 'out-opened' }); },
    closeOutput: () => new Promise(resolve => {
      if (!outWin) return resolve(true);
      const w = outWin, t = setTimeout(() => resolve(true), 3000);
      w.once('closed', () => { clearTimeout(t); setTimeout(() => resolve(true), 0); });
      closeOutput();
    }),
    outputInfo
  });
  remoteApi.start();
  setupTray();
  powerMonitor.on('shutdown', () => { quitting = true; });
  app.on('activate', showMain);
});

app.on('before-quit', () => { quitting = true; if (ndi) ndi.stop(); });
app.on('session-end', () => { quitting = true; });

app.on('window-all-closed', () => {
  if (ndi) ndi.stop();
  if (process.platform !== 'darwin') app.quit();
});
