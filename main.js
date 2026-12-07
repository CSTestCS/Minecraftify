// Minecraftify - Electron main process
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');

let win = null;
let dirty = false;
let forceClose = false;
let watcher = null;

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'];

function materialsDir() {
  if (!materialsDirCache) materialsDirCache = findMaterialsDir();
  return materialsDirCache;
}
function findMaterialsDir() {
  // Portable-friendly: a "materials" folder next to the .exe. Falls back to the user data folder
  // if the exe folder is not writable (e.g. Program Files install).
  const candidates = app.isPackaged
    ? [path.join(process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath), 'materials'), path.join(app.getPath('userData'), 'materials')]
    : [path.join(__dirname, 'materials')];
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const readme = path.join(dir, 'README.txt');
      if (!fs.existsSync(readme)) {
        fs.writeFileSync(readme,
          'Drop your own material textures (PNG, JPG, GIF, BMP, WEBP) of any size into this folder.\r\n' +
          'They appear automatically in the Minecraftify material list next to the 20 built-in materials.\r\n' +
          'Sub-folders are scanned too and shown as categories.\r\n');
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch (e) { /* try next */ }
  }
  return candidates[candidates.length - 1];
}

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settingsCache = null;
let materialsDirCache = null;
function loadSettings() {
  if (settingsCache) return settingsCache;
  try { settingsCache = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (e) { settingsCache = {}; }
  return settingsCache;
}
let settingsTimer = null;
function saveSettingsSoon() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(flushSettings, 300);
}
function flushSettings() {
  clearTimeout(settingsTimer);
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settingsCache || {}, null, 1));
  } catch (e) { console.error('settings save failed', e); }
}

function scanMaterials() {
  const dir = materialsDir();
  const out = [];
  const walk = (d, cat, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory() && depth < 3) walk(full, cat ? cat + '/' + ent.name : ent.name, depth + 1);
      else if (ent.isFile() && IMAGE_EXT.includes(path.extname(ent.name).toLowerCase())) {
        try {
          const buf = fs.readFileSync(full);
          const ext = path.extname(ent.name).slice(1).toLowerCase().replace('jpg', 'jpeg');
          out.push({
            id: 'file:' + path.relative(dir, full).split(path.sep).join('/'),
            name: path.basename(ent.name, path.extname(ent.name)),
            category: cat || 'Custom',
            dataURL: `data:image/${ext};base64,` + buf.toString('base64')
          });
        } catch (e) { /* unreadable file */ }
      }
    }
  };
  walk(dir, '', 0);
  out.sort((a, b) => a.id.localeCompare(b.id));
  return { dir, materials: out };
}

function watchMaterials() {
  try {
    if (watcher) watcher.close();
    let t = null;
    watcher = fs.watch(materialsDir(), { recursive: process.platform !== 'linux' }, () => {
      clearTimeout(t);
      t = setTimeout(() => win && win.webContents.send('materials-changed'), 400);
    });
  } catch (e) { /* watching is best effort */ }
}

function send(cmd) { if (win) win.webContents.send('menu', cmd); }

function buildMenu() {
  const t = [
    {
      label: '&File', submenu: [
        { label: 'New Texture…', accelerator: 'CmdOrCtrl+N', click: () => send('new') },
        { label: 'Import Image…', accelerator: 'CmdOrCtrl+O', click: () => send('open-image') },
        { type: 'separator' },
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('open-project') },
        { label: 'Save Project', accelerator: 'CmdOrCtrl+S', click: () => send('save-project') },
        { label: 'Save Project As…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('save-project-as') },
        { type: 'separator' },
        { label: 'Export PNG…', accelerator: 'CmdOrCtrl+E', click: () => send('export-png') },
        { type: 'separator' },
        { label: 'Import Model (.json / .java)…', accelerator: 'CmdOrCtrl+M', click: () => send('import-model') },
        { label: 'Open Materials Folder', click: () => shell.openPath(materialsDir()) },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' }
      ]
    },
    {
      label: '&Edit', submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => send('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Y', click: () => send('redo') },
        { type: 'separator' },
        { label: 'Confirm Edits', accelerator: 'Enter', registerAccelerator: false, click: () => send('confirm') },
        { label: 'Discard Edits', accelerator: 'Esc', registerAccelerator: false, click: () => send('discard') },
        { type: 'separator' },
        { label: 'Fill Selection With Material', accelerator: 'CmdOrCtrl+Shift+F', click: () => send('material-fill') },
        { label: 'Hide All Material In Selection', click: () => send('material-clear') },
        { type: 'separator' },
        { label: 'Resize Canvas…', click: () => send('resize') }
      ]
    },
    {
      label: '&Select', submenu: [
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: () => send('select-all') },
        { label: 'Deselect', accelerator: 'CmdOrCtrl+D', click: () => send('deselect') },
        { label: 'Invert Selection', accelerator: 'CmdOrCtrl+I', click: () => send('select-invert') },
        { type: 'separator' },
        { label: 'Grow 1px', accelerator: 'CmdOrCtrl+]', click: () => send('select-grow') },
        { label: 'Shrink 1px', accelerator: 'CmdOrCtrl+[', click: () => send('select-shrink') },
        { label: 'Border (outline only)', click: () => send('select-border') },
        { type: 'separator' },
        { label: 'Select Opaque Pixels', click: () => send('select-opaque') },
        { label: 'Select Transparent Pixels', click: () => send('select-transparent') },
        { label: 'Select Primary Color', click: () => send('select-color') }
      ]
    },
    {
      label: '&View', submenu: [
        { label: 'Canvas', accelerator: 'F1', click: () => send('view-canvas') },
        { label: '3D Model', accelerator: 'F2', click: () => send('view-3d') },
        { label: 'Split', accelerator: 'F3', click: () => send('view-split') },
        { type: 'separator' },
        { label: 'Fit to Window', accelerator: 'CmdOrCtrl+0', click: () => send('zoom-fit') },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => send('zoom-in') },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => send('zoom-out') },
        { type: 'separator' },
        { label: 'Toggle Focus Tint (outside selection)', accelerator: 'T', registerAccelerator: false, click: () => send('toggle-tint') },
        { label: 'Toggle Tiling Preview', accelerator: 'CmdOrCtrl+T', click: () => send('toggle-tiling') },
        { label: 'Toggle Pixel Grid', accelerator: 'CmdOrCtrl+G', click: () => send('toggle-grid') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: '&Help', submenu: [
        { label: 'Keyboard Shortcuts', click: () => send('help') },
        { label: 'About Minecraftify', click: () => dialog.showMessageBox(win, { title: 'Minecraftify', message: 'Minecraftify ' + app.getVersion(), detail: 'Selection-driven material painter for Minecraft textures.' }) }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1000, minHeight: 640,
    backgroundColor: '#1d1f24',
    title: 'Minecraftify',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (dirty && !forceClose) {
      const r = dialog.showMessageBoxSync(win, {
        type: 'question', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2,
        title: 'Unsaved changes', message: 'Save changes to your project before closing?'
      });
      if (r === 2) { e.preventDefault(); return; }
      if (r === 0) { e.preventDefault(); win.webContents.send('menu', 'save-and-close'); return; }
    }
    flushSettings();
  });
  win.on('closed', () => { win = null; });
}

// ---- IPC ----
ipcMain.handle('settings:get', () => loadSettings());
ipcMain.on('settings:set', (_e, key, value) => {
  const s = loadSettings();
  if (value === undefined || value === null) delete s[key]; else s[key] = value;
  saveSettingsSoon();
});
ipcMain.handle('materials:scan', () => scanMaterials());
ipcMain.handle('materials:open-dir', () => shell.openPath(materialsDir()));
ipcMain.on('dirty', (_e, d) => { dirty = !!d; if (win) win.setDocumentEdited(dirty); });
ipcMain.on('close-now', () => { forceClose = true; flushSettings(); if (win) win.close(); });
ipcMain.on('set-title', (_e, t) => { if (win) win.setTitle(t); });

ipcMain.handle('dialog:open', async (_e, kind) => {
  const filters = {
    image: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }],
    project: [{ name: 'Minecraftify Project', extensions: ['mcfy'] }],
    model: [{ name: 'Minecraft Models', extensions: ['json', 'java'] }]
  }[kind];
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths.length) return null;
  const p = r.filePaths[0];
  const buf = fs.readFileSync(p);
  if (kind === 'image') {
    const ext = path.extname(p).slice(1).toLowerCase().replace('jpg', 'jpeg');
    return { path: p, name: path.basename(p), dataURL: `data:image/${ext};base64,` + buf.toString('base64') };
  }
  return { path: p, name: path.basename(p), text: buf.toString('utf8') };
});

ipcMain.handle('dialog:save', async (_e, kind, suggested) => {
  const filters = {
    png: [{ name: 'PNG Image', extensions: ['png'] }],
    project: [{ name: 'Minecraftify Project', extensions: ['mcfy'] }]
  }[kind];
  const r = await dialog.showSaveDialog(win, { defaultPath: suggested, filters });
  if (r.canceled || !r.filePath) return null;
  return r.filePath;
});

ipcMain.handle('file:write', async (_e, p, data, encoding) => {
  if (encoding === 'base64') fs.writeFileSync(p, Buffer.from(data, 'base64'));
  else fs.writeFileSync(p, data, 'utf8');
  return true;
});

ipcMain.handle('confirm', async (_e, message, buttons) => {
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: buttons || ['OK', 'Cancel'], defaultId: 0, cancelId: (buttons || ['OK', 'Cancel']).length - 1, message });
  return r.response;
});

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  watchMaterials();
});
app.on('window-all-closed', () => { flushSettings(); app.quit(); });
