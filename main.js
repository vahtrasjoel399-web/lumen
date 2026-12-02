const { app, BrowserWindow, ipcMain, screen, dialog, shell, powerSaveBlocker, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');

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
