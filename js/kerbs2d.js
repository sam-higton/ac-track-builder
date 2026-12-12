// Kerbs in the 2D editor: drawn in the colour of their kind, picked up with a click, slid along the
// track, lengthened or shortened by their two end handles, and added with the Kerb tool (press on
// an edge of the track and drag along it). editor2d.js owns the canvas and the mouse.
//
// Kerbs that are still automatic can be picked up just the same; the first change to one turns all
// of this layout's kerbs into kerbs kept by hand (app.ownKerbs), after which the list in the layout
// is what there is.

import { projectToPath, pathAt, sampleAt } from './spline.js';
import { kerbRange, kerbFromRange, alongLap, KERB_MIN_LENGTH, MAX_KERBS } from './kerbs.js';

const HIT = 6, HANDLE = 9;                  // pixels
const ACCENT = '#ffb300';
const FILL = { painted: '#eda497', normal: '#d0463a', raised: '#98211b', sausage: '#d0463a' };
const HUMP = '#f4c62c';
const CLICK_LENGTH = 24;                    // a click with the Kerb tool makes a kerb this long (m)

const built = ed => (ed.app.scene ? ed.app.scene.overlay.kerbs : []);
const wrap = (s, L) => ((s % L) + L) % L;

/** Kerb i as it is right now: { side (1 | -1), type, width, from, len }, or null. Kerbs kept by hand are read from the project, so a drag shows at once. */
export function kerbNow(app, i) {
  if (i == null || !app.D.ok) return null;
  const hand = app.project.kerbs;
  if (hand) {
    const k = hand[i];
    if (!k) return null;
    const r = kerbRange(app.D, k);
    return { side: k.side === 'left' ? 1 : -1, type: k.type, width: k.width, from: r.from, len: r.len, auto: false };
  }
  return (app.scene && app.scene.overlay.kerbs[i]) || null;
}
/** How many kerbs the layout being worked on has. */
export const kerbCount = app => (app.project.kerbs ? app.project.kerbs.length : app.scene ? app.scene.overlay.kerbs.length : 0);

/** A point of the kerb's band: at arc length s, `across` metres out from the edge of the road. */
function bandPoint(D, s, side, across) {
  const P = D.path, q = pathAt(P, s), d = sampleAt(P, D.half, s) + across * sampleAt(P, D.cosB, s);
  return [q.x + side * q.nx * d, q.z + side * q.nz * d];
}

/** Where the two end handles of a kerb are on screen: [{ end: 0 | 1, sx, sy }]. */
function handles(ed, k) {
  return [0, 1].map(end => {
    const w = bandPoint(ed.app.D, k.from + end * k.len, k.side, k.width / 2), p = ed.toScreen(w[0], w[1]);
    return { end, sx: p[0], sy: p[1] };
  });
}

/** The pointer's place beside the track: { s, side, off (m beyond the edge of the road, negative on it) }. */
function beside(ed, m) {
  const D = ed.app.D, pr = projectToPath(D.path, m.x, m.z);
  return { s: pr.s, side: pr.d >= 0 ? 1 : -1, off: Math.abs(pr.d) - sampleAt(D.path, D.half, pr.s), half: sampleAt(D.path, D.half, pr.s) };
}

/** The kerb under the pointer (its index), or -1. */
export function kerbAt(ed, m) {
  const app = ed.app, D = app.D;
  if (!D.ok) return -1;
  const b = beside(ed, m), tol = HIT / ed.view.zoom, inTol = Math.min(tol, b.half * 0.25);
  for (let i = kerbCount(app) - 1; i >= 0; i--) {
    const k = kerbNow(app, i);
    if (!k || k.side !== b.side || b.off < -inTol || b.off > k.width + tol) continue;
    const along = D.closed ? wrap(b.s - k.from, D.length) : b.s - k.from;
    if (along >= 0 && along <= k.len) return i;
  }
  return -1;
}

function handleAt(ed, m) {
  const app = ed.app, k = kerbNow(app, app.kerbSel);
  if (!k) return null;
  return handles(ed, k).find(h => Math.hypot(h.sx - m.sx, h.sy - m.sy) < HANDLE) || null;
}

/** Pointer down on an end handle of the selected kerb: start dragging that end. */
export function kerbHandleDown(ed, m) {
  const app = ed.app, h = handleAt(ed, m);
  if (!h) return false;
  const k = kerbNow(app, app.kerbSel);
  ed.drag = { type: 'kerbEnd', index: app.kerbSel, end: h.end, from: k.from, len: k.len, sx: m.sx, sy: m.sy, moved: false };
  return true;
}

/** Pointer down on a kerb: select it, and slide it along the track if the pointer then moves. */
export function kerbBodyDown(ed, m) {
  const app = ed.app, i = kerbAt(ed, m);
  if (i < 0) return false;
  app.selectKerb(i);
  const k = kerbNow(app, i);
  ed.drag = { type: 'kerbSlide', index: i, from: k.from, len: k.len, s0: beside(ed, m).s, sx: m.sx, sy: m.sy, moved: false };
  return true;
}

/** Pointer down with the Kerb tool: a handle or a kerb already there is picked up; anywhere else beside the track starts a new one. */
export function kerbToolDown(ed, m) {
  const app = ed.app, D = app.D;
  if (!D.ok) { app.toast('Draw a track first.'); return; }
  if (kerbHandleDown(ed, m) || kerbBodyDown(ed, m)) return;
  const b = beside(ed, m);
  if (b.off > 6 + HIT / ed.view.zoom) { app.selectKerb(null); app.toast('Press on the edge of the track where the kerb should start.'); return; }
  ed.drag = { type: 'kerbNew', side: b.side, s0: b.s, index: null, sx: m.sx, sy: m.sy, moved: false };
}

function place(app, index, from, len) {
  const D = app.D, k = app.project.kerbs[index];
  if (!k) return;
  const nk = kerbFromRange(D, k.side, k.type, k.width, from, len);
  k.a = nk.a; k.b = nk.b;
}

function addKerb(app, side, from, len) {
  const p = app.project;
  app.ownKerbs();
  if (p.kerbs.length >= MAX_KERBS) { app.toast(`A layout holds up to ${MAX_KERBS} kerbs.`); return null; }
  p.extras.kerbs = true;
  p.kerbs.push(kerbFromRange(app.D, side, app.kinds.kerb, p.extras.kerbWidth, from, len));
  return p.kerbs.length - 1;
}

/** Dragging a kerb, one of its ends, or a new one out. Returns true when the drag was one of ours. */
export function kerbMove(ed, m, d) {
  if (d.type !== 'kerbEnd' && d.type !== 'kerbSlide' && d.type !== 'kerbNew') return false;
  if (!d.moved && Math.hypot(m.sx - d.sx, m.sy - d.sy) < 3) return true;
  const app = ed.app, D = app.D, L = D.length, s = beside(ed, m).s;
  const most = D.closed ? L - D.path.ds : L;
  if (d.type === 'kerbNew') {
    const delta = alongLap(D, d.s0, s), from = delta >= 0 ? d.s0 : d.s0 + delta, len = Math.abs(delta);
    if (d.index == null) {
      d.index = addKerb(app, d.side, from, len);
      if (d.index == null) { ed.drag = null; return true; }
      app.selectKerb(d.index);
    }
    d.moved = true;
    app.edit(() => place(app, d.index, from, len), { light: true });
    return true;
  }
  if (!d.moved) { app.ownKerbs(); d.moved = true; }
  if (d.type === 'kerbSlide') {
    let from = d.from + alongLap(D, d.s0, s);
    if (!D.closed) from = Math.max(0, Math.min(L - d.len, from));
    app.edit(() => place(app, d.index, from, d.len), { light: true });
    return true;
  }
  // an end: the other end stays where it is
  const grabbed = d.end === 0 ? d.from : d.from + d.len, delta = alongLap(D, D.closed ? wrap(grabbed, L) : grabbed, s);
  let len = d.end === 0 ? d.len - delta : d.len + delta;
  const room = D.closed ? most : d.end === 0 ? d.from + d.len : L - d.from;
  len = Math.max(Math.min(KERB_MIN_LENGTH, room), Math.min(room, len));
  const from = d.end === 0 ? d.from + d.len - len : d.from;
  app.edit(() => place(app, d.index, from, len), { light: true });
  return true;
}

/** Pointer up. A click with the Kerb tool that was not a drag makes a short kerb there. Returns true when it did. */
export function kerbUp(ed, d) {
  if (d.type !== 'kerbNew' || d.index != null) return false;
  const app = ed.app, D = app.D, len = Math.min(CLICK_LENGTH, D.length / 3);
  let made = null;
  app.edit(() => { made = addKerb(app, d.side, d.s0 - len / 2, len); });
  if (made != null) { app.selectKerb(made); app.commit(); }
  return true;
}

export function kerbCursor(ed, m) {
  if (handleAt(ed, m)) return 'pointer';
  return kerbAt(ed, m) >= 0 ? 'pointer' : null;
}

/** Every kerb, filled in the colour of its kind (as last built: `map` is the editor's world-to-screen). */
export function drawKerbs(ed, map) {
  const ctx = ed.ctx;
  for (const k of built(ed)) {
    if (k.inner.length < 4) continue;
    ctx.fillStyle = FILL[k.type] || FILL.normal;
    ctx.beginPath();
    for (let i = 0; i < k.inner.length; i += 2) { const p = map(k.inner[i], k.inner[i + 1]); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
    for (let i = k.outer.length - 2; i >= 0; i -= 2) { const p = map(k.outer[i], k.outer[i + 1]); ctx.lineTo(p[0], p[1]); }
    ctx.closePath(); ctx.fill();
    if (k.type !== 'sausage' && k.type !== 'raised') continue;
    // a sausage kerb shows its yellow hump along the back; a raised one a dark back edge
    ctx.strokeStyle = k.type === 'sausage' ? HUMP : '#5e120e'; ctx.lineWidth = Math.max(1.5, Math.min(4, 0.4 * ed.view.zoom)); ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < k.outer.length; i += 2) { const p = map(k.outer[i], k.outer[i + 1]); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
    ctx.stroke();
  }
}

/** The selected kerb: its outline and its two end handles, from where it is right now. */
export function drawKerbSelection(ed) {
  const app = ed.app, k = kerbNow(app, app.kerbSel);
  if (!k || !(k.len > 0)) return;
  const ctx = ed.ctx, D = app.D, steps = Math.max(2, Math.ceil(k.len / 2));
  const edge = across => { const out = []; for (let j = 0; j <= steps; j++) { const w = bandPoint(D, k.from + k.len * j / steps, k.side, across); out.push(ed.toScreen(w[0], w[1])); } return out; };
  const inner = edge(0), outer = edge(k.width);
  ctx.save();
  ctx.strokeStyle = ACCENT; ctx.lineWidth = 2; ctx.lineJoin = 'round';
  ctx.beginPath();
  inner.forEach((p, j) => { if (j === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
  for (let j = outer.length - 1; j >= 0; j--) ctx.lineTo(outer[j][0], outer[j][1]);
  ctx.closePath(); ctx.stroke();
  for (const h of handles(ed, k)) {
    ctx.beginPath(); ctx.arc(h.sx, h.sy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = ACCENT; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.restore();
}
