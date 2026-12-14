// The editor's handling of everything that is placed by hand beside the track: painted ground
// (runoff, gravel), service roads, barriers, scenery, and the two speed-limit lines of the pit lane.
// editor2d.js owns the canvas and the mouse; the functions here take the editor as `ed`.

import { projectToPath, pathAt, sampleAt } from './spline.js';
import { ITEM_KINDS, itemFootprint, makeItem } from './model.js';
import { barrierLine } from './barriers.js';
import { pointInPoly } from './areas.js';

const HIT = 9;                 // pixels
const ACCENT = '#ffb300', DRAFT = '#4ea1ff';
const AREA_FILL = { tarmac: 'rgba(134,138,148,0.62)', gravel: 'rgba(206,186,136,0.62)', trees: 'rgba(52,104,58,0.34)' };
const TREE_DOT = { broadleaf: '#4f9a4a', conifer: '#1f6b4a', birch: '#9cc46a', poplar: '#3f8f6e',
  jarrah: '#5f7f3f', whitegum: '#8aa86a', paperbark: '#3f7350', sheoak: '#6f8f7c', banksia: '#77902f', grasstree: '#a8c048', scrub: '#98a070', christmas: '#e09a2a' };
const BARRIER_STYLE = {
  armco:    { color: 'rgba(225,228,232,0.9)', width: 1.5, dash: [] },
  concrete: { color: 'rgba(244,244,238,0.95)', width: 3, dash: [] },
  fence:    { color: 'rgba(150,200,245,0.95)', width: 1.5, dash: [7, 3] },
  tyres:    { color: 'rgba(160,164,172,1)', width: 4, dash: [0.1, 5.5], cap: 'round' },
  hay:      { color: 'rgba(226,196,104,0.95)', width: 3.5, dash: [6, 2] }
};
const ITEM_FILL = { tree: 'rgba(66,128,58,0.9)', grandstand: 'rgba(72,104,178,0.9)', garage: 'rgba(152,156,166,0.92)',
  marshal: 'rgba(228,116,40,0.95)', tyres: 'rgba(150,154,162,0.95)', hay: 'rgba(222,190,98,0.95)',
  building: 'rgba(196,190,178,0.95)', gantry: 'rgba(120,170,235,0.95)', crane: 'rgba(236,184,36,0.95)' };
const BUILDING_FILL = { office: 'rgba(204,198,186,0.95)', warehouse: 'rgba(170,176,186,0.95)', brick: 'rgba(170,98,76,0.95)', glass: 'rgba(120,168,196,0.95)' };
const ROAD_FILL = { tarmac: 'rgba(98,101,110,0.95)', concrete: 'rgba(182,180,172,0.95)', gravel: 'rgba(196,176,128,0.95)' };
const FRONTED = new Set(['grandstand', 'garage', 'marshal', 'building']);      // kinds whose front edge is marked
const LISTS = { area: 'areas', barrier: 'barriers', item: 'items', road: 'roads' };
const LINES = new Set(['barrier', 'road']);                                    // drawn as a line through their points

export const objectOf = (project, sel) => (sel && project[LISTS[sel.type]] ? project[LISTS[sel.type]][sel.index] || null : null);

/** The line a hand-drawn barrier follows, worked out once per shape. */
const lineCache = new WeakMap();
export function lineOf(b) {
  let sig = (b.smooth ? 1 : 0) + (b.closed ? 2 : 0) + b.points.length * 4;
  for (const p of b.points) sig = sig * 1.000001 + p.x * 3.1 + p.z * 7.3;
  const c = lineCache.get(b);
  if (c && c.sig === sig) return c.line;
  const line = barrierLine(b, 2);
  lineCache.set(b, { sig, line });
  return line;
}

function segDist(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz || 1e-12;
  const f = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
  return Math.hypot(x - a.x - dx * f, z - a.z - dz * f);
}
function lineDist(line, x, z, closed) {
  let best = Infinity;
  for (let k = 0; k + 1 < line.length; k++) best = Math.min(best, segDist(x, z, line[k], line[k + 1]));
  if (closed && line.length > 2) best = Math.min(best, segDist(x, z, line[line.length - 1], line[0]));
  return best;
}

/** The way something at (x, z) should face to look at the track, in degrees. */
export function faceTrack(ed, x, z) {
  const D = ed.app.D;
  if (!D.ok) return 0;
  const pr = projectToPath(D.path, x, z);
  if (Math.hypot(pr.x - x, pr.z - z) < 0.5) return 0;
  return Math.round(((Math.atan2(pr.z - z, pr.x - x) * 180 / Math.PI) % 360 + 360) % 360) % 360;
}

/**
 * Turn a newly placed item the way it should stand. Most things face the track. A gantry dropped on
 * or beside the road jumps onto its centre line, turns to face along it and is made wide enough to
 * clear the road with a post on each verge.
 */
function settle(ed, item, moved = false) {
  const D = ed.app.D;
  if (item.kind === 'gantry' && D.ok) {
    const pr = projectToPath(D.path, item.x, item.z), half = sampleAt(D.path, D.half, pr.s);
    if (Math.abs(pr.d) <= half + 6) {
      const q = pathAt(D.path, pr.s), k = ITEM_KINDS.gantry, span = Math.max(k.min, Math.min(k.max, Math.ceil(2 * half + 5)));
      item.x = q.x; item.z = q.z;
      item.rot = Math.round(((Math.atan2(q.tz, q.tx) * 180 / Math.PI) % 360 + 360) % 360) % 360;
      // one being moved along the road keeps the span it was given, unless the road there is too wide for it
      item.size = moved ? Math.max(item.size, Math.min(k.max, Math.ceil(2 * half + 2))) : span;
      return;
    }
    if (!moved) item.rot = (faceTrack(ed, item.x, item.z) + 90) % 360;
    return;
  }
  if (!moved) item.rot = faceTrack(ed, item.x, item.z);
}

// ---------------------------------------------------------------------------------------------- hit testing

function hitItem(ed, item, m) {
  const { w, d } = itemFootprint(item), pad = 4 / ed.view.zoom, least = 5 / ed.view.zoom;
  const r = item.rot * Math.PI / 180, dx = m.x - item.x, dz = m.z - item.z;
  const f = dx * Math.cos(r) + dz * Math.sin(r), a = -dx * Math.sin(r) + dz * Math.cos(r);
  return Math.abs(f) <= Math.max(d / 2, least) + pad && Math.abs(a) <= Math.max(w / 2, least) + pad;
}

/** Where the handle that turns the selected item is, in metres. */
function rotateHandle(ed, item) {
  if (item.kind === 'tree') return null;
  const r = item.rot * Math.PI / 180, reach = itemFootprint(item).d / 2 + 18 / ed.view.zoom;
  return { x: item.x + Math.cos(r) * reach, z: item.z + Math.sin(r) * reach };
}

/** The handles of the two speed-limit lines of the pit lane. */
function limitHandles(ed) {
  const app = ed.app, pit = app.D.pit;
  if (!pit || !app.project.pit.enabled || app.tool !== 'select') return [];
  return [['in', pit.limitIn], ['out', pit.limitOut]].map(([which, s]) => {
    const q = pathAt(pit.path, s), p = ed.toScreen(q.x, q.z);
    return { which, s, q, sx: p[0], sy: p[1] };
  });
}

const near = (ed, m, x, z, tol = HIT) => { const p = ed.toScreen(x, z); return Math.hypot(p[0] - m.sx, p[1] - m.sy) < tol; };

/** What of the hand-placed things is under the pointer (not counting painted ground, which is tried last). */
function hitObject(ed, m) {
  const p = ed.app.project, sel = ed.app.objSel, tol = HIT / ed.view.zoom;
  const obj = objectOf(p, sel);
  if (obj && obj.points) {
    let best = -1, bd = HIT;
    obj.points.forEach((q, i) => { const s = ed.toScreen(q.x, q.z), d = Math.hypot(s[0] - m.sx, s[1] - m.sy); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) return { type: sel.type, index: sel.index, node: best };
  }
  for (let i = p.items.length - 1; i >= 0; i--) if (hitItem(ed, p.items[i], m)) return { type: 'item', index: i, node: null };
  for (let i = p.barriers.length - 1; i >= 0; i--) {
    const b = p.barriers[i];
    if (lineDist(lineOf(b), m.x, m.z, b.closed && b.points.length >= 3) <= tol) return { type: 'barrier', index: i, node: null };
  }
  for (let i = p.roads.length - 1; i >= 0; i--) {
    const r = p.roads[i];
    if (lineDist(lineOf(r), m.x, m.z, false) <= Math.max(tol, r.width / 2)) return { type: 'road', index: i, node: null };
  }
  // an area of trees is picked up by its outline: woods are big, and the track and everything else lie inside them
  for (let i = p.areas.length - 1; i >= 0; i--) {
    const a = p.areas[i];
    if (a.kind === 'trees' && lineDist(a.points, m.x, m.z, true) <= tol) return { type: 'area', index: i, node: null };
  }
  return null;
}
function hitArea(ed, m) {
  const areas = ed.app.project.areas;
  for (let i = areas.length - 1; i >= 0; i--) if (areas[i].kind !== 'trees' && pointInPoly(areas[i].points, m.x, m.z)) return { type: 'area', index: i, node: null };
  return null;
}

// ---------------------------------------------------------------------------------------------- mouse: Select tool

/**
 * Pointer down with the Select tool, tried after the track's own nodes and handles. `last`: only painted
 * ground is left to try. `add`: Ctrl or Shift is held, which adds a scenery item to those selected, or takes it out.
 */
export function selectDown(ed, m, last, add = false) {
  const app = ed.app, project = app.project;
  if (!last) {
    for (const h of limitHandles(ed)) {
      if (Math.hypot(h.sx - m.sx, h.sy - m.sy) < HIT + 2) { ed.drag = { type: 'limit', which: h.which, moved: false }; return true; }
    }
    const cur = objectOf(project, app.objSel);
    if (cur && app.objSel.type === 'item') {
      const h = rotateHandle(ed, cur);
      if (h && near(ed, m, h.x, h.z)) { ed.drag = { type: 'rotate', item: cur, moved: false }; return true; }
    }
  }
  const hit = last ? hitArea(ed, m) : hitObject(ed, m);
  if (!hit) return false;
  if (hit.type === 'item') {
    const picked = app.pickedItems();
    if (add) { app.toggleItem(hit.index); return true; }
    if (picked.length > 1 && picked.includes(hit.index)) {
      // one of several: drag them all, or click to keep just this one
      ed.drag = { type: 'items', mx: m.x, mz: m.z, moved: false, alone: hit.index, list: picked.map(i => ({ item: project.items[i], x: project.items[i].x, z: project.items[i].z })) };
      return true;
    }
  }
  app.selectObject(hit);
  const obj = objectOf(project, hit);
  if (hit.node != null) ed.drag = { type: 'objnode', obj, node: hit.node, mx: m.x, mz: m.z, ox: obj.points[hit.node].x, oz: obj.points[hit.node].z, moved: false };
  else ed.drag = { type: 'obj', obj, mx: m.x, mz: m.z, moved: false, orig: obj.points ? obj.points.map(q => ({ x: q.x, z: q.z })) : { x: obj.x, z: obj.z } };
  return true;
}

/** Pointer down with the Area, Barrier or Scenery tool. */
export function toolDown(ed, m) {
  const app = ed.app, project = app.project, tool = app.tool;
  if (tool === 'item') {
    // pressing on something already there picks it up instead of dropping another on top of it
    for (let i = project.items.length - 1; i >= 0; i--) {
      if (!hitItem(ed, project.items[i], m)) continue;
      const it = project.items[i];
      app.selectObject({ type: 'item', index: i, node: null });
      ed.drag = { type: 'obj', obj: it, mx: m.x, mz: m.z, moved: false, orig: { x: it.x, z: it.z } };
      return;
    }
    const kind = app.kinds.item, item = makeItem(kind, m.x, m.z, 0);
    settle(ed, item);
    app.edit(() => { project.items.push(item); }, { light: true });
    app.selectObject({ type: 'item', index: project.items.length - 1, node: null });
    // it follows the pointer until let go
    ed.drag = { type: 'obj', obj: item, mx: m.x, mz: m.z, moved: true, orig: { x: item.x, z: item.z }, reface: true };
    return;
  }
  if (!ed.draft || ed.draft.type !== tool) ed.draft = { type: tool, points: [] };
  const pts = ed.draft.points, n = pts.length;
  if (n >= 3 && near(ed, m, pts[0].x, pts[0].z)) { finishDraft(ed, true); return; }
  if (n >= 2 && LINES.has(tool) && near(ed, m, pts[n - 1].x, pts[n - 1].z)) { finishDraft(ed, false); return; }
  if (n && near(ed, m, pts[n - 1].x, pts[n - 1].z, 4)) return;            // the second click of a double-click
  pts.push({ x: m.x, z: m.z });
  ed.requestDraw(); app.requestUi();
}

/** Turn the outline being drawn into an area, a barrier or a service road. `closed`: joined back to its start. */
export function finishDraft(ed, closed = false) {
  const app = ed.app, project = app.project, d = ed.draft;
  if (!d) return false;
  const least = d.type === 'area' ? 3 : 2;
  if (d.points.length < least) {
    app.toast(d.type === 'area' ? 'An area needs at least three points.' : d.type === 'road' ? 'A road needs at least two points.' : 'A barrier needs at least two points.');
    return false;
  }
  ed.draft = null;
  if (d.type === 'area') {
    const kind = app.kinds.area;
    app.edit(() => { project.areas.push(kind === 'trees' ? { kind, points: d.points, ...app.treeNext } : { kind, points: d.points }); });
    app.selectObject({ type: 'area', index: project.areas.length - 1, node: null });
  } else if (d.type === 'road') {
    if (closed && d.points.length >= 3) d.points.push({ x: d.points[0].x, z: d.points[0].z });       // a loop ends where it began
    app.edit(() => { project.roads.push({ surface: app.kinds.road, width: app.roadNext.width, smooth: true, points: d.points }); });
    app.selectObject({ type: 'road', index: project.roads.length - 1, node: null });
  } else {
    app.edit(() => { project.barriers.push({ type: app.kinds.barrier, closed: closed && d.points.length >= 3, smooth: true, points: d.points }); });
    app.selectObject({ type: 'barrier', index: project.barriers.length - 1, node: null });
  }
  app.commit();
  // what was just drawn is selected, with its points showing, ready to be adjusted
  app.setTool('select');
  ed.finishedAt = performance.now();        // the double-click that ended it is not also a double-click on the new shape
  return true;
}

/** A plain click with the Select tool that hit nothing else: inside an area of trees, it picks that up. */
export function clickInside(ed, x, z) {
  const areas = ed.app.project.areas;
  for (let i = areas.length - 1; i >= 0; i--) {
    if (areas[i].kind === 'trees' && pointInPoly(areas[i].points, x, z)) { ed.app.selectObject({ type: 'area', index: i, node: null }); return true; }
  }
  return false;
}

/** Drags that belong to this file. Returns false for any other kind of drag. */
export function objectMove(ed, m, d) {
  const app = ed.app, project = app.project, zoom = ed.view.zoom;
  const dx = m.x - (d.mx || 0), dz = m.z - (d.mz || 0);
  const started = () => { if (!d.moved && Math.hypot(dx, dz) * zoom < 3) return false; d.moved = true; return true; };
  if (d.type === 'objnode') {
    if (!started()) return true;
    app.edit(() => { const q = d.obj.points[d.node]; q.x = d.ox + dx; q.z = d.oz + dz; }, { light: true });
  } else if (d.type === 'obj') {
    if (!started()) return true;
    app.edit(() => {
      if (d.obj.points) d.obj.points.forEach((q, k) => { q.x = d.orig[k].x + dx; q.z = d.orig[k].z + dz; });
      else { d.obj.x = d.orig.x + dx; d.obj.z = d.orig.z + dz; if (d.reface) settle(ed, d.obj); else if (d.obj.kind === 'gantry') settle(ed, d.obj, true); }
    }, { light: true });
  } else if (d.type === 'items') {
    if (!started()) return true;
    app.edit(() => { for (const q of d.list) { q.item.x = q.x + dx; q.item.z = q.z + dz; } }, { light: true });
  } else if (d.type === 'rotate') {
    if (Math.hypot(m.x - d.item.x, m.z - d.item.z) * zoom < 6) return true;
    d.moved = true;
    app.edit(() => { d.item.rot = Math.round(((Math.atan2(m.z - d.item.z, m.x - d.item.x) * 180 / Math.PI) % 360 + 360) % 360); }, { light: true });
  } else if (d.type === 'limit') {
    const pit = app.D.pit;
    if (!pit) return true;
    const L = pit.path.length, s = projectToPath(pit.path, m.x, m.z).s;
    d.moved = true;
    app.edit(() => {
      if (d.which === 'in') project.pit.limitIn = Math.round(Math.max(0, Math.min(pit.limitOut - 6, s)) * 10) / 10;
      else project.pit.limitOut = Math.round(Math.max(0, Math.min(L - pit.limitIn - 6, L - s)) * 10) / 10;
    }, { light: true });
  } else return false;
  return true;
}

/** Double-click with the Select tool on the selected area or barrier: add a point there. */
export function objectDbl(ed, m) {
  const app = ed.app, sel = app.objSel, obj = objectOf(app.project, sel);
  if (!obj || !obj.points) return false;
  const pts = obj.points, n = pts.length, closed = sel.type === 'area' || (obj.closed && n >= 3);
  let best = -1, bd = (HIT + 3) / ed.view.zoom;
  for (let k = 0; k < (closed ? n : n - 1); k++) { const d = segDist(m.x, m.z, pts[k], pts[(k + 1) % n]); if (d < bd) { bd = d; best = k; } }
  if (best < 0 && LINES.has(sel.type)) {
    // a smooth barrier runs beside the straight lines between its points: use the stretch of curve that was clicked
    const line = lineOf(obj);
    if (lineDist(line, m.x, m.z, closed) > HIT / ed.view.zoom) return false;
    let nd = Infinity;
    for (let k = 0; k < (closed ? n : n - 1); k++) { const d = segDist(m.x, m.z, pts[k], pts[(k + 1) % n]); if (d < nd) { nd = d; best = k; } }
  }
  if (best < 0) return false;
  app.edit(() => { pts.splice(best + 1, 0, { x: m.x, z: m.z }); });
  app.selectObject({ type: sel.type, index: sel.index, node: best + 1 });
  app.commit();
  return true;
}

/** The cursor over a hand-placed thing with the Select tool, or null. */
export function objectCursor(ed, m) {
  for (const h of limitHandles(ed)) if (Math.hypot(h.sx - m.sx, h.sy - m.sy) < HIT + 2) return 'pointer';
  const cur = objectOf(ed.app.project, ed.app.objSel);
  if (cur && ed.app.objSel.type === 'item') { const h = rotateHandle(ed, cur); if (h && near(ed, m, h.x, h.z)) return 'crosshair'; }
  const hit = hitObject(ed, m);
  return hit ? (hit.node != null ? 'pointer' : 'move') : null;
}

// ---------------------------------------------------------------------------------------------- drawing

function trace(ctx, ed, pts, closed) {
  ctx.beginPath();
  pts.forEach((q, k) => { const p = ed.toScreen(q.x, q.z); if (k === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
  if (closed) ctx.closePath();
}
function styled(ctx, type, extra = 0) {
  const st = BARRIER_STYLE[type] || BARRIER_STYLE.armco;
  ctx.strokeStyle = st.color; ctx.lineWidth = st.width + extra; ctx.setLineDash(st.dash); ctx.lineCap = st.cap || 'butt';
}
function dots(ctx, ed, pts, node) {
  pts.forEach((q, k) => {
    const p = ed.toScreen(q.x, q.z);
    ctx.beginPath(); ctx.rect(p[0] - 4, p[1] - 4, 8, 8);
    ctx.fillStyle = k === node ? ACCENT : '#ffffff'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#1a1d22'; ctx.stroke();
  });
}

/** Painted ground and trees, under the road. */
export function drawAreas(ed, alpha) {
  const ctx = ed.ctx, app = ed.app, sel = app.objSel, zoom = ed.view.zoom;
  app.project.areas.forEach((a, i) => {
    const wood = a.kind === 'trees';
    trace(ctx, ed, a.points, true);
    ctx.globalAlpha = wood ? 1 : alpha; ctx.fillStyle = AREA_FILL[a.kind] || AREA_FILL.tarmac; ctx.fill(); ctx.globalAlpha = 1;
    const on = sel && sel.type === 'area' && sel.index === i;
    if (wood && !on) ctx.setLineDash([6, 4]);
    ctx.strokeStyle = on ? ACCENT : wood ? 'rgba(140,210,140,0.6)' : 'rgba(255,255,255,0.3)'; ctx.lineWidth = on ? 2 : 1; ctx.stroke();
    ctx.setLineDash([]);
  });
  // service roads, at their true width
  ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  app.project.roads.forEach((r, i) => {
    const on = sel && sel.type === 'road' && sel.index === i, wide = Math.max(2, r.width * zoom);
    trace(ctx, ed, lineOf(r), false);
    if (on) { ctx.strokeStyle = ACCENT; ctx.lineWidth = wide + 4; ctx.stroke(); }
    ctx.globalAlpha = Math.max(alpha, 0.75); ctx.strokeStyle = ROAD_FILL[r.surface] || ROAD_FILL.tarmac; ctx.lineWidth = wide; ctx.stroke(); ctx.globalAlpha = 1;
  });
  ctx.lineJoin = 'miter';
  // the trees themselves, as the last build planted them: [x, z, crown radius] per kind
  const trees = app.scene && app.scene.overlay.trees;
  if (!trees) return;
  const w = ed.canvas.clientWidth, h = ed.canvas.clientHeight;
  for (const kind of Object.keys(trees)) {
    const list = trees[kind];
    ctx.fillStyle = TREE_DOT[kind] || TREE_DOT.broadleaf;
    ctx.beginPath();
    for (let k = 0; k < list.length; k += 3) {
      const p = ed.toScreen(list[k], list[k + 1]), r = Math.max(1.2, list[k + 2] * zoom);
      if (p[0] < -r || p[1] < -r || p[0] > w + r || p[1] > h + r) continue;
      if (r < 2) ctx.rect(p[0] - r, p[1] - r, r * 2, r * 2); else { ctx.moveTo(p[0] + r, p[1]); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); }
    }
    ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1;
  }
}

/** Everything else, over the road: garages, barriers, scenery, the pit speed-limit lines, and what is being drawn. */
export function drawObjects(ed) {
  const ctx = ed.ctx, app = ed.app, { project, D, scene } = app, sel = app.objSel, zoom = ed.view.zoom;

  if (scene && scene.overlay.garage && D.pit) {
    const g = scene.overlay.garage, pts = [];
    for (let k = 0; k < g.length; k += 2) pts.push({ x: g[k], z: g[k + 1] });
    trace(ctx, ed, pts, true);
    ctx.fillStyle = ITEM_FILL.garage; ctx.fill(); ctx.strokeStyle = '#1a1d22'; ctx.lineWidth = 1; ctx.stroke();
  }

  if (scene) {
    for (const b of scene.overlay.barriers) {
      styled(ctx, b.type);
      ctx.beginPath();
      for (let k = 0; k < b.line.length; k += 2) { const p = ed.toScreen(b.line[k], b.line[k + 1]); if (k === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
      if (b.loop) ctx.closePath();
      ctx.stroke();
    }
  }
  project.barriers.forEach((b, i) => {
    const on = sel && sel.type === 'barrier' && sel.index === i, closed = b.closed && b.points.length >= 3;
    if (on) { ctx.setLineDash([]); ctx.lineCap = 'butt'; trace(ctx, ed, lineOf(b), closed); ctx.strokeStyle = 'rgba(255,179,0,0.5)'; ctx.lineWidth = 8; ctx.stroke(); }
    styled(ctx, b.type, 0.5);
    trace(ctx, ed, lineOf(b), closed); ctx.stroke();
  });
  ctx.setLineDash([]); ctx.lineCap = 'butt';

  const many = app.multi;
  project.items.forEach((item, i) => {
    const one = sel && sel.type === 'item' && sel.index === i, on = one || many.includes(i), p = ed.toScreen(item.x, item.z), { w, d } = itemFootprint(item);
    ctx.fillStyle = (item.kind === 'building' && BUILDING_FILL[item.style]) || ITEM_FILL[item.kind] || ITEM_FILL.tree;
    ctx.strokeStyle = on ? ACCENT : '#1a1d22'; ctx.lineWidth = on ? 2 : 1;
    if (item.kind === 'tree') {
      ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(3, w / 2 * zoom), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      return;
    }
    const hw = Math.max(3, w / 2 * zoom), hd = Math.max(2.5, d / 2 * zoom);
    ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(item.rot * Math.PI / 180);
    if (item.kind === 'crane') {                                                                 // its jib, overhead
      const tower = item.style === 'tower', back = tower ? -Math.max(4, item.size * 0.3) * zoom : 0;
      ctx.beginPath(); ctx.moveTo(back, 0); ctx.lineTo(item.size * zoom, 0);
      ctx.strokeStyle = '#1a1d22'; ctx.lineWidth = Math.max(3, 1.4 * zoom) + 2; ctx.stroke();
      ctx.strokeStyle = on ? ACCENT : ITEM_FILL.crane; ctx.lineWidth = Math.max(3, 1.4 * zoom); ctx.stroke();
      ctx.strokeStyle = on ? ACCENT : '#1a1d22'; ctx.lineWidth = on ? 2 : 1;
    }
    ctx.beginPath(); ctx.rect(-hd, -hw, hd * 2, hw * 2); ctx.fill(); ctx.stroke();
    if (FRONTED.has(item.kind)) {                                                                // which side is the front
      ctx.beginPath(); ctx.moveTo(hd, -hw); ctx.lineTo(hd, hw); ctx.strokeStyle = on ? ACCENT : '#ffffff'; ctx.lineWidth = 2.5; ctx.stroke();
    }
    ctx.restore();
    if (one) {
      const h = rotateHandle(ed, item), q = ed.toScreen(h.x, h.z);
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
      ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, Math.PI * 2); ctx.fillStyle = ACCENT; ctx.fill(); ctx.strokeStyle = '#1a1d22'; ctx.stroke();
    }
  });

  // the pit lane's speed limit: where it starts and where it ends
  if (D.pit && project.pit.enabled) {
    const pit = D.pit, half = pit.width / 2;
    for (const [which, s] of [['in', pit.limitIn], ['out', pit.limitOut]]) {
      const q = pathAt(pit.path, s), a = ed.toScreen(q.x + q.nx * half, q.z + q.nz * half), b = ed.toScreen(q.x - q.nx * half, q.z - q.nz * half);
      ctx.strokeStyle = '#ff5fa2'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      if (app.tool !== 'select') continue;
      const c = ed.toScreen(q.x, q.z), hot = ed.drag && ed.drag.type === 'limit' && ed.drag.which === which;
      ctx.beginPath(); ctx.arc(c[0], c[1], hot ? 6.5 : 5, 0, Math.PI * 2); ctx.fillStyle = '#ff5fa2'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#1a1d22'; ctx.stroke();
      if (hot) ed.label(which === 'in' ? `limit starts ${Math.round(s)} m in` : `limit ends ${Math.round(pit.path.length - s)} m before the exit`, c[0], c[1] - 20);
    }
  }

  // the points of the selected area or barrier
  const obj = objectOf(project, sel);
  if (obj && obj.points && app.tool === 'select') dots(ctx, ed, obj.points, sel.node);

  // what is being drawn
  const d = ed.draft;
  if (d && d.points.length) {
    const pts = d.points.slice();
    if (ed.mouse.inside && !ed.drag) pts.push({ x: ed.mouse.x, z: ed.mouse.z });
    trace(ctx, ed, pts, d.type === 'area' && pts.length > 2);
    if (d.type === 'area' && pts.length > 2) { ctx.fillStyle = 'rgba(78,161,255,0.16)'; ctx.fill(); }
    if (d.type === 'road' && pts.length > 1) {            // how wide it will be
      ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(78,161,255,0.22)'; ctx.lineWidth = Math.max(2, app.roadNext.width * zoom); ctx.stroke(); ctx.lineJoin = 'miter';
    }
    ctx.setLineDash([5, 4]); ctx.strokeStyle = DRAFT; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    dots(ctx, ed, d.points, -1);
    if (d.points.length >= 3) {       // the first point closes the shape
      const p = ed.toScreen(d.points[0].x, d.points[0].z);
      ctx.beginPath(); ctx.arc(p[0], p[1], 10, 0, Math.PI * 2); ctx.strokeStyle = DRAFT; ctx.lineWidth = 2; ctx.stroke();
    }
  }
}
