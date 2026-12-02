const { app, BrowserWindow, ipcMain, screen, dialog, shell, powerSaveBlocker, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');
const RELEASES_API = 'https://api.github.com/repos/vahtrasjoel399-web/lumen/releases/latest';

const APP_PAGE = path.join(__dirname, 'site', 'app', 'index.html');
let mainWin = null;
let outWin = null;
let blocker = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });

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
  mainWin.on('closed', () => { mainWin = null; if (outWin) outWin.close(); });
}

// relay messages between the control window and the output window
ipcMain.on('bus', (e, msg) => {
  for (const w of BrowserWindow.getAllWindows()) if (w.webContents !== e.sender) w.webContents.send('bus', msg);
});

ipcMain.handle('displays', () => {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id, label: `Экран ${i + 1}`, w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor), primary: d.id === primary
  }));
});

ipcMain.handle('open-output', (e, id) => {
  const d = screen.getAllDisplays().find(x => x.id === id) || screen.getPrimaryDisplay();
  if (outWin) { outWin.close(); outWin = null; }
  outWin = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    frame: false, backgroundColor: '#000000', title: 'Lumen — вывод', show: false, webPreferences: webPrefs()
  });
  outWin.loadFile(APP_PAGE, { hash: 'output' });
  outWin.once('ready-to-show', () => { outWin.show(); outWin.setFullScreen(true); });
  if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  outWin.on('closed', () => {
    outWin = null;
    if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    if (mainWin) mainWin.webContents.send('bus', { type: 'out-closed' });
  });
  return true;
});

ipcMain.handle('close-output', () => { if (outWin) outWin.close(); return true; });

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
  app.on('activate', () => { if (!mainWin) createMain(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
