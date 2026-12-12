'use strict';
/*
 * Desktop shell for AC Track Builder.
 * The app itself is the web page (index.html + js/); this file gives it a window and the few
 * things a sandboxed page cannot do: file dialogs, writing a track folder, finding Assetto Corsa
 * and Blender. The page reaches these through the narrow `host` API in preload.js.
 *
 * The page is never trusted with free file access: it can only write to places the user picked in
 * a dialog during this run (or the saved export folder), and export paths are checked here.
 */
const { app, BrowserWindow, Menu, shell, dialog, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');

const INDEX = path.join(__dirname, 'index.html');
const INDEX_URL = pathToFileURL(INDEX).href;
const ICON = path.join(__dirname, 'icon.png');
const MARKER = 'ac-track-builder.json';          // written into every exported track folder
// What an export of a track with one layout writes besides its model, for folders exported before the
// marker listed its files (see exportTrack: they are in the way once the track has several layouts).
const SINGLE_LAYOUT_FILES = ['models.ini', 'ui/ui_track.json', 'ui/preview.png', 'ui/outline.png', 'map.png',
  'data/map.ini', 'data/surfaces.ini', 'data/lighting.ini', 'data/crew.ini', 'data/audio_sources.ini', 'data/cameras.ini', 'data/groove.ini',
  'ai/fast_lane.ai', 'ai/pit_lane.ai'];
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');

let win = null;
let dirty = false;
let closing = false;
let blenderPath;                                  // undefined = not looked for yet

// ---------------------------------------------------------------- small helpers
const key = p => path.resolve(String(p)).toLowerCase();
const approved = new Set();                       // files and folders the user chose in a dialog
const approve = p => { approved.add(key(p)); return p; };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const isFile = p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
const safeName = (name, fallback) => {
  const s = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim().slice(0, 120);
  return s || fallback;
};
const friendly = err => {
  if (err && (err.code === 'EPERM' || err.code === 'EACCES')) return new Error('Windows would not allow writing there. Choose another folder, or run the app as administrator.');
  if (err && err.code === 'ENOSPC') return new Error('The disk is full.');
  return err instanceof Error ? err : new Error(String(err));
};

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const recoveryFile = () => path.join(app.getPath('userData'), 'recovery.actrack');
let settingsCache = null;
function settings() {
  if (!settingsCache) {
    try { settingsCache = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch (e) { settingsCache = {}; }
  }
  return settingsCache;
}
function saveSettings(patch) {
  Object.assign(settings(), patch);
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settingsCache, null, 2)); } catch (e) { /* not important */ }
}
const lastDir = () => (settings().lastDir && isDir(settings().lastDir) ? settings().lastDir : app.getPath('documents'));

async function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}
const toBuffer = data => (typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data.buffer, data.byteOffset, data.byteLength));

function regQuery(regKey, value) {
  return new Promise(resolve => {
    execFile(path.join(SYSTEM32, 'reg.exe'), ['query', regKey, '/v', value], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null);
      const m = new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`, 'i').exec(stdout);
      resolve(m ? m[1].trim() : null);
    });
  });
}

async function steamLibraries() {
  const roots = new Map();
  const add = p => { if (p) roots.set(key(p), path.normalize(p)); };
  add(await regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath'));
  add(await regQuery('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'));
  add(await regQuery('HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath'));
  add('C:\\Program Files (x86)\\Steam');
  const libs = new Map(roots);
  for (const root of roots.values()) {
    try {
      const vdf = await fsp.readFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) { const p = path.normalize(m[1].replace(/\\\\/g, '\\')); libs.set(key(p), p); }
    } catch (e) { /* no such library file */ }
  }
  return [...libs.values()];
}

// ---------------------------------------------------------------- what the page may ask for
const api = {
  async openProject() {
    const r = await dialog.showOpenDialog(win, {
      title: 'Open track project', defaultPath: lastDir(), properties: ['openFile'],
      filters: [{ name: 'Track project', extensions: ['actrack'] }, { name: 'All files', extensions: ['*'] }]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    if ((await fsp.stat(file)).size > 400e6) throw new Error('That file is too large to be a track project.');
    const text = await fsp.readFile(file, 'utf8');
    approve(file); saveSettings({ lastDir: path.dirname(file) });
    return { path: file, name: path.basename(file), text };
  },

  async saveProject({ path: wanted, text, suggestedName }) {
    if (typeof text !== 'string') throw new Error('Nothing to save.');
    let file = wanted && approved.has(key(wanted)) ? String(wanted) : null;
    if (!file) {
      const r = await dialog.showSaveDialog(win, {
        title: 'Save track project', defaultPath: path.join(lastDir(), safeName(suggestedName, 'track.actrack')),
        filters: [{ name: 'Track project', extensions: ['actrack'] }]
      });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
      if (!/\.actrack$/i.test(file)) file += '.actrack';
    }
    try { await writeAtomic(file, text); } catch (err) { throw friendly(err); }
    approve(file); saveSettings({ lastDir: path.dirname(file) });
    return file;
  },

  async saveFile({ defaultName, label, extension, data }) {
    const ext = /^[a-z0-9]{1,8}$/i.test(String(extension)) ? String(extension).toLowerCase() : 'bin';
    const r = await dialog.showSaveDialog(win, {
      title: 'Save', defaultPath: path.join(lastDir(), safeName(defaultName, `file.${ext}`)),
      filters: [{ name: safeName(label, ext), extensions: [ext] }]
    });
    if (r.canceled || !r.filePath) return null;
    let file = r.filePath;
    if (!file.toLowerCase().endsWith(`.${ext}`)) file += `.${ext}`;
    try { await writeAtomic(file, toBuffer(data)); } catch (err) { throw friendly(err); }
    approve(file); saveSettings({ lastDir: path.dirname(file) });
    return file;
  },

  /** -> { tracksDir, source } | null. The folder chosen last time wins over auto-detection. */
  async findAssettoCorsa() {
    const saved = settings().tracksDir;
    if (saved && isDir(saved)) return { tracksDir: approve(saved), source: 'saved' };
    for (const lib of await steamLibraries()) {
      const tracks = path.join(lib, 'steamapps', 'common', 'assettocorsa', 'content', 'tracks');
      if (isDir(tracks)) return { tracksDir: approve(tracks), source: 'detected' };
    }
    return null;
  },

  async pickFolder({ title, defaultPath }) {
    const r = await dialog.showOpenDialog(win, {
      title: safeName(title, 'Choose a folder'), properties: ['openDirectory', 'createDirectory'],
      defaultPath: defaultPath && isDir(String(defaultPath)) ? String(defaultPath) : lastDir()
    });
    if (r.canceled || !r.filePaths[0]) return null;
    saveSettings({ tracksDir: r.filePaths[0] });
    return approve(r.filePaths[0]);
  },

  async reveal(target) {
    if (!approved.has(key(target))) return false;
    if (isDir(target)) await shell.openPath(String(target)); else if (isFile(target)) shell.showItemInFolder(String(target));
    return true;
  },

  async setState({ dirty: d }) { dirty = !!d; return true; },

  async closeWindow() {
    closing = true;
    if (win) win.close();
    return true;
  },

  /**
   * Write a track folder: <tracksDir>\<slug>\<files>. Only into a folder the user chose, only relative
   * paths, and an existing folder that this app did not create is left alone until the user agrees.
   */
  async exportTrack({ tracksDir, slug, files, force }) {
    if (!tracksDir || !approved.has(key(tracksDir)) || !isDir(tracksDir)) return { ok: false, error: 'Choose the export folder again.' };
    if (!/^[a-z0-9_]{1,32}$/.test(String(slug))) return { ok: false, error: 'The folder name may only use lowercase letters, digits and underscores.' };
    if (!Array.isArray(files) || !files.length || files.length > 400) return { ok: false, error: 'Nothing to export.' };
    const target = path.join(String(tracksDir), slug);
    let ours = false, previous = null;
    if (fs.existsSync(target)) {
      if (!isDir(target)) return { ok: false, error: `“${target}” exists and is not a folder.` };
      ours = isFile(path.join(target, MARKER));
      if (!ours && !force && fs.readdirSync(target).length) return { needsConfirm: true, target };
      // what the export before this one wrote here (read now: the marker is about to be replaced)
      if (ours) { try { previous = JSON.parse(fs.readFileSync(path.join(target, MARKER), 'utf8')); } catch { previous = null; } }
    }
    const removed = [];
    try {
      for (const f of files) {
        const rel = String(f.path);
        if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/.test(rel) || rel.split('/').some(part => /^\.+$/.test(part))) return { ok: false, error: `Bad file name in export: ${rel}` };
        const dest = path.join(target, ...rel.split('/'));
        if (!key(dest).startsWith(key(target) + path.sep)) return { ok: false, error: `Bad file name in export: ${rel}` };
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.writeFile(dest, toBuffer(f.data));
      }
      // In a folder this app made, take away what its earlier export wrote there and this one did not
      // write again. Models first: their file names change with their contents (see modelFile in
      // js/export/acfolder.js), so every re-export leaves the previous one behind: <slug>_<8 hex>.kn5,
      // and <slug>.kn5 from versions that used a fixed name. Then the files the earlier export listed
      // in its marker: a layout that was renamed or deleted, or the single-layout files once the track
      // has several layouts (the game would go on listing them otherwise). Nothing else is touched, and
      // a file the running game still holds open is left for next time.
      if (ours) {
        const mine = new RegExp(`^${slug}(_[0-9a-f]{8})?\\.kn5$`);          // slug is [a-z0-9_] only, checked above
        const written = new Set(files.map(f => String(f.path).toLowerCase()));
        const stale = new Set();
        for (const name of await fsp.readdir(target)) if (mine.test(name.toLowerCase())) stale.add(name);
        const listed = previous && Array.isArray(previous.files) ? previous.files : SINGLE_LAYOUT_FILES;
        for (const rel of listed.slice(0, 1000)) if (typeof rel === 'string') stale.add(rel);
        for (const rel of stale) {
          if (written.has(rel.toLowerCase()) || rel === MARKER) continue;
          if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/.test(rel) || rel.split('/').some(part => /^\.+$/.test(part))) continue;
          const dest = path.join(target, ...rel.split('/'));
          if (!key(dest).startsWith(key(target) + path.sep) || !isFile(dest)) continue;
          try { await fsp.unlink(dest); removed.push(rel); } catch { continue; /* in use */ }
          // and the folders that emptied: rmdir refuses one with anything left in it
          for (let dir = path.dirname(dest); key(dir).startsWith(key(target) + path.sep); dir = path.dirname(dir)) {
            try { await fsp.rmdir(dir); } catch { break; }
          }
        }
      }
    } catch (err) { return { ok: false, error: friendly(err).message }; }
    approve(target);
    return { ok: true, target, removed };
  },

  async findBlender() {
    if (blenderPath !== undefined) return blenderPath;
    const found = [];
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
      const dir = path.join(base, 'Blender Foundation');
      try {
        for (const name of fs.readdirSync(dir)) {
          const exe = path.join(dir, name, 'blender.exe');
          if (isFile(exe)) found.push({ exe, version: (name.match(/[\d.]+/) || ['0'])[0].split('.').map(Number) });
        }
      } catch (e) { /* not installed there */ }
    }
    for (const lib of await steamLibraries()) {
      const exe = path.join(lib, 'steamapps', 'common', 'Blender', 'blender.exe');
      if (isFile(exe)) found.push({ exe, version: [0] });
    }
    found.sort((a, b) => { for (let i = 0; i < 3; i++) { const d = (b.version[i] || 0) - (a.version[i] || 0); if (d) return d; } return 0; });
    blenderPath = found.length ? found[0].exe : null;
    return blenderPath;
  },

  /** Run Blender without its window to turn the exported .glb into a .blend beside it. */
  async convertToBlend({ glbPath }) {
    if (!glbPath || !approved.has(key(glbPath)) || !/\.glb$/i.test(glbPath) || !isFile(glbPath)) return { ok: false, error: 'Export the .glb file first.' };
    const blender = await api.findBlender();
    if (!blender) return { ok: false, error: 'Blender was not found on this computer.' };
    const out = String(glbPath).replace(/\.glb$/i, '.blend');
    const script = path.join(app.getPath('userData'), 'glb-to-blend.py');
    await fsp.writeFile(script, [
      'import bpy, sys',
      "args = sys.argv[sys.argv.index('--') + 1:]",
      'bpy.ops.wm.read_factory_settings(use_empty=True)',
      'bpy.ops.import_scene.gltf(filepath=args[0])',
      'bpy.ops.wm.save_as_mainfile(filepath=args[1])',
      ''
    ].join('\n'));
    return new Promise(resolve => {
      execFile(blender, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', script, '--', String(glbPath), out],
        { windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (err || !isFile(out)) {
            const tail = String(stderr || stdout || (err && err.message) || '').trim().split(/\r?\n/).slice(-3).join(' ');
            return resolve({ ok: false, error: tail || 'Blender stopped without saving the file.' });
          }
          resolve({ ok: true, path: approve(out) });
        });
    });
  },

  async writeRecovery(text) {
    if (typeof text !== 'string') return false;
    await fsp.mkdir(path.dirname(recoveryFile()), { recursive: true });
    await writeAtomic(recoveryFile(), text);
    return true;
  },
  async readRecovery() {
    try { return await fsp.readFile(recoveryFile(), 'utf8'); } catch (e) { return null; }
  },
  async clearRecovery() {
    try { await fsp.unlink(recoveryFile()); } catch (e) { /* nothing to clear */ }
    return true;
  }
};

for (const [name, fn] of Object.entries(api)) {
  ipcMain.handle(name, async (event, arg) => {
    const frame = event.senderFrame;
    if (!win || event.sender !== win.webContents || !frame || frame.url.split(/[?#]/)[0] !== INDEX_URL) throw new Error('Not allowed.');
    return fn(arg === undefined || arg === null ? {} : arg);
  });
}

// ---------------------------------------------------------------- window
function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 1000, minWidth: 980, minHeight: 640,
    backgroundColor: '#1a1d22',
    autoHideMenuBar: true,          // press Alt to show the menu
    icon: ICON,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });
  win.once('ready-to-show', () => win.show());

  // Unsaved work: ask before the window goes away.
  win.on('close', event => {
    if (closing || !dirty) { try { fs.unlinkSync(recoveryFile()); } catch (e) { /* none */ } return; }
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Save', 'Don’t save', 'Cancel'], defaultId: 0, cancelId: 2, noLink: true,
      title: 'AC Track Builder', message: 'Save changes before closing?', detail: 'Your track has changes that are not saved.'
    });
    if (choice === 0) win.webContents.send('command', 'save-and-close');      // the page saves, then calls closeWindow
    else if (choice === 1) { closing = true; win.close(); }
  });
  win.on('closed', () => { win = null; app.quit(); });

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // A single page: the window never navigates away from it (a dropped file must not replace the app).
  wc.on('will-navigate', (event, url) => {
    if (url.split(/[?#]/)[0] === INDEX_URL) return;
    event.preventDefault();
  });
  wc.on('context-menu', (event, p) => {
    const items = [];
    if (p.isEditable) items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.loadFile(INDEX);
}

function buildMenu() {
  // No Edit menu and no Reload on purpose: Ctrl+Z belongs to the editor's own undo, and a reload would drop unsaved work.
  return Menu.buildFromTemplate([
    { label: 'File', submenu: [{ label: 'Exit', click: () => { if (win) win.close(); } }] },
    { label: 'View', submenu: [
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
      { role: 'togglefullscreen' }, { type: 'separator' },
      { role: 'toggleDevTools' }
    ] }
  ]);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.setAppUserModelId('ac.track.builder');
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => callback(false));   // the page needs none
    Menu.setApplicationMenu(buildMenu());
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
