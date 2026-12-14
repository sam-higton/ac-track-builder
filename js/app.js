// AC Track Builder: the application shell. Owns the project, undo history, panels, tools and exports;
// the editor (editor2d.js), profile strip (profile.js) and 3D preview (view3d.js) all read from it.

import { newProject, normalize, serialize, parseProject, projectSlug, slugify, scaleLayout, scaleHeights, nodeRange, CAR_PRESETS,
  AREA_KINDS, BARRIER_TYPES, ITEM_KINDS, TREE_TYPES, GROUND_TYPES, TREE_DEFAULTS, ROAD_SURFACES, ROAD_DEFAULTS, MAX_LAYOUTS, copyLayout } from './model.js';
import { otherLayouts, derivedLayout } from './roads.js';
import { treeEstimate, treeSpacing, MAX_TREES } from './trees.js';
import { lineInfo } from './line.js';
import * as geo from './geo.js';
import { buildScene, deriveTrack } from './build.js';
import { pathAt, projectToPath, sampleAt } from './spline.js';
import { generatePitNodes } from './track.js';
import { Editor2D } from './editor2d.js';
import { objectOf, finishDraft } from './objects2d.js';
import { KERB_TYPES, KERB_WIDTH, KERB_MIN_LENGTH, kerbFromRange, reverseKerbs, kerbHeight } from './kerbs.js';
import { kerbNow, kerbCount } from './kerbs2d.js';
import { simplifyLine } from './barriers.js';
import { ProfileView } from './profile.js';
import { View3D } from './view3d.js';
import { sampleProject } from './sample.js';
import { buildAcExport, sceneToGlb } from './export/acfolder.js';
import * as io from './io.js';

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
// View preferences only; storage can be switched off (some previews do), which must not stop the app.
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (err) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (err) { /* not available */ } }
};
// Percentage sliders run 50 % to 500 % with equal steps of ratio, so 100 % is not squeezed into one end.
const PCT_LO = 50, PCT_HI = 500;
const pctFromSlider = pos => { const v = Math.round(PCT_LO * Math.pow(PCT_HI / PCT_LO, pos / 1000)); return Math.abs(v - 100) <= 2 ? 100 : v; };
const sliderFromPct = v => Math.round(1000 * Math.log(Math.max(PCT_LO, Math.min(PCT_HI, v)) / PCT_LO) / Math.log(PCT_HI / PCT_LO));
const PREVIEW_TERRAIN_VERTS = 26000;
// An export keeps the terrain grid asked for up to this many points (4 km by 4 km at 4 m); a bigger area,
// such as a long track at a large map scale, gets a coarser grid instead of a model too big to write.
const EXPORT_TERRAIN_VERTS = 1000000;
const coarseNote = (project, scene) => (project.terrain.enabled && scene.info.terrainCell > project.terrain.cell * 1.05
  ? `The track covers a large area, so the terrain grid was made coarser: ${num(scene.info.terrainCell, 1)} m instead of ${num(project.terrain.cell, 1)} m.` : '');
const MAX_UNDO = 200;

const TOOL_HINTS = {
  select: 'Drag nodes to move them, or the bars at the road edge to change the width there. Double-click the track to add a node. Ctrl-click adds a node or a scenery item to the selection, Shift-click selects nodes up to it, or drag a box (Alt: scenery only). Right-drag or hold Space to pan, wheel to zoom.',
  drawOpen: 'Click to place nodes round the lap. Click the ringed first node (or press Enter) to close the loop. Drop an image here to trace over it.',
  drawClosed: 'Click the track to add a node there; drag nodes to move them.',
  start: 'Click the track where the start/finish line should go.',
  pit: 'Click the track where the pit lane leaves it, then where it rejoins. Side and sizes are in the Pit lane panel.',
  image: 'Drag to move the reference image. Scale, rotation and calibration are in the Reference image panel.',
  measure: 'Drag to measure a distance.',
  car: 'Click or drag to place the reference car. It lines up with the track when placed on it.',
  area: 'Click round the outline of the runoff, gravel trap or trees; click the ringed first point (or press Enter, or double-click) to finish. Overlap the edge of the track a little so no grass is left between; trees keep off the track by themselves. Esc cancels.',
  barrier: 'Click along the line of the barrier; double-click (or press Enter) to finish, or click the ringed first point to close it into a loop. Pick what it is made of above. Esc cancels.',
  item: 'Click to place it, facing the track; keep the button down to slide it into place. A gantry dropped on the road spans it. Pick what to place above; press on something already there to move it.',
  road: 'Click along the middle of the service road; double-click (or press Enter) to finish. Start or end it on the track to join it. Pick the surface above; the width is in the panel afterwards. Esc cancels.',
  line: 'The racing line: red where cars brake, green where they are on the power. Press on the road and drag to pull the line through that spot; drag a point to move it, double-click it (or Delete) to remove it.',
  kerb: 'Press on an edge of the track and drag along it to lay a kerb there (a click makes a short one). Pick the kind above. Click a kerb to select it: drag it to slide it along, drag its round ends to make it longer or shorter, Delete removes it.'
};
// (single trees are no longer placed by hand: trees are an area; ones in older projects stay as they are)
const KIND_LABELS = {
  area: ['Fill with', AREA_KINDS], barrier: ['Barrier made of', BARRIER_TYPES], road: ['Surfaced with', ROAD_SURFACES], kerb: ['Kind of kerb', KERB_TYPES],
  item: ['Place', Object.fromEntries(Object.entries(ITEM_KINDS).filter(([k]) => k !== 'tree').map(([k, v]) => [k, v.label]))]
};
const lapText = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}
const getPath = (obj, path) => { let o = obj; for (const k of path.split('.')) { if (o == null) return undefined; o = o[k]; } return o; };
function setPath(obj, path, value) {
  const keys = path.split('.'); let o = obj;
  for (let i = 0; i < keys.length - 1; i++) { o = o[keys[i]]; if (o == null) return false; }
  o[keys[keys.length - 1]] = value;
  return true;
}
const baseName = p => String(p).split(/[\\/]/).pop();
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
const num = (v, dp = 1) => { const s = v.toFixed(dp); return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s; };
/** Length of a hand-drawn barrier, along its points. */
function barrierLength(b) {
  let len = 0;
  const n = b.points.length, segs = b.closed && n >= 3 ? n : n - 1;
  for (let k = 0; k < segs; k++) len += Math.hypot(b.points[(k + 1) % n].x - b.points[k].x, b.points[(k + 1) % n].z - b.points[k].z);
  return len;
}
const sizeText = bytes => (bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function readInput(input) {
  if (input.type === 'checkbox') return input.checked;
  if (input.type === 'number' || input.type === 'range') {
    let v = parseFloat(input.value);
    if (!Number.isFinite(v)) return input.dataset.nullable != null && input.value.trim() === '' ? null : undefined;       // emptied: back to automatic
    if (input.min !== '') v = Math.max(parseFloat(input.min), v);
    if (input.max !== '') v = Math.min(parseFloat(input.max), v);
    if (input.step === '1') v = Math.round(v);
    return v;
  }
  return input.value;
}
function writeInput(input, v) {
  if (input.type === 'checkbox') input.checked = !!v;
  else if (input.type === 'number' || input.type === 'range') input.value = v == null ? '' : String(Math.round(v * 1e4) / 1e4);
  else input.value = v == null ? '' : v;
}
const readAsDataUrl = file => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('The file could not be read.'));
  r.readAsDataURL(file);
});
const loadImage = url => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img); img.onerror = () => reject(new Error('That image could not be opened.'));
  img.src = url;
});

class App {
  constructor() {
    this.project = newProject();
    this.D = deriveTrack(this.project);
    this.scene = null; this.sceneError = null; this.buildMs = 0;
    this.tool = 'draw';
    this.selection = new Set(); this.anchor = null;
    this.pitSel = null;
    this.objSel = null;                                                  // { type: 'area' | 'barrier' | 'item' | 'road', index, node }
    this.multi = [];                                                     // when several scenery items are selected: their indices (then objSel is null)
    this.kerbSel = null;                                                 // index of the selected kerb (among the layout's own, or the automatic ones as last built)
    this.kinds = { area: 'gravel', barrier: 'armco', item: 'grandstand', road: 'tarmac', kerb: 'normal' };   // what the Area, Barrier, Scenery, Road and Kerb tools make next
    this.roadNext = { width: ROAD_DEFAULTS.width };                      // how wide the next service road is: as the last one was set
    this.ghosts = [];                                                    // the other layouts, as otherLayouts() gives them
    this.treeNext = { ...TREE_DEFAULTS };                                // and what the next area of trees is like: as the last one was set
    this.pinSel = null;                                                  // index of the selected point of the racing line
    this.refImage = null; this.refUrl = null;
    this.hoverS = null;
    this.filePath = null; this.fileName = null;
    this.images = new Map(); this.imageIds = new Map();      // undo snapshots hold a short token instead of the image data
    this.undoStack = []; this.undoIndex = -1; this.savedSnap = null; this.recoverySnap = null;
    this.hintOverride = null; this.modalOpen = false;
    this.sceneTimer = null; this.uiPending = false; this.nudgeTimer = null;

    this.editor = new Editor2D($('#c2d'), this);
    this.profile = new ProfileView($('#cprof'), this);
    try { this.view3d = new View3D($('#c3d'), f => this.onDrive(f)); }
    catch (err) { console.error(err); this.view3d = null; }
    if (!this.view3d || !this.view3d.ok) { this.view3d = null; $('#no3d').hidden = false; $('#bar3d').hidden = true; }

    this.bindUi();
    this.setView(store.get('tb.view') || 'split');
    this.setProfile(store.get('tb.profile') || 'elevation');
    this.resetHistory(false);
    this.buildNow();
    this.setTool('draw');
    this.editor.fit();
    setInterval(() => this.writeRecovery(), 15000);
    this.checkRecovery();
  }

  // ------------------------------------------------------------------ editing core
  /** Run a change to the project, then refresh everything that depends on it. `light` = mid-drag. */
  edit(fn, opts = {}) {
    if (fn) fn();
    try { this.D = deriveTrack(this.project); }
    catch (err) { console.error(err); this.D = { ok: false, closed: false, path: null, pit: null, warnings: [`The track could not be worked out: ${err.message}`], length: 0 }; }
    try { this.ghosts = otherLayouts(this.project); } catch (err) { console.error(err); this.ghosts = []; }
    this.editor.requestDraw(); this.profile.requestDraw();
    this.scheduleScene(opts.light ? Math.max(140, this.buildMs * 1.5) : 30);
    this.requestUi();
  }

  scheduleScene(delay) {
    if (this.sceneTimer && delay >= this.sceneDelay) return;       // a build is already due soon enough
    clearTimeout(this.sceneTimer);
    this.sceneDelay = delay;
    this.sceneTimer = setTimeout(() => this.buildNow(), delay);
  }

  buildNow() {
    clearTimeout(this.sceneTimer); this.sceneTimer = null;
    const t0 = performance.now();
    try { this.scene = buildScene(this.project, this.D, { maxTerrainVerts: PREVIEW_TERRAIN_VERTS }); this.sceneError = null; }
    catch (err) { console.error(err); this.scene = null; this.sceneError = err.message; }
    this.buildMs = performance.now() - t0;
    if (this.view3d && this.scene) {
      this.view3d.setScene(this.scene, this.D);
      // Keep the whole track in view while it is still being laid out; leave the camera alone afterwards.
      const key = !this.D.ok ? 'none' : this.D.closed ? 'closed' : `open:${this.project.track.nodes.length}`;
      if (key !== this.fitKey && this.D.ok && this.view3d.mode === 'orbit') this.view3d.fit();
      this.fitKey = key;
    }
    this.editor.requestDraw(); this.requestUi();
  }

  snapshot() {
    const ref = this.project.reference;
    if (!ref) return serialize(this.project);
    let id = this.imageIds.get(ref.dataUrl);
    if (!id) { id = `@image:${this.imageIds.size + 1}`; this.imageIds.set(ref.dataUrl, id); this.images.set(id, ref.dataUrl); }
    const url = ref.dataUrl;
    ref.dataUrl = id;
    try { return serialize(this.project); } finally { ref.dataUrl = url; }
  }

  restore(snap) {
    const data = JSON.parse(snap);
    if (data.reference) data.reference.dataUrl = this.images.get(data.reference.dataUrl);
    this.project = normalize(data);
    const n = this.project.track.nodes.length;
    this.selection = new Set([...this.selection].filter(i => i < n));
    if (this.anchor != null && this.anchor >= n) this.anchor = null;
    if (this.pitSel != null && this.pitSel >= this.project.pit.nodes.length) this.pitSel = null;
    const obj = objectOf(this.project, this.objSel);
    if (!obj) this.objSel = null;
    else if (this.objSel.node != null && !(obj.points && this.objSel.node < obj.points.length)) this.objSel.node = null;
    this.multi = this.multi.filter(i => i < this.project.items.length);
    if (this.multi.length < 2) this.multi = [];
    if (this.kerbSel != null && this.project.kerbs && this.kerbSel >= this.project.kerbs.length) this.kerbSel = null;
    if (this.pinSel != null && this.pinSel >= this.project.line.pins.length) this.pinSel = null;
    this.editor.calib = null; this.editor.pitFirst = null; this.editor.draft = null;
    this.syncRefImage();
    this.edit(null);
  }

  /** Record the current state as an undo step (no-op when nothing changed). */
  commit() {
    const snap = this.snapshot();
    if (snap === this.undoStack[this.undoIndex]) return;
    this.undoStack.length = this.undoIndex + 1;
    this.undoStack.push(snap);
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.undoIndex = this.undoStack.length - 1;
    this.syncDirty();
    this.requestUi();
  }
  resetHistory(dirty) {
    const snap = this.snapshot();
    this.undoStack = [snap]; this.undoIndex = 0;
    this.savedSnap = dirty ? null : snap;
    this.syncDirty();
  }
  get dirty() { return this.undoStack[this.undoIndex] !== this.savedSnap; }
  /** Tell the desktop shell straight away (not on the next repaint) whether closing would lose work. */
  syncDirty() {
    const dirty = this.dirty;
    if (dirty !== this.lastDirty) { this.lastDirty = dirty; io.setWindowState({ dirty }); }
  }
  undo() { this.commit(); if (this.undoIndex > 0) { this.undoIndex--; this.restore(this.undoStack[this.undoIndex]); this.syncDirty(); } }
  redo() { if (this.undoIndex < this.undoStack.length - 1) { this.undoIndex++; this.restore(this.undoStack[this.undoIndex]); this.syncDirty(); } }

  loadProject(project, { path = null, name = null, dirty = false } = {}) {
    this.project = project;
    this.selection = new Set(); this.anchor = null; this.pitSel = null; this.objSel = null; this.pinSel = null; this.multi = []; this.kerbSel = null;
    this.kinds.kerb = project.extras.kerbType;
    this.editor.draft = null;
    this.profile.resetView();
    this.filePath = path; this.fileName = name || (path ? baseName(path) : null);
    this.editor.calib = null; this.editor.pitFirst = null; this.editor.measure = null;
    this.syncRefImage();
    this.resetHistory(dirty);
    if (this.view3d) { this.view3d.setMode('orbit'); this.view3d.fitted = false; }
    this.hoverS = null; this.fitKey = null;
    this.edit(null);
    this.buildNow();
    this.setTool(project.track.nodes.length ? 'select' : 'draw');
    this.editor.fit();
  }

  syncRefImage() {
    const url = this.project.reference ? this.project.reference.dataUrl : null;
    if (url === this.refUrl) return;
    this.refUrl = url;
    if (!url) { this.refImage = null; return; }
    const img = new Image();
    img.onload = () => this.editor.requestDraw();
    img.src = url;
    this.refImage = img;
  }

  // ------------------------------------------------------------------ selection and tools
  selectNodes(list) {
    this.selection = new Set(list); this.pitSel = null;
    if (list.length) { this.objSel = null; this.multi = []; this.kerbSel = null; }
    // the anchor is where a Shift-click measures its range from: the node picked last
    if (!this.selection.has(this.anchor)) this.anchor = list.length ? list[list.length - 1] : null;
    if (list.length === 1) this.profile.reveal(list[0]);
    this.editor.requestDraw(); this.profile.requestDraw(); this.requestUi();
  }
  /**
   * A click on a node with a key held. Shift: everything from the node picked last to this one (on a
   * closed track the shorter way round, unless `linear`). Ctrl: add or remove just this one.
   * Ctrl+Shift: add that range to what is selected, and carry on from this node.
   */
  clickNode(i, { shift = false, ctrl = false, linear = false } = {}) {
    const n = this.project.track.nodes.length;
    if (shift) {
      const picked = [...this.selection].filter(k => k < n);
      const from = this.anchor != null && this.anchor < n ? this.anchor : picked.length ? picked[picked.length - 1] : i;
      const range = nodeRange(from, i, n, this.project.track.closed && !linear);
      this.selection = new Set(ctrl ? [...picked, ...range] : range);
      this.anchor = ctrl ? i : from;
    } else if (ctrl) {
      if (this.selection.has(i)) this.selection.delete(i); else this.selection.add(i);
      this.anchor = i;
    } else { this.selection = new Set([i]); this.anchor = i; }
    this.pitSel = null; this.objSel = null; this.multi = []; this.kerbSel = null;
    this.profile.reveal(i);
    this.editor.requestDraw(); this.profile.requestDraw(); this.requestUi();
  }
  selectPitNode(i) {
    this.selection = new Set(); this.pitSel = i; this.objSel = null; this.multi = []; this.kerbSel = null;
    this.editor.requestDraw(); this.profile.requestDraw(); this.requestUi();
  }
  /** Select an area, barrier or scenery item (and perhaps one point of it): { type, index, node }, or null for none. */
  selectObject(sel) {
    this.objSel = sel && objectOf(this.project, sel) ? { type: sel.type, index: sel.index, node: sel.node ?? null } : null;
    this.multi = []; this.kerbSel = null;
    if (this.objSel) { this.selection = new Set(); this.anchor = null; this.pitSel = null; }
    this.editor.requestDraw(); this.profile.requestDraw(); this.requestUi();
  }
  /** The scenery items that are selected, as indices: several, the one, or none. */
  pickedItems() {
    if (this.multi.length) return this.multi.filter(i => i < this.project.items.length);
    return this.objSel && this.objSel.type === 'item' && this.project.items[this.objSel.index] ? [this.objSel.index] : [];
  }
  /** Select these scenery items (indices). One is the same as selecting it alone; none clears the selection. */
  selectItems(list) {
    const n = this.project.items.length, picked = [...new Set(list)].filter(i => Number.isInteger(i) && i >= 0 && i < n).sort((a, b) => a - b);
    if (picked.length < 2) { this.selectObject(picked.length ? { type: 'item', index: picked[0], node: null } : null); return; }
    this.multi = picked; this.objSel = null; this.kerbSel = null;
    this.selection = new Set(); this.anchor = null; this.pitSel = null;
    this.editor.requestDraw(); this.profile.requestDraw(); this.requestUi();
  }
  /** Ctrl-click on a scenery item: add it to those selected, or take it out. */
  toggleItem(i) {
    const cur = this.pickedItems();
    this.selectItems(cur.includes(i) ? cur.filter(k => k !== i) : [...cur, i]);
  }
  /** Select a kerb (by its place among the layout's kerbs), or none. */
  selectKerb(i) {
    this.kerbSel = i != null && i >= 0 && i < kerbCount(this) ? i : null;
    if (this.kerbSel != null) { this.selection = new Set(); this.anchor = null; this.pitSel = null; this.objSel = null; this.multi = []; }
    this.editor.requestDraw(); this.profile.requestDraw(); this.requestUi();
  }
  /**
   * Make this layout's kerbs ones that are kept by hand, starting from the automatic ones exactly as
   * they stand (in the same order, so a selected kerb stays selected). From then on they are a list
   * in the layout and no longer follow the corners. Does nothing when they already are.
   */
  ownKerbs() {
    const p = this.project;
    if (p.kerbs || !this.D.ok) { if (!p.kerbs) p.kerbs = []; return; }
    if (this.sceneTimer || !this.scene) this.buildNow();
    const list = this.scene ? this.scene.overlay.kerbs : [];
    p.kerbs = list.map(k => kerbFromRange(this.D, k.side, k.type, k.width, k.from, k.len));
    if (list.length) this.toast('The kerbs of this layout are now yours to keep: they stay where they are when the corners change. “Automatic kerbs again” puts them back.');
  }
  /** Work on another layout. */
  setLayout(i) {
    const p = this.project;
    if (!(i >= 0 && i < p.layouts.length) || i === p.layout) return;
    this.commit();
    this.selection = new Set(); this.anchor = null; this.pitSel = null; this.pinSel = null; this.kerbSel = null;
    this.editor.pitFirst = null; this.editor.draft = null; this.hoverS = null;
    this.edit(() => { p.layout = i; });
    this.commit();
    this.profile.resetView();
    this.toast(`Working on “${p.layouts[i].name}”.`);
  }
  /** Select one of the points the racing line is held by, or none. */
  selectPin(i) {
    this.pinSel = i != null && this.project.line.pins[i] ? i : null;
    this.editor.requestDraw(); this.requestUi();
  }
  setTool(tool) {
    this.tool = tool; this.hintOverride = null;
    if (tool !== 'line') this.pinSel = null;
    if (tool !== 'image') this.editor.calib = null;
    if (tool !== 'pit') this.editor.pitFirst = null;
    if (tool !== 'measure') this.editor.measure = null;
    if (this.editor.draft && this.editor.draft.type !== tool) this.editor.draft = null;
    this.editor.requestDraw(); this.requestUi();
  }
  setHint(msg) { this.hintOverride = msg; this.requestUi(); }

  setView(mode) {
    if (!['2d', 'split', '3d'].includes(mode)) mode = 'split';
    this.viewMode = mode;
    $('#views').className = mode === 'split' ? 'split' : `v${mode}`;
    store.set('tb.view', mode);
    this.editor.requestDraw(); if (this.view3d) this.view3d.requestRender();
    this.requestUi();
  }
  setProfile(mode) {
    if (!['elevation', 'camber', 'width'].includes(mode)) mode = 'elevation';
    this.profile.setMode(mode);
    store.set('tb.profile', mode);
    this.requestUi();
  }
  /** The read-out and buttons beside the strip's tabs: how far in it is, and whether there is anything to undo. */
  updateStripZoom() {
    const z = this.profile.zoomInfo(), ok = this.D.ok;
    const times = v => `×${v >= 9.95 ? Math.round(v) : v.toFixed(1)}`;
    $('#stripZoom').textContent = [z.lap > 1.001 ? `lap ${times(z.lap)}` : '', z.height > 1.001 ? `height ${times(z.height)}` : ''].filter(Boolean).join(' · ');
    $('[data-action="stripZoomIn"]').disabled = !ok || z.closest;
    $('[data-action="stripZoomOut"]').disabled = !ok || z.lap <= 1.001;
    $('[data-action="stripZoomReset"]').disabled = !ok || (z.lap <= 1.001 && z.height <= 1.001);
  }
  setCam(mode) {
    if (!this.view3d) return;
    if (mode === 'drive') {
      if (!this.D.ok) { this.toast('Draw a track first.'); return; }
      if (this.view3d.mode !== 'drive') this.view3d.driveS = this.D.startS || 0;
      this.view3d.setMode('drive'); this.view3d.setPlaying(true);
    } else { this.view3d.setMode('orbit'); this.hoverS = null; this.editor.requestDraw(); }
    this.requestUi();
  }
  onDrive(fraction) {
    $('#driveSlider').value = Math.round(fraction * 1000);
    this.hoverS = fraction * this.D.length;
    this.editor.requestDraw();
  }

  // ------------------------------------------------------------------ feedback
  toast(msg, opts = {}) {
    const t = el('div', { class: `toast${opts.error ? ' error' : ''}`, role: 'status' }, el('span', { text: msg }));
    if (opts.action) {
      const b = el('button', { text: opts.action.label });
      b.addEventListener('click', () => { opts.action.fn(); t.remove(); });
      t.append(b);
    }
    $('#toasts').append(t);
    if (!opts.sticky) setTimeout(() => t.remove(), opts.error ? 8000 : opts.action ? 9000 : 4500);
    return t;
  }

  /** A modal dialog. Resolves with the clicked button's value, or null on Escape. */
  modal({ title, body = [], buttons }) {
    return new Promise(resolve => {
      const root = $('#modal');
      root.textContent = '';
      const dlg = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, el('h2', { text: title }));
      for (const node of [].concat(body)) if (node != null) dlg.append(typeof node === 'string' ? el('p', { text: node }) : node);
      const row = el('div', { class: 'buttons' });
      let primary = null;
      const close = value => {
        root.hidden = true; root.textContent = ''; this.modalOpen = false;
        document.removeEventListener('keydown', onKey, true);
        resolve(value);
      };
      const onKey = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); }
        else if (e.key === 'Enter' && primary && !['TEXTAREA', 'BUTTON'].includes(e.target.tagName)) { e.preventDefault(); e.stopPropagation(); primary.click(); }
      };
      for (const b of buttons) {
        const btn = el('button', { text: b.label, class: b.primary ? 'primary' : null });
        btn.addEventListener('click', async () => {
          if (b.check && (await b.check()) === false) return;
          close(b.value);
        });
        row.append(btn);
        if (b.primary) primary = btn;
      }
      dlg.append(row); root.append(dlg);
      root.hidden = false; this.modalOpen = true;
      document.addEventListener('keydown', onKey, true);
      const first = dlg.querySelector('input:not([readonly]), textarea, select') || primary || row.querySelector('button');
      if (first) { first.focus(); if (first.select) first.select(); }
    });
  }
  /** Ask for a short piece of text. Resolves to it, or null when cancelled. */
  async askText(title, label, value, note = '') {
    const input = el('input', { type: 'text', maxlength: '40', value });
    const error = el('p', { class: 'error small' });
    const body = [el('label', {}, el('span', { text: label }), input)];
    if (note) body.push(el('p', { class: 'small', text: note }));
    body.push(error);
    setTimeout(() => { input.focus(); input.select(); }, 30);
    const ok = await this.modal({
      title, body,
      buttons: [{ label: 'Cancel', value: false }, { label: 'OK', value: true, primary: true, check: () => { if (!input.value.trim()) { error.textContent = 'Give it a name.'; return false; } return true; } }]
    });
    return ok === true ? input.value.trim() : null;
  }
  async confirm(title, text, okLabel = 'OK') {
    return (await this.modal({ title, body: text, buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, primary: true }] })) === true;
  }
  async promptNumber(title, text, initial, unit) {
    const input = el('input', { type: 'number', step: 'any', min: '0', value: initial == null ? '' : String(initial) });
    const error = el('p', { class: 'error small' });
    const ok = await this.modal({
      title, body: [text, el('label', {}, el('span', { text: unit || 'Value' }), input), error],
      buttons: [{ label: 'Cancel', value: false }, {
        label: 'OK', value: true, primary: true,
        check: () => { if (!(parseFloat(input.value) > 0)) { error.textContent = 'Enter a number greater than zero.'; return false; } return true; }
      }]
    });
    return ok === true ? parseFloat(input.value) : null;
  }

  warnings() {
    const list = this.scene ? [...this.scene.warnings] : [...this.D.warnings];
    if (this.sceneError) list.push(`The 3D model could not be built: ${this.sceneError}`);
    return list;
  }

  // ------------------------------------------------------------------ panel and status refresh
  requestUi() {
    if (this.uiPending) return;
    this.uiPending = true;
    requestAnimationFrame(() => { this.uiPending = false; this.refreshUi(false); });
  }

  refreshUi(force) {
    const p = this.project, D = this.D, active = document.activeElement;
    for (const input of $$('#panel [data-path]')) {
      const path = input.dataset.path, owner = getPath(p, path.slice(0, path.lastIndexOf('.')));
      input.disabled = owner == null;
      if (input === active && !force) continue;
      writeInput(input, owner == null ? (input.type === 'checkbox' ? false : '') : getPath(p, path));
    }

    // selected node(s)
    const sel = [...this.selection].filter(i => i < p.track.nodes.length).sort((a, b) => a - b);
    $('#nodeNone').hidden = sel.length > 0;
    $('#nodeFields').hidden = sel.length === 0;
    $('#nodeCount').textContent = sel.length === 0 ? '' : sel.length === 1 ? `#${sel[0] + 1} of ${p.track.nodes.length}` : `(${sel.length} selected)`;
    if (sel.length) {
      for (const input of $$('#panel [data-node]')) {
        if (input === active && !force) continue;
        const key = input.dataset.node, first = p.track.nodes[sel[0]][key];
        const same = sel.every(i => p.track.nodes[i][key] === first);
        if (same) { writeInput(input, first); input.placeholder = ''; }
        else if (input.tagName === 'SELECT') input.value = '';
        else { input.value = ''; input.placeholder = 'mixed'; }
      }
      $('[data-action="deleteNodes"]').textContent = sel.length > 1 ? `Delete ${sel.length} nodes` : 'Delete node';
    }

    // buttons
    for (const b of $$('[data-tool]')) b.classList.toggle('active', b.dataset.tool === this.tool);
    for (const b of $$('[data-view]')) b.classList.toggle('active', b.dataset.view === this.viewMode);
    for (const b of $$('[data-profile]')) b.classList.toggle('active', b.dataset.profile === this.profile.mode);
    this.updateStripZoom();
    const driving = !!this.view3d && this.view3d.mode === 'drive';
    for (const b of $$('[data-cam]')) b.classList.toggle('active', (b.dataset.cam === 'drive') === driving);
    $('#driveControls').hidden = !driving;
    $('#drivePlay').textContent = driving && this.view3d.playing ? 'Pause' : 'Play';
    $('[data-action="undo"]').disabled = this.undoIndex <= 0;
    $('[data-action="redo"]').disabled = this.undoIndex >= this.undoStack.length - 1;
    $('[data-action="closeLoop"]').disabled = p.track.closed || p.track.nodes.length < 3;
    $('[data-action="openLoop"]').disabled = !p.track.closed;
    $('[data-action="removeImage"]').disabled = !p.reference;
    $('[data-action="calibrate"]').disabled = !p.reference;

    // satellite map
    const g = p.reference && p.reference.geo, k = geo.mapScale(p.reference);
    const showPct = (slider, box, value, enabled) => {
      slider.disabled = box.disabled = !enabled;
      if (slider !== active || force) slider.value = sliderFromPct(enabled ? value * 100 : 100);
      if (box !== active || force) box.value = enabled ? String(Math.round(value * 1000) / 10) : '';
    };
    showPct($('#mapScale'), $('#mapScaleNum'), k, !!g);
    showPct($('#heightScale'), $('#heightScaleNum'), p.track.heightScale, p.track.nodes.length > 0);
    $('[data-action="mapLoad"]').disabled = !!this.mapBusy;
    $('[data-action="mapElevation"]').disabled = !g || !D.ok || !!this.mapBusy;
    $('#mapInfo').textContent = g
      ? `Map centred on ${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}${Math.abs(k - 1) > 5e-4 ? `. At this scale 100 m on the ground is ${num(100 * k, 1)} m of track` : ', life size'}. ${geo.IMAGERY.credit}.`
      : 'The picture comes from Esri World Imagery and the heights from open terrain data, not from Google itself. Loading sends only the location.';
    $('[data-action="pitRegen"]').disabled = !D.pit;
    $('[data-action="pitRemove"]').disabled = !p.pit.enabled;
    $('[data-action="pitLimitsAuto"]').disabled = p.pit.limitIn == null && p.pit.limitOut == null;
    $('[data-path="pit.limitIn"]').placeholder = D.pit ? `auto: ${Math.round(D.pit.limitIn)}` : 'auto';
    $('[data-path="pit.limitOut"]').placeholder = D.pit ? `auto: ${Math.round(D.pit.path.length - D.pit.limitOut)}` : 'auto';
    $('[data-action="barriersEdit"]').disabled = !(p.extras.barriers && this.scene && this.scene.overlay.barriers.length);

    // the racing line
    const li = D.ok && D.closed ? lineInfo(D) : null, pins = p.line.pins.length;
    $('#lineInfo').textContent = !li ? 'Close the track into a loop to get a racing line.'
      : `A quick road car would lap in about ${lapText(li.lapTime)}, from ${Math.round(li.slowest * 3.6)} to ${Math.round(li.top * 3.6)} km/h. `
        + (pins ? `${pins} point${pins === 1 ? '' : 's'} placed by hand.` : 'The line is automatic: pick the Racing line tool and drag it where you want it.');
    $('[data-action="deletePin"]').disabled = this.pinSel == null;
    $('[data-action="lineAuto"]').disabled = !pins;

    // kerbs and rubber
    const own = p.kerbs, kn = kerbCount(this);
    $('#kerbInfo').textContent = !p.extras.kerbs ? 'No kerbs. The Kerb tool (K) adds one where you want it.'
      : own ? `${own.length} kerb${own.length === 1 ? '' : 's'}, kept by hand in this layout: they stay where they are when the track changes. Click one with Select to change or delete it; the Kerb tool (K) adds more.`
        : `${kn} kerb${kn === 1 ? '' : 's'}, found from the corners. Click one with Select to change its kind, length or side, or delete it; the Kerb tool (K) adds more. Changing any of them makes them all yours to keep.`;
    $('[data-action="kerbsAuto"]').disabled = !own;
    $('[data-path="extras.kerbRadius"]').disabled = !!own;
    const nodeKerb = $('[data-node="kerb"]');
    nodeKerb.disabled = !!own;
    nodeKerb.closest('label').title = own ? 'The kerbs of this layout are kept by hand, so this is not used. “Automatic kerbs again” (Lines, kerbs and barriers) brings it back.' : '';
    $('#grooveAmount').textContent = `${Math.round(p.extras.grooveAmount)}%`;

    // what the Area, Barrier and Scenery tools make next
    const opts = $('#toolOpts'), kinds = KIND_LABELS[this.tool];
    opts.hidden = !kinds;
    if (kinds) {
      if (opts.dataset.tool !== this.tool) {
        opts.dataset.tool = this.tool; opts.textContent = '';
        opts.append(el('span', { text: kinds[0] }));
        for (const [k, label] of Object.entries(kinds[1])) opts.append(el('button', { 'data-kind': k, text: label }));
      }
      for (const b of opts.querySelectorAll('button')) b.classList.toggle('active', b.dataset.kind === this.kinds[this.tool]);
    }

    // the layouts
    const lays = p.layouts, pickLay = $('#layoutPick'), names = lays.map(l => l.name).join('\n');
    if (pickLay.dataset.names !== names) {
      pickLay.dataset.names = names; pickLay.textContent = '';
      lays.forEach((l, i) => pickLay.append(el('option', { value: String(i), text: l.name })));
    }
    if (pickLay !== active || force) pickLay.value = String(p.layout);
    $('#layoutCount').textContent = lays.length > 1 ? `${p.layout + 1} of ${lays.length}` : '';
    $('[data-action="layoutAdd"]').disabled = lays.length >= MAX_LAYOUTS;
    $('[data-action="layoutDelete"]').disabled = lays.length < 2;
    $('#layoutInfo').textContent = lays.length < 2
      ? 'One way round the circuit. Add a layout for another (a short circuit, say): it starts as a copy of this one, and shares the scenery, barriers, areas and terrain.'
      : `Each layout has its own track, start line, pit lane and racing line; everything else is shared. The others show faintly here and lie as unused road in 3D. Export writes all ${lays.length}.`;

    // selected area, road, barrier or scenery item(s)
    const osel = this.objSel, obj = objectOf(p, osel), ot = obj ? osel.type : null, many = this.multi.filter(i => i < p.items.length);
    if (this.kerbSel != null && this.kerbSel >= kerbCount(this)) this.kerbSel = null;
    const kerb = !obj && many.length < 2 ? kerbNow(this, this.kerbSel) : null;
    $('#objNone').hidden = !!obj || many.length > 1 || !!kerb;
    $('#objFields').hidden = !obj && many.length < 2 && !kerb;
    $('#objCount').textContent = many.length > 1 ? `(${many.length} selected)` : kerb ? `${KERB_TYPES[kerb.type].replace(/ \(.*/, '')} kerb` : !obj ? '' : ot === 'area' ? AREA_KINDS[obj.kind] : ot === 'barrier' ? BARRIER_TYPES[obj.type] : ot === 'road' ? 'Service road' : ITEM_KINDS[obj.kind].label;
    if (kerb) {
      const value = { kerbType: kerb.type, kerbSide: kerb.side > 0 ? 'left' : 'right', kerbWidth: kerb.width, kerbLength: Math.round(kerb.len * 10) / 10 };
      for (const input of $$('#panel [data-obj]')) {
        const key = input.dataset.obj, mine = key in value;
        input.closest('label').hidden = !mine;
        if (mine && (input !== active || force)) writeInput(input, value[key]);
      }
      const tall = kerbHeight(kerb.type);
      $('#objInfo').textContent = `${num(kerb.len, kerb.len < 100 ? 1 : 0)} m long on the ${kerb.side > 0 ? 'left' : 'right'}, ${tall > 0 ? `${num(tall * 100, 1)} cm at its tallest` : 'flat'}. Drag it to slide it along the track, and its round ends to make it longer or shorter.`
        + (p.kerbs ? '' : ' It is one of the automatic kerbs: changing it makes all the kerbs of this layout yours to keep, and they stop following the corners.');
      $('[data-action="deleteObject"]').textContent = 'Delete kerb';
    } else if (many.length > 1) {
      for (const input of $$('#panel [data-obj]')) input.closest('label').hidden = true;
      $('#objInfo').textContent = `${many.length} scenery items. Drag one of them to move them all, or use the arrow keys. Ctrl-click adds or takes away one; a plain click on one keeps just that.`;
      $('[data-action="deleteObject"]').textContent = `Delete ${many.length} items`;
    } else if (obj) {
      const k = ot === 'item' ? ITEM_KINDS[obj.kind] : null, sized = !!k && k.max > k.min, styled = !!k && !!k.styles, deep = !!k && !!k.deep, high = !!k && !!k.high;
      const wood = ot === 'area' && obj.kind === 'trees', lone = ot === 'item' && obj.kind === 'tree', road = ot === 'road';
      const show = { areaKind: ot === 'area', treeKind: wood, density: wood, treeHeight: wood, treeEdge: wood, type: ot === 'barrier', smooth: ot === 'barrier' || road, closed: ot === 'barrier',
        itemKind: ot === 'item' && !lone, style: styled, size: sized, depth: deep, height: high, rot: ot === 'item' && !lone, surface: road, roadWidth: road };
      const value = { areaKind: obj.kind, treeKind: obj.tree, density: obj.density, treeHeight: obj.height, treeEdge: obj.edge !== false, type: obj.type, smooth: obj.smooth, closed: obj.closed, itemKind: obj.kind,
        style: obj.style, size: obj.size, depth: obj.depth, height: obj.height, rot: obj.rot, surface: obj.surface, roadWidth: obj.width };
      if (wood) $('#objDensity').textContent = `one every ${num(treeSpacing(obj.density), 1)} m`;
      for (const input of $$('#panel [data-obj]')) {
        const key = input.dataset.obj;
        input.closest('label').hidden = !show[key];
        if (key === 'style' && styled && input.dataset.kind !== obj.kind) {
          input.dataset.kind = obj.kind; input.textContent = '';
          for (const [sk, label] of Object.entries(k.styles)) input.append(el('option', { value: sk, text: label }));
        }
        if (key === 'depth' && deep) { input.min = k.deep[0]; input.max = k.deep[1]; }
        if (key === 'height' && high) { input.min = k.high[0]; input.max = k.high[1]; $('#objHeightLabel').textContent = k.heightLabel; }
        if (key === 'size' && sized) { input.min = k.min; input.max = k.max; $('#objSizeLabel').textContent = k.sizeLabel; }
        if (key === 'closed') input.disabled = ot === 'barrier' && obj.points.length < 3;
        if (show[key] && (input !== active || force)) writeInput(input, value[key]);
      }
      let note = '';
      if (wood) {
        // how many were really planted comes from the last build; until then, an estimate from the outline
        const counts = this.scene && !this.sceneTimer ? this.scene.overlay.treeCounts : null, planted = counts ? counts[osel.index] : null;
        const even = treeEstimate({ ...obj, edge: false });
        note = (planted != null ? `${planted.toLocaleString('en')} trees` : `About ${treeEstimate(obj).toLocaleString('en')} trees`)
          + (obj.edge !== false ? ` (about ${even.toLocaleString('en')} if it were as thick all through): thick for 30 m in from its edges and along the track, a few in the middle.` : ', as thick in the middle as at the edges.')
          + ' Click inside the area to pick it up again. Drag a point, or the outline to move it all; double-click the outline to add a point.'
          + (this.scene && this.scene.warnings.some(w => /^The areas of trees/.test(w)) ? ` The project has the most trees a track gets (${MAX_TREES.toLocaleString('en')}); every area was thinned to fit.` : '');
      } else if (ot === 'area') note = `${obj.points.length} points. Drag a point, or the middle to move it all; double-click an edge to add a point. Gravel slows cars down; runoff grips like the track.`;
      else if (ot === 'barrier') {
        const line = barrierLength(obj);
        note = `${num(line, line < 100 ? 1 : 0)} m long, ${obj.points.length} points. Drag a point, or the line to move it all; double-click the line to add a point. Delete removes the selected point, or the whole barrier when none is.`;
      } else if (road) {
        const line = barrierLength(obj);
        note = `${num(line, line < 100 ? 1 : 0)} m long, ${obj.points.length} points. It lies on the ground as it is; cars can drive on it, but a lap that uses it does not count. Drag a point, or the road to move it all; double-click it to add a point.`;
      } else if (obj.kind === 'gantry') note = 'It faces along the road it spans: drag it onto the track and it centres itself; the span is the gap between its posts. The round handle turns it.';
      else if (obj.kind === 'crane') note = 'The line is its jib, overhead. Drag to move it, and the round handle to turn it.';
      else if (obj.kind === 'building') note = `${Math.max(1, Math.round(obj.height / 3))} storey${Math.round(obj.height / 3) > 1 ? 's' : ''}. The white edge is the front, where the door is. Drag to move it, and the round handle to turn it.`;
      else note = obj.kind === 'tree' ? 'Drag to move it.' : 'Drag to move it, and the round handle to turn it. Ctrl-click another item to select both.';
      $('#objInfo').textContent = note;
      $('[data-action="deleteObject"]').textContent = osel.node != null && obj.points && obj.points.length > (ot === 'area' ? 3 : 2) ? 'Delete point'
        : `Delete ${ot === 'area' ? 'area' : ot === 'barrier' ? 'barrier' : road ? 'road' : (KIND_LABELS.item[1][obj.kind] || 'item').toLowerCase()}`;
    }

    // info lines
    let info = 'Pick the Draw tool and click to place the first nodes.';
    if (D.ok) {
      let lo = Infinity, hi = -Infinity, steep = 0;
      for (let i = 0; i < D.path.n; i++) { lo = Math.min(lo, D.Y[i]); hi = Math.max(hi, D.Y[i]); steep = Math.max(steep, Math.abs(D.slope[i])); }
      info = `${D.closed ? 'Lap' : 'Length'} ${Math.round(D.length)} m · ${D.closed ? (D.clockwise ? 'clockwise' : 'anti-clockwise') : 'open'} · elevation ${num(lo)} to ${num(hi)} m · steepest ${num(steep * 100)}%`;
    }
    $('#trackInfo').textContent = info;
    $('#pitInfo').textContent = !p.pit.enabled ? 'No pit lane yet. Pick the Pit lane tool, then click where it leaves the track and where it rejoins. Without one, cars start Practice from the grid.'
      : D.pit ? `${D.pit.boxes.length} of ${p.pit.boxes} pit boxes placed. Drag the diamond nodes to reshape the lane; double-click it to add one.`
        : 'The pit lane needs a closed track.';
    const car = CAR_PRESETS[p.car.preset];
    $('#carInfo').textContent = `${car.length.toFixed(2)} m long, ${car.width.toFixed(2)} m wide, ${car.height.toFixed(2)} m high. Drag it in the editor to compare against the track.`;
    $('#meshInfo').textContent = this.scene ? `Preview: ${Math.round(this.scene.info.tris).toLocaleString('en-GB')} triangles in ${this.scene.meshes.length} meshes (built in ${Math.round(this.buildMs)} ms). Exports use the full terrain grid.` : '';

    // hint, status, title
    $('#hint').textContent = this.hintOverride || (this.tool === 'draw' ? (p.track.closed ? TOOL_HINTS.drawClosed : TOOL_HINTS.drawOpen) : TOOL_HINTS[this.tool]) || '';
    $('#stLength').textContent = D.ok ? `${D.closed ? 'Lap' : 'Length'} ${Math.round(D.length)} m · ${p.track.nodes.length} nodes` : `${p.track.nodes.length} node${p.track.nodes.length === 1 ? '' : 's'}`;
    const warn = this.warnings(), wb = $('#stWarn');
    wb.hidden = warn.length === 0;
    wb.textContent = `⚠ ${warn.length} thing${warn.length === 1 ? '' : 's'} to check`;
    wb.title = warn.join('\n');
    this.updateStatus();
    this.updateTitle();
  }

  updateStatus() {
    const m = this.editor.mouse, D = this.D;
    let text = '';
    if (m.inside) {
      text = `x ${num(m.x)}  z ${num(m.z)} m`;
      if (D.ok) {
        const pr = projectToPath(D.path, m.x, m.z);
        if (Math.abs(pr.d) <= sampleAt(D.path, D.half, pr.s) + 2) {
          text += `  ·  ${Math.round(pr.s)} m round the lap  ·  elevation ${num(sampleAt(D.path, D.Y, pr.s))} m  ·  gradient ${num(sampleAt(D.path, D.slope, pr.s) * 100)}%`;
        }
      }
    }
    $('#stCursor').textContent = text;
    const mpp = 1 / this.editor.view.zoom;
    $('#stZoom').textContent = mpp >= 1 ? `1 px = ${num(mpp, 1)} m` : `1 px = ${num(mpp * 100, 0)} cm`;
  }

  updateTitle() {
    const name = this.fileName || this.project.meta.name || 'Untitled';
    const title = `${this.dirty ? '● ' : ''}${name} — AC Track Builder`;
    if (document.title !== title) document.title = title;
    this.syncDirty();
  }

  // ------------------------------------------------------------------ UI wiring
  bindUi() {
    document.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || b.closest('#modal') || b.closest('#toasts')) return;
      const d = b.dataset;
      if (d.action) this.action(d.action);
      else if (d.tool) this.setTool(d.tool);
      else if (d.view) this.setView(d.view);
      else if (d.cam) this.setCam(d.cam);
      else if (d.profile) this.setProfile(d.profile);
      else if (d.kind && KIND_LABELS[this.tool]) { this.kinds[this.tool] = d.kind; this.requestUi(); }
      else if (b.id === 'stWarn') this.showWarnings();
      b.blur();
    });

    // the lists of kinds come from the model, so the names are the same everywhere
    const lists = { area: AREA_KINDS, barrier: BARRIER_TYPES, item: KIND_LABELS.item[1], tree: TREE_TYPES, ground: GROUND_TYPES, road: ROAD_SURFACES, kerb: KERB_TYPES, kerbSide: { left: 'Left', right: 'Right' } };
    $('#layoutPick').addEventListener('change', e => { this.setLayout(parseInt(e.target.value, 10)); e.target.blur(); });
    for (const s of $$('select[data-options]')) for (const [k, label] of Object.entries(lists[s.dataset.options])) s.append(el('option', { value: k, text: label }));

    const panel = $('#panel');
    panel.addEventListener('input', e => this.onPanel(e.target, false));
    panel.addEventListener('change', e => this.onPanel(e.target, true));
    panel.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.target.blur(); });

    $('#driveSlider').addEventListener('input', e => {
      if (!this.view3d) return;
      this.view3d.setPlaying(false); this.view3d.setDrive(e.target.value / 1000);
      this.hoverS = e.target.value / 1000 * this.D.length; this.editor.requestDraw(); this.requestUi();
    });
    $('#driveSpeed').addEventListener('change', e => {
      if (this.view3d) { this.view3d.asCar = e.target.value === 'car'; if (!this.view3d.asCar) this.view3d.speed = parseFloat(e.target.value) / 3.6; }
      e.target.blur();
    });
    const driveLine = $('#driveLine');
    if (store.get('tb.driveLine') === 'centre') driveLine.value = 'centre';
    if (this.view3d) this.view3d.onLine = driveLine.value !== 'centre';
    driveLine.addEventListener('change', () => {
      store.set('tb.driveLine', driveLine.value);
      if (this.view3d) { this.view3d.onLine = driveLine.value !== 'centre'; this.view3d.requestRender(); }
      driveLine.blur();
    });

    // Satellite map: show what was understood from the pasted text, Enter loads, the slider rescales.
    const coords = $('#mapCoords'), mapSize = $('#mapSize');
    const showParsed = () => {
      const text = coords.value.trim(), c = geo.parseCoordinates(text), out = $('#mapParsed');
      out.classList.toggle('bad', !!text && !c);
      out.textContent = !text ? '' : c ? `Understood as ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}` + (Math.abs(c.lat) < 1e-9 && Math.abs(c.lng) < 1e-9 ? ' (that is in the sea off Africa)' : '')
        : /goo\.gl|maps\.app/i.test(text) ? 'Short links do not contain the coordinates. Open the link, then copy the coordinates or the full address.'
          : 'No coordinates found in that. They look like 52.07330, -1.01470.';
    };
    coords.addEventListener('input', showParsed);
    coords.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.action('mapLoad'); } });
    if (store.get('tb.mapSize') && [...mapSize.options].some(o => o.value === store.get('tb.mapSize'))) mapSize.value = store.get('tb.mapSize');
    mapSize.addEventListener('change', () => { store.set('tb.mapSize', mapSize.value); mapSize.blur(); });
    // Two percentage controls, each a slider (50 to 500 %, evenly spaced by ratio) with a box for exact values.
    const pctControl = (slider, box, apply) => {
      slider.addEventListener('input', () => { const v = pctFromSlider(+slider.value); box.value = String(v); apply(v / 100, false); });
      slider.addEventListener('change', () => { apply(pctFromSlider(+slider.value) / 100, true); slider.blur(); });
      box.addEventListener('change', () => {
        const v = Math.max(+box.min, Math.min(+box.max, parseFloat(box.value)));
        if (Number.isFinite(v)) apply(v / 100, true);
        this.refreshUi(true);
      });
    };
    pctControl($('#mapScale'), $('#mapScaleNum'), (v, final) => this.setMapScale(v, final));
    pctControl($('#heightScale'), $('#heightScaleNum'), (v, final) => this.setHeightScale(v, final));

    // The strip under the editor is resized by its top edge; the height is a view preference.
    const grip = $('#profileGrip'), strip = $('#profile');
    const setStripHeight = (h, save) => {
      h = Math.round(Math.max(90, Math.min(Math.max(90, window.innerHeight - 260), h)));
      document.documentElement.style.setProperty('--profile-h', `${h}px`);
      if (save) store.set('tb.profileH', String(h));
    };
    let gripDrag = null;
    grip.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      gripDrag = { y: e.clientY, h: strip.offsetHeight }; grip.classList.add('dragging');
    });
    grip.addEventListener('pointermove', e => { if (gripDrag) setStripHeight(gripDrag.h + gripDrag.y - e.clientY, false); });
    const gripEnd = () => { if (!gripDrag) return; gripDrag = null; grip.classList.remove('dragging'); store.set('tb.profileH', String(strip.offsetHeight)); };
    grip.addEventListener('pointerup', gripEnd);
    grip.addEventListener('pointercancel', gripEnd);
    grip.addEventListener('dblclick', () => setStripHeight(150, true));
    grip.addEventListener('keydown', e => {
      const step = { ArrowUp: 24, ArrowDown: -24 }[e.key];
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      setStripHeight(strip.offsetHeight + step, true);
    });
    window.addEventListener('resize', () => setStripHeight(strip.offsetHeight, false));
    const savedStrip = parseFloat(store.get('tb.profileH'));
    if (Number.isFinite(savedStrip)) setStripHeight(savedStrip, false);

    document.addEventListener('keydown', e => this.onKey(e));
    document.addEventListener('keyup', e => { if (e.code === 'Space') { this.editor.space = false; this.editor.requestDraw(); } });
    window.addEventListener('blur', () => { this.editor.space = false; });

    // drag and drop / paste
    const pane = $('#pane2d');
    document.addEventListener('dragover', e => e.preventDefault());
    document.addEventListener('drop', e => e.preventDefault());
    pane.addEventListener('dragenter', () => pane.classList.add('drop-target'));
    pane.addEventListener('dragleave', e => { if (!pane.contains(e.relatedTarget)) pane.classList.remove('drop-target'); });
    pane.addEventListener('drop', e => {
      e.preventDefault(); pane.classList.remove('drop-target');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) this.dropFile(file);
    });
    document.addEventListener('paste', e => {
      if (this.modalOpen || ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      const item = [...(e.clipboardData ? e.clipboardData.items : [])].find(it => it.kind === 'file' && it.type.startsWith('image/'));
      if (item) { e.preventDefault(); this.setReferenceFile(item.getAsFile()); }
    });

    if (!io.isDesktop) window.addEventListener('beforeunload', e => { if (this.dirty) { e.preventDefault(); e.returnValue = ''; } });
    io.onCommand(cmd => { if (cmd === 'save-and-close') this.save().then(ok => { if (ok) io.closeWindow(); }); });
  }

  onPanel(input, final) {
    const path = input.dataset.path, key = input.dataset.node;
    if (input.dataset.obj) { this.onObjectPanel(input, final); return; }
    if (!path && !key) return;
    const v = readInput(input);
    if (v === undefined || (key === 'kerb' && v === '')) { if (final) this.refreshUi(true); return; }
    const p = this.project;
    if (key) {
      const sel = [...this.selection].filter(i => i < p.track.nodes.length);
      if (!sel.length) return;
      this.edit(() => { for (const i of sel) p.track.nodes[i][key] = v; }, { light: !final });
    } else if (path.startsWith('meta.')) {
      setPath(p, path, v); this.requestUi();
    } else if (path.startsWith('reference.')) {
      if (!p.reference) return;
      setPath(p, path, v); this.editor.requestDraw(); this.requestUi();
    } else {
      this.edit(() => {
        setPath(p, path, v);
        if (path === 'extras.kerbType') this.kinds.kerb = v;
        // The side and the gap only shape a newly generated lane, so rebuild it between the same two ends.
        if (final && (path === 'pit.side' || path === 'pit.gap') && this.D.pit) {
          const d = deriveTrack(p);
          if (d.pit) p.pit.nodes = generatePitNodes(p, d, this.D.pit.entryS, this.D.pit.exitS);
          this.pitSel = null;
        }
      }, { light: !final });
    }
    if (final) { writeInput(input, v); this.commit(); }
  }

  /** A change in the "Selected object" section. */
  onObjectPanel(input, final) {
    const obj = objectOf(this.project, this.objSel), key = input.dataset.obj, v = readInput(input);
    if (key.startsWith('kerb')) {
      const p = this.project, i = this.kerbSel;
      if (v === undefined || v === '' || !kerbNow(this, i)) { if (final) this.refreshUi(true); return; }
      this.edit(() => {
        this.ownKerbs();
        const k = p.kerbs[i];
        if (!k) return;
        if (key === 'kerbType') { k.type = v; this.kinds.kerb = v; }
        else if (key === 'kerbSide') k.side = v;
        else if (key === 'kerbWidth') k.width = Math.max(KERB_WIDTH[0], Math.min(KERB_WIDTH[1], v));
        else if (key === 'kerbLength') { const now = kerbNow(this, i), nk = kerbFromRange(this.D, k.side, k.type, k.width, now.from, Math.max(KERB_MIN_LENGTH, v)); k.b = nk.b; }
      }, { light: !final });
      if (final) { this.commit(); this.refreshUi(true); }
      return;
    }
    if (!obj || v === undefined || v === '') { if (final) this.refreshUi(true); return; }
    this.edit(() => {
      if (key === 'treeEdge') { obj.edge = !!v; this.treeNext.edge = !!v; }
      else if (key === 'areaKind') {
        obj.kind = v;
        if (v === 'trees') Object.assign(obj, { ...this.treeNext, ...(obj.density ? { density: obj.density, tree: obj.tree, height: obj.height } : {}) });
        else { delete obj.density; delete obj.tree; delete obj.height; }
      } else if (key === 'treeKind') { obj.tree = v; this.treeNext.tree = v; }
      else if (key === 'density') { obj.density = v; this.treeNext.density = v; }
      else if (key === 'treeHeight') { obj.height = v; this.treeNext.height = v; }
      else if (key === 'type') obj.type = v;
      else if (key === 'smooth') obj.smooth = v;
      else if (key === 'closed') obj.closed = v && obj.points.length >= 3;
      else if (key === 'itemKind') {
        const k = ITEM_KINDS[v];
        obj.kind = v; obj.size = k.size;
        if (k.styles) obj.style = Object.keys(k.styles)[0]; else delete obj.style;
        if (k.deep) obj.depth = k.depth; else delete obj.depth;
        if (k.high) obj.height = k.height; else delete obj.height;
      } else if (key === 'style') obj.style = v;
      else if (key === 'depth') { const k = ITEM_KINDS[obj.kind]; if (k.deep) obj.depth = Math.max(k.deep[0], Math.min(k.deep[1], v)); }
      else if (key === 'height') { const k = ITEM_KINDS[obj.kind]; if (k.high) obj.height = Math.max(k.high[0], Math.min(k.high[1], v)); }
      else if (key === 'surface') { obj.surface = v; this.kinds.road = v; }
      else if (key === 'roadWidth') { obj.width = Math.max(2, Math.min(30, v)); this.roadNext.width = obj.width; }
      else if (key === 'size') obj.size = Math.max(ITEM_KINDS[obj.kind].min, Math.min(ITEM_KINDS[obj.kind].max, v));
      else if (key === 'rot') obj.rot = ((v % 360) + 360) % 360;
    }, { light: !final });
    if (final) { this.commit(); this.refreshUi(true); }
  }

  onKey(e) {
    if (this.modalOpen) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
    if (ctrl && k === 's') { e.preventDefault(); if (typing) e.target.blur(); this.save(e.shiftKey); return; }
    if (ctrl && k === 'o') { e.preventDefault(); this.action('open'); return; }
    if (ctrl && k === 'n') { e.preventDefault(); this.action('new'); return; }
    if (typing) { if (e.key === 'Escape') e.target.blur(); return; }
    if (ctrl && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (ctrl && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (ctrl && k === 'a') { e.preventDefault(); this.selectNodes(this.project.track.nodes.map((_, i) => i)); return; }
    if (ctrl || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); this.editor.space = true; return; }
    const tools = { v: 'select', d: 'draw', s: 'start', p: 'pit', r: 'image', m: 'measure', c: 'car', a: 'area', b: 'barrier', t: 'item', l: 'line', o: 'road', k: 'kerb' };
    if (tools[k]) { this.setTool(tools[k]); return; }
    if (k === 'f') { this.editor.fit(); return; }
    const draft = this.editor.draft;
    if (k === 'delete' || k === 'backspace') {
      e.preventDefault();
      if (draft) { draft.points.pop(); if (!draft.points.length) this.editor.draft = null; this.editor.requestDraw(); }      // take back the last point
      else if (this.tool === 'line') this.action('deletePin');
      else this.action('deleteNodes');
      return;
    }
    if (k === 'enter') {
      if (draft) finishDraft(this.editor, false);
      else if (this.tool === 'draw' && !this.project.track.closed) this.action('closeLoop');
      return;
    }
    if (k === 'escape') {
      if (draft) this.editor.draft = null;
      else if (this.editor.calib || this.editor.pitFirst != null || this.editor.measure) { this.editor.calib = null; this.editor.pitFirst = null; this.editor.measure = null; this.hintOverride = null; }
      else if (this.tool !== 'select') this.setTool('select');
      else { this.selectNodes([]); this.selectObject(null); this.selectKerb(null); }
      this.editor.requestDraw(); this.requestUi();
      return;
    }
    const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (arrows[k]) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1, [dx, dz] = arrows[k], p = this.project;
      if (this.selection.size) this.edit(() => { for (const i of this.selection) { const n = p.track.nodes[i]; if (n) { n.x += dx * step; n.z += dz * step; } } }, { light: true });
      else if (this.pitSel != null && p.pit.nodes[this.pitSel]) this.edit(() => { const n = p.pit.nodes[this.pitSel]; n.x += dx * step; n.z += dz * step; }, { light: true });
      else if (this.multi.length > 1) this.edit(() => { for (const i of this.pickedItems()) { p.items[i].x += dx * step; p.items[i].z += dz * step; } }, { light: true });
      else if (objectOf(p, this.objSel)) {
        const obj = objectOf(p, this.objSel), node = this.objSel.node;
        const list = !obj.points ? [obj] : node != null ? [obj.points[node]] : obj.points;
        this.edit(() => { for (const q of list) { q.x += dx * step; q.z += dz * step; } }, { light: true });
      } else return;
      clearTimeout(this.nudgeTimer);
      this.nudgeTimer = setTimeout(() => { this.edit(null); this.commit(); }, 400);
    }
  }

  // ------------------------------------------------------------------ actions
  async action(name) {
    const p = this.project, D = this.D;
    try {
      switch (name) {
        case 'new':
          if (await this.confirmDiscard()) { this.loadProject(newProject()); io.recovery.clear(); }
          break;
        case 'example':
          if (await this.confirmDiscard()) { this.loadProject(sampleProject(), { dirty: false }); this.toast('Example circuit loaded. Try the 3D preview’s Drive button.'); }
          break;
        case 'open': await this.open(); break;
        case 'save': await this.save(false); break;
        case 'saveAs': await this.save(true); break;
        case 'undo': this.undo(); break;
        case 'redo': this.redo(); break;
        case 'fit': this.editor.fit(); break;
        case 'fit3d': if (this.view3d) { this.setCam('orbit'); this.view3d.fit(); } break;
        case 'drivePlay': if (this.view3d) { this.view3d.setPlaying(!this.view3d.playing); this.requestUi(); } break;
        case 'exportAc': await this.exportAc(); break;
        case 'exportGlb': await this.exportGlb(); break;
        case 'widthAll':
          this.edit(() => { for (const n of p.track.nodes) n.width = p.track.defaultWidth; }); this.commit();
          break;
        case 'reverse':
          if (p.track.nodes.length < 2) break;
          this.edit(() => {
            p.track.nodes.reverse();
            for (const n of p.track.nodes) { n.camber = -n.camber; n.kerb = n.kerb === 'left' ? 'right' : n.kerb === 'right' ? 'left' : n.kerb; }
            if (p.kerbs) p.kerbs = reverseKerbs(p.kerbs);
            p.pit.nodes.reverse(); p.pit.side = p.pit.side === 'left' ? 'right' : 'left';
            [p.pit.limitIn, p.pit.limitOut] = [p.pit.limitOut, p.pit.limitIn];
            p.start.pole = p.start.pole === 'left' ? 'right' : 'left';
            p.car.heading += Math.PI;
          });
          this.selectNodes([]); this.commit();
          this.toast('Direction reversed. Camber, kerb sides and the pit side were swapped to match.');
          break;
        case 'closeLoop':
          if (p.track.nodes.length < 3) { this.toast('A loop needs at least three nodes.'); break; }
          this.edit(() => { p.track.closed = true; }); this.commit();
          if (this.tool === 'draw') this.setTool('select');
          break;
        case 'openLoop':
          this.edit(() => { p.track.closed = false; }); this.commit();
          break;
        case 'deleteNodes': case 'deleteObject': this.deleteSelected(); break;
        case 'kerbsAuto':
          if (!p.kerbs) break;
          this.kerbSel = null;
          this.edit(() => { p.kerbs = null; p.extras.kerbs = true; }); this.commit();
          this.toast('Kerbs are found from the corners again. Undo brings the ones you kept back.');
          break;
        case 'layoutAdd': {
          if (p.layouts.length >= MAX_LAYOUTS) { this.toast(`A project holds up to ${MAX_LAYOUTS} layouts.`); break; }
          const from = p.layouts[p.layout].name;
          const name = await this.askText('Add a layout', 'Name', `Layout ${p.layouts.length + 1}`,
            `It starts as a copy of “${from}”: move, add or delete nodes to make it a different way round. Scenery, barriers, areas, service roads and terrain are shared by every layout.`);
          if (!name) break;
          this.commit();
          this.selection = new Set(); this.anchor = null; this.pitSel = null; this.pinSel = null;
          this.edit(() => { p.layouts.push(copyLayout(p, p.layout, name)); p.layout = p.layouts.length - 1; });
          this.commit();
          this.toast(`Layout “${name}” added. You are working on it now.`);
          break;
        }
        case 'layoutRename': {
          const name = await this.askText('Rename the layout', 'Name', p.layouts[p.layout].name, 'On export the name follows the track’s: “Track name - Layout name”.');
          if (!name) break;
          p.layouts[p.layout].name = name;
          this.commit(); this.requestUi();
          break;
        }
        case 'layoutDelete': {
          if (p.layouts.length < 2) break;
          const name = p.layouts[p.layout].name;
          if (!await this.confirm('Delete this layout?', `“${name}” goes: its track, start line, pit lane and racing line. The other layouts and everything they share stay. Undo brings it back.`, 'Delete layout')) break;
          this.commit();
          this.selection = new Set(); this.anchor = null; this.pitSel = null; this.pinSel = null;
          this.edit(() => { p.layouts.splice(p.layout, 1); p.layout = Math.min(p.layout, p.layouts.length - 1); });
          this.commit();
          break;
        }
        case 'deletePin':
          if (this.pinSel != null && p.line.pins[this.pinSel]) { this.edit(() => { p.line.pins.splice(this.pinSel, 1); }); this.pinSel = null; this.commit(); }
          break;
        case 'lineAuto':
          if (p.line.pins.length) { this.edit(() => { p.line.pins = []; }); this.pinSel = null; this.commit(); }
          break;
        case 'pitLimitsAuto':
          this.edit(() => { p.pit.limitIn = null; p.pit.limitOut = null; }); this.commit();
          break;
        case 'barriersEdit': {
          // the automatic barriers become ordinary hand-drawn ones, with few enough points to edit
          const runs = this.scene && p.extras.barriers ? this.scene.overlay.barriers : [];
          if (!runs.length) break;
          const made = [];
          for (const r of runs) {
            const pts = [];
            for (let k = 0; k < r.line.length; k += 2) pts.push({ x: r.line[k], z: r.line[k + 1] });
            const few = simplifyLine(pts, 0.35).map(q => ({ x: Math.round(q.x * 100) / 100, z: Math.round(q.z * 100) / 100 }));
            if (few.length >= 2) made.push({ type: r.type, closed: r.loop && few.length >= 3, smooth: true, points: few });
          }
          this.edit(() => { p.barriers.push(...made); p.extras.barriers = false; });
          this.commit(); this.setTool('select');
          this.toast(`The barriers are now ${made.length} separate pieces you can edit: click one to move its points, change what it is made of, or delete it.`, { action: { label: 'Undo', fn: () => this.undo() } });
          break;
        }
        case 'pitRegen':
          if (!D.pit) break;
          this.edit(() => { p.pit.nodes = generatePitNodes(p, D, D.pit.entryS, D.pit.exitS); }); this.pitSel = null; this.commit();
          break;
        case 'pitRemove':
          this.edit(() => { p.pit.enabled = false; p.pit.nodes = []; }); this.pitSel = null; this.commit();
          break;
        case 'loadImage': { const file = await io.pickImage(); if (file) await this.setReferenceFile(file); break; }
        case 'removeImage':
          if (!p.reference) break;
          p.reference = null; this.syncRefImage(); this.editor.calib = null; this.edit(null); this.commit();
          break;
        case 'calibrate':
          if (!p.reference) { this.toast('Load a reference image first.'); break; }
          this.setTool('image');
          this.editor.calib = { points: [] };
          this.setHint('Calibrate: click two points on the image that are a known distance apart (for example both ends of a straight). Esc cancels.');
          break;
        case 'mapLoad': await this.loadMap(); break;
        case 'mapElevation': await this.applyMapElevation(); break;
        case 'stripZoomIn': this.profile.zoomH(1.6); break;
        case 'stripZoomOut': this.profile.zoomH(1 / 1.6); break;
        case 'stripZoomReset': this.profile.resetView(); break;
        case 'carToStart': {
          if (!D.ok) { this.toast('Draw a track first.'); break; }
          const q = pathAt(D.path, D.closed ? D.startS - 4 : Math.min(4, D.length));
          this.edit(() => { p.car.x = q.x; p.car.z = q.z; p.car.heading = Math.atan2(q.tz, q.tx); p.car.visible = true; }); this.commit();
          break;
        }
        case 'carTurn': this.edit(() => { p.car.heading += Math.PI; }); this.commit(); break;
        default: console.warn('Unknown action', name);
      }
    } catch (err) {
      console.error(err);
      this.toast(err.message || String(err), { error: true });
    }
  }

  deleteSelected() {
    const p = this.project, osel = this.objSel, obj = objectOf(p, osel);
    if (this.kerbSel != null && kerbNow(this, this.kerbSel)) {
      const i = this.kerbSel;
      this.edit(() => { this.ownKerbs(); p.kerbs.splice(i, 1); });
      this.kerbSel = null;
      this.commit();
    } else if (this.multi.length > 1) {
      const gone = new Set(this.pickedItems());
      this.edit(() => { p.items = p.items.filter((_, i) => !gone.has(i)); });
      this.multi = [];
      this.commit();
    } else if (obj) {
      const least = osel.type === 'area' ? 3 : 2;
      if (osel.node != null && obj.points && obj.points.length > least) {
        this.edit(() => { obj.points.splice(osel.node, 1); if (obj.points.length < 3) obj.closed = false; });
        this.objSel = { ...osel, node: null };
      } else {
        this.edit(() => { p[{ area: 'areas', barrier: 'barriers', item: 'items', road: 'roads' }[osel.type]].splice(osel.index, 1); });
        this.objSel = null;
      }
      this.commit();
    } else if (this.selection.size) {
      const keep = p.track.nodes.filter((_, i) => !this.selection.has(i));
      this.edit(() => { p.track.nodes = keep; if (keep.length < 3) p.track.closed = false; });
      this.selectNodes([]); this.commit();
    } else if (this.pitSel != null) {
      if (p.pit.nodes.length <= 2) { this.toast('A pit lane needs at least two nodes. Use Remove in the Pit lane panel to delete it.'); return; }
      this.edit(() => { p.pit.nodes.splice(this.pitSel, 1); });
      this.pitSel = null; this.commit();
    }
  }

  showWarnings() {
    const list = el('ul');
    for (const w of this.warnings()) list.append(el('li', { text: w }));
    this.modal({ title: 'Things to check', body: [list], buttons: [{ label: 'Close', value: true, primary: true }] });
  }

  // ------------------------------------------------------------------ reference image
  async dropFile(file) {
    if (/\.actrack$/i.test(file.name) || file.type === 'application/json') {
      if (!(await this.confirmDiscard())) return;
      try { this.loadProject(parseProject(await file.text()), { name: file.name }); }
      catch (err) { this.toast(err.message, { error: true }); }
    } else await this.setReferenceFile(file);
  }

  async setReferenceFile(file) {
    if (!file || !file.type.startsWith('image/')) { this.toast('That file is not an image.', { error: true }); return; }
    try {
      let dataUrl = await readAsDataUrl(file);
      const img = await loadImage(dataUrl);
      let w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) throw new Error('That image has no size. Try a PNG or JPEG instead.');
      const MAX = 4096, plain = file.type === 'image/png' || file.type === 'image/jpeg';
      if (!plain || Math.max(w, h) > MAX || file.size > 8e6) {
        // Keep project files a sensible size, and in a format the Blender export can embed.
        const k = Math.min(1, MAX / Math.max(w, h));
        const c = el('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
        const g = c.getContext('2d');
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        dataUrl = c.toDataURL('image/jpeg', 0.88);
        w = c.width; h = c.height;
      }
      const p = this.project, old = p.reference, v = this.editor.view;
      p.reference = {
        name: file.name || 'pasted image', dataUrl,
        x: old ? old.x : v.x, z: old ? old.z : v.z,
        mpp: old && old.width ? old.mpp * old.width / w : 1,
        rotation: old ? old.rotation : 0, opacity: old ? old.opacity : 0.6,
        visible: true, locked: false, width: w, height: h, geo: null
      };
      this.syncRefImage();
      this.edit(null); this.commit();
      if (!p.track.nodes.length) this.editor.fit();
      this.toast(old ? 'Reference image replaced (same size and position as before).' : 'Image loaded at 1 metre per pixel.', old ? {} : { action: { label: 'Calibrate scale…', fn: () => this.action('calibrate') } });
    } catch (err) { this.toast(err.message, { error: true }); }
  }

  async finishCalibration(points) {
    const ref = this.project.reference;
    const measured = Math.hypot(points[1].x - points[0].x, points[1].z - points[0].z);
    if (!ref || measured < 1e-6) { this.editor.calib = null; this.hintOverride = null; this.requestUi(); return; }
    const real = await this.promptNumber('Calibrate scale', `Those two points are ${num(measured, 1)} m apart at the current scale. How far apart are they really?`, Math.round(measured), 'Distance (m)');
    this.editor.calib = null; this.hintOverride = null;
    if (real) {
      const f = real / measured, a = points[0];
      this.edit(() => { ref.mpp *= f; ref.x = a.x + (ref.x - a.x) * f; ref.z = a.z + (ref.z - a.z) * f; });   // the first point stays put
      this.commit();
      this.toast(`Scale set: ${num(ref.mpp, 3)} m per pixel.`);
    }
    this.editor.requestDraw(); this.requestUi();
  }

  // ------------------------------------------------------------------ satellite map
  /** A toast that stays up while something is fetched; returns how to update and close it. */
  progressToast(label) {
    const t = this.toast(label, { sticky: true }), span = t.querySelector('span');
    return { set: (done, total) => { span.textContent = `${label} ${done} of ${total}`; }, close: () => t.remove() };
  }

  async loadMap() {
    if (this.mapBusy) return;
    const input = $('#mapCoords'), c = geo.parseCoordinates(input.value);
    if (!c) {
      this.toast(input.value.trim() ? 'No coordinates found in that. In Google Maps, right-click the place and click the coordinates to copy them.' : 'Paste the coordinates of the circuit first.', { error: true });
      input.focus();
      return;
    }
    const size = parseFloat($('#mapSize').value) || 2000;
    const progress = this.progressToast('Loading the satellite map…');
    this.mapBusy = true; this.requestUi();
    try {
      const map = await geo.loadSatellite({ lat: c.lat, lng: c.lng, size, onProgress: progress.set });
      const p = this.project, old = p.reference, v = this.editor.view;
      // A map that replaces another map lands where it belongs beside it, so a track already traced still lines up.
      const keep = old && old.geo;
      const [x, z] = keep ? geo.latLngToWorld(old, map.lat, map.lng) : [v.x, v.z];
      p.reference = {
        name: `Satellite map ${map.lat.toFixed(5)}, ${map.lng.toFixed(5)}`, dataUrl: map.dataUrl, x, z,
        mpp: map.mpp * (keep ? geo.mapScale(old) : 1), rotation: keep ? old.rotation : 0,
        opacity: old ? old.opacity : 0.85, visible: true, locked: false, width: map.width, height: map.height,
        geo: { lat: map.lat, lng: map.lng, mpp: map.mpp }
      };
      this.syncRefImage();
      this.edit(null); this.commit();
      if (!p.track.nodes.length) this.editor.fit();
      const across = size >= 1000 ? `${size / 1000} km` : `${size} m`;
      this.toast(`Satellite map loaded: ${across} across, ${num(map.mpp, 2)} m per pixel, true to scale.`
        + (map.missing ? ` ${map.missing} piece${map.missing === 1 ? ' is' : 's are'} missing (grey).` : '')
        + (!keep && p.track.nodes.length ? ' Use the Image tool to slide it under your track.' : ''));
    } finally { progress.close(); this.mapBusy = false; this.requestUi(); }
  }

  /** Map scale: resize the map and everything drawn on it, about the middle of the map. */
  setMapScale(target, final) {
    const p = this.project, ref = p.reference;
    if (!ref || !ref.geo || !(target > 0)) return;
    const f = target / geo.mapScale(ref);
    if (Math.abs(f - 1) > 1e-9) this.edit(() => scaleLayout(p, f, ref.x, ref.z), { light: !final });
    if (final) { this.edit(null); this.commit(); }
  }

  /** Height scale: exaggerate or flatten the rises and falls about the lowest point of the track. */
  setHeightScale(target, final) {
    const p = this.project;
    if (!p.track.nodes.length || !(target > 0)) return;
    const f = target / p.track.heightScale;
    if (Math.abs(f - 1) > 1e-9) this.edit(() => scaleHeights(p, f), { light: !final });
    if (final) { this.edit(null); this.commit(); }
  }

  async applyMapElevation() {
    if (this.mapBusy) return;
    const p = this.project, D = this.D, ref = p.reference;
    if (!ref || !ref.geo) { this.toast('Load a satellite map first, so the app knows where on Earth the track is.'); return; }
    if (!D.ok) { this.toast('Draw a track first.'); return; }
    const P = D.path, pts = new Float64Array(P.n * 2);
    for (let i = 0; i < P.n; i++) { const ll = geo.worldToLatLng(ref, P.x[i], P.z[i]); pts[i * 2] = ll[0]; pts[i * 2 + 1] = ll[1]; }
    const progress = this.progressToast('Loading terrain heights…');
    this.mapBusy = true; this.requestUi();
    try {
      const got = await geo.loadHeights(pts, progress.set);
      if (this.D !== D || this.project !== p) { this.toast('The track changed while the heights were loading. Press the button again.'); return; }
      // real heights, times the map scale (so slopes stay true on a resized track), times the height scale in force
      const k = geo.mapScale(ref), hs = p.track.heightScale, res = geo.nodeElevations(P, got.heights, k * hs, 20 * k);
      this.edit(() => { p.track.nodes.forEach((n, j) => { n.elevation = res.nodes[j]; }); });
      this.commit();
      this.setProfile('elevation');
      this.toast(`Elevation applied: the lap climbs ${num(res.rise, 1)} m from its lowest point (${Math.round(res.lowest)} m above sea level)`
        + `${Math.abs(hs - 1) > 5e-4 ? `, with the height scale at ${num(hs * 100, 0)}%` : ''}. `
        + 'The terrain data is coarse (a measured height every 10 to 30 m), so tidy any bumps in the strip below.', { action: { label: 'Undo', fn: () => this.undo() } });
    } finally { progress.close(); this.mapBusy = false; this.requestUi(); }
  }

  // ------------------------------------------------------------------ files
  async confirmDiscard() {
    this.commit();
    if (!this.dirty) return true;
    const answer = await this.modal({
      title: 'Save changes?', body: `“${this.fileName || this.project.meta.name}” has changes that are not saved.`,
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Don’t save', value: 'discard' }, { label: 'Save', value: 'save', primary: true }]
    });
    if (answer === 'discard') return true;
    if (answer === 'save') return this.save(false);
    return false;
  }

  async open() {
    if (!(await this.confirmDiscard())) return;
    const file = await io.openProjectFile();
    if (!file) return;
    this.loadProject(parseProject(file.text), { path: file.path, name: file.name });
    io.recovery.clear();
  }

  async save(as) {
    try {
      this.commit();
      const text = serialize(this.project);
      const path = await io.saveProjectFile(as ? null : this.filePath, text, this.fileName || `${projectSlug(this.project)}.actrack`);
      if (!path) return false;
      if (io.isDesktop) { this.filePath = path; this.fileName = baseName(path); }
      this.savedSnap = this.undoStack[this.undoIndex];
      this.recoverySnap = null; io.recovery.clear();
      this.syncDirty();
      this.requestUi();
      this.toast(io.isDesktop ? `Saved ${this.fileName}` : `Downloaded ${path}`);
      return true;
    } catch (err) {
      console.error(err);
      this.toast(`Could not save: ${err.message}`, { error: true });
      return false;
    }
  }

  writeRecovery() {
    const snap = this.undoStack[this.undoIndex];
    if (!this.dirty) { if (this.recoverySnap) { this.recoverySnap = null; io.recovery.clear(); } return; }
    if (snap === this.recoverySnap) return;
    this.recoverySnap = snap;
    Promise.resolve(io.recovery.write(serialize(this.project))).catch(err => console.warn(err));
  }
  async checkRecovery() {
    try {
      const text = await io.recovery.read();
      if (!text) return;
      const project = parseProject(text);
      if (await this.confirm('Recover unsaved work?', `AC Track Builder closed unexpectedly with unsaved changes to “${project.meta.name}”.`, 'Recover')) this.loadProject(project, { dirty: true });
      else io.recovery.clear();
    } catch (err) { console.warn(err); io.recovery.clear(); }
  }

  // ------------------------------------------------------------------ exports
  async exportAc() {
    if (!this.D.ok || !this.D.closed) { this.toast('Draw a track and close it into a loop before exporting.', { error: true }); return; }
    const meta = this.project.meta, lays = this.project.layouts;
    const open = lays.filter((l, i) => { const d = derivedLayout(this.project, i); return !d.ok || !d.closed; });
    if (open.length) { this.toast(`The layout “${open[0].name}” is not a closed loop yet. Close it, or delete the layout, before exporting.`, { error: true }); return; }
    let tracksDir = '';
    if (io.isDesktop) {       // the folder used last time, else the Assetto Corsa install found through Steam
      try { const found = await io.findAssettoCorsa(); if (found) tracksDir = found.tracksDir; } catch (err) { console.warn(err); }
    }
    const f = {
      name: el('input', { type: 'text', maxlength: '60', value: meta.name }),
      slug: el('input', { type: 'text', maxlength: '32', value: meta.slug || slugify(meta.name), spellcheck: 'false' }),
      author: el('input', { type: 'text', maxlength: '60', value: meta.author }),
      country: el('input', { type: 'text', maxlength: '60', value: meta.country }),
      city: el('input', { type: 'text', maxlength: '60', value: meta.city }),
      description: el('input', { type: 'text', maxlength: '300', value: meta.description }),
      dir: el('input', { type: 'text', readonly: true, value: tracksDir })
    };
    let slugTouched = !!meta.slug;
    f.name.addEventListener('input', () => { if (!slugTouched) f.slug.value = slugify(f.name.value); });
    f.slug.addEventListener('input', () => { slugTouched = true; });
    f.slug.addEventListener('change', () => { f.slug.value = slugify(f.slug.value); });
    const row = (label, input) => el('label', {}, el('span', { text: label }), input);
    const error = el('p', { class: 'error small' });
    const body = [
      row('Track name', f.name), row('Folder name', f.slug), row('Author', f.author), row('Country', f.country), row('City', f.city), row('Description', f.description)
    ];
    if (io.isDesktop) {
      const browse = el('button', { text: 'Browse…', type: 'button' });
      browse.addEventListener('click', async () => {
        const dir = await io.pickFolder('Choose Assetto Corsa’s content\\tracks folder', f.dir.value || undefined);
        if (dir) f.dir.value = dir;
      });
      body.push(el('label', {}, el('span', { text: 'Tracks folder' }), el('div', { class: 'path', style: 'flex:1' }, f.dir, browse)));
      if (!tracksDir) body.push(el('p', { class: 'small', text: 'Assetto Corsa was not found automatically. Choose its content\\tracks folder (or any folder to export into).' }));
      body.push(el('p', { class: 'small', text: 'A folder with the name above is written inside the tracks folder.' }));
    } else {
      body.push(el('p', { class: 'small', text: 'In a browser this downloads a .zip. Unpack it into assettocorsa\\content\\tracks.' }));
    }
    if (lays.length > 1) body.push(el('p', { class: 'small', text: `All ${lays.length} layouts are exported (${lays.map(l => l.name).join(', ')}), each as “${meta.name || 'Track name'} - layout name”, with a model of its own. It takes that many times as long.` }));
    body.push(el('p', { class: 'small', text: this.project.line.ai
      ? 'The racing line is written as the AI line, so races against AI cars can be tried. It has not been proven in the game: if the track will not load, untick "Write it as the AI line" under Racing line and AI and export again.'
      : 'No AI line is included (Racing line and AI), so drive it in Practice or Hotlap.' }));
    const warn = this.warnings();
    if (warn.length) {
      const list = el('ul'); for (const w of warn) list.append(el('li', { text: w }));
      body.push(el('p', { class: 'small', text: 'Things to check first:' }), list);
    }
    body.push(error);
    const go = await this.modal({
      title: 'Export to Assetto Corsa', body,
      buttons: [{ label: 'Cancel', value: false }, {
        label: 'Export', value: true, primary: true,
        check: () => {
          if (!f.name.value.trim()) { error.textContent = 'Give the track a name.'; return false; }
          if (io.isDesktop && !f.dir.value) { error.textContent = 'Choose the folder to export into.'; return false; }
          return true;
        }
      }]
    });
    if (go !== true) return;
    meta.name = f.name.value.trim(); meta.slug = slugify(f.slug.value || f.name.value);
    meta.author = f.author.value.trim(); meta.country = f.country.value.trim(); meta.city = f.city.value.trim(); meta.description = f.description.value.trim();
    tracksDir = f.dir.value;
    this.commit(); this.requestUi();

    const busy = this.toast('Building the track…', { sticky: true });
    await nextFrame(); await nextFrame();
    try {
      const { slug, files, layouts } = await buildAcExport(this.project, {
        maxTerrainVerts: EXPORT_TERRAIN_VERTS,
        onLayout: async (k, count, name) => { if (count > 1) { busy.firstChild.textContent = `Building layout ${k + 1} of ${count}: ${name}…`; await nextFrame(); await nextFrame(); } }
      });
      let res = await io.exportTrack(tracksDir, slug, files, false);
      if (res && res.needsConfirm) {
        const yes = await this.confirm('Folder already exists', `“${res.target}” already exists and was not made by AC Track Builder. Write this track’s files into it anyway? Files with the same names will be replaced.`, 'Write into it');
        if (!yes) return;
        res = await io.exportTrack(tracksDir, slug, files, true);
      }
      if (!res || !res.ok) throw new Error((res && res.error) || 'The export failed.');
      busy.remove();
      const total = files.reduce((n, file) => n + (typeof file.data === 'string' ? file.data.length : file.data.byteLength), 0);
      const about = l => `${Math.round(l.info.length)} m lap, ${l.info.pitboxes} pit/grid slots, ${Math.round(l.info.tris).toLocaleString('en-GB')} triangles`;
      const lines = [
        ...(layouts.length > 1 ? [...layouts.map(l => `${l.name}: ${about(l)}.`), `${sizeText(total)} in all.`] : [`${about(layouts[0])}, ${sizeText(total)}.`]),
        coarseNote(this.project, layouts[0]),
        el('p', { class: 'small', text: res.target }),
        res.zipped ? 'Unpack the .zip into assettocorsa\\content\\tracks.' : `In Content Manager or the Assetto Corsa launcher, pick the track “${meta.name}”${layouts.length > 1 ? ' and one of its layouts,' : ''} and drive it in Practice or Hotlap. If the game was already open, restart it so it sees the new track.`
      ].filter(Boolean);
      const answer = await this.modal({
        title: 'Track exported', body: lines,
        buttons: io.isDesktop ? [{ label: 'Show folder', value: 'show' }, { label: 'OK', value: true, primary: true }] : [{ label: 'OK', value: true, primary: true }]
      });
      if (answer === 'show') io.reveal(res.target);
    } catch (err) {
      console.error(err);
      this.toast(`Export failed: ${err.message}`, { error: true });
    } finally { busy.remove(); }
  }

  async exportGlb() {
    if (!this.D.ok) { this.toast('Draw a track first.', { error: true }); return; }
    const busy = this.toast('Building the model…', { sticky: true });
    await nextFrame(); await nextFrame();
    try {
      const D = deriveTrack(this.project);
      const scene = buildScene(this.project, D, { maxTerrainVerts: EXPORT_TERRAIN_VERTS });
      const bytes = await sceneToGlb(this.project, scene);
      const slug = projectSlug(this.project);
      busy.remove();
      const path = await io.saveBinary(`${slug}.glb`, 'glTF binary (opens in Blender)', 'glb', bytes);
      if (!path) return;
      if (!io.isDesktop) { this.toast(`Downloaded ${path} (${sizeText(bytes.byteLength)}). In Blender: File › Import › glTF 2.0.`); return; }
      let blender = null;
      try { blender = await io.findBlender(); } catch (err) { console.warn(err); }
      const body = [
        el('p', { class: 'small', text: path }),
        `${sizeText(bytes.byteLength)}. In Blender choose File › Import › glTF 2.0 (.glb/.gltf). Objects whose names start with REF_ are the reference car and image; the AC_ empties are the spawn and timing points.`,
        coarseNote(this.project, scene)
      ].filter(Boolean);
      const buttons = [{ label: 'Show file', value: 'show' }];
      if (blender) { body.push(`Blender was found (${blender}). It can also save this as a .blend file next to the .glb.`); buttons.push({ label: 'Also save .blend', value: 'blend' }); }
      buttons.push({ label: 'OK', value: true, primary: true });
      const answer = await this.modal({ title: 'Blender file saved', body, buttons });
      if (answer === 'show') io.reveal(path);
      if (answer === 'blend') {
        const wait = this.toast('Running Blender…', { sticky: true });
        try {
          const res = await io.convertToBlend(path);
          if (res && res.ok) this.toast(`Saved ${baseName(res.path)}`, { action: { label: 'Show file', fn: () => io.reveal(res.path) } });
          else this.toast(`Blender could not convert the file: ${(res && res.error) || 'unknown error'}`, { error: true });
        } finally { wait.remove(); }
      }
    } catch (err) {
      console.error(err);
      this.toast(`Export failed: ${err.message}`, { error: true });
    } finally { busy.remove(); }
  }
}

try {
  window.app = new App();
  const boot = $('#boot');
  if (boot) boot.remove();
} catch (err) {
  console.error(err);
  const boot = $('#boot');
  if (boot) boot.textContent = `AC Track Builder could not start: ${err.message}`;
}
