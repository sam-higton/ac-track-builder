// The top-down editor: reference image underneath, track drawn on top.
// Screen axes match world axes (x right, z down); `zoom` is pixels per metre.

import { projectToPath, sampleAt, pathAt } from './spline.js';
import { traceRibbon, traceCentre, pavedBounds } from './draw2d.js';
import { pitExtents } from './road.js';
import { drawCar2D } from './car.js';
import { CAR_PRESETS, makeNode } from './model.js';
import { generatePitNodes } from './track.js';
import { IMAGERY } from './geo.js';
import { selectDown, toolDown, objectMove, objectDbl, objectCursor, finishDraft, clickInside, drawAreas, drawObjects } from './objects2d.js';
import { lineDown, lineMove, lineDbl, lineCursor, drawLine } from './line2d.js';
import { kerbHandleDown, kerbBodyDown, kerbToolDown, kerbMove, kerbUp, kerbCursor, drawKerbs, drawKerbSelection } from './kerbs2d.js';

const HIT = 9;                 // pixels
const C = {
  bg: '#1a1d22', gridMinor: 'rgba(255,255,255,0.045)', gridMajor: 'rgba(255,255,255,0.10)',
  road: '#50535b', pit: '#70737b', kerb: '#d0463a', centre: 'rgba(255,255,255,0.55)',
  node: '#ffffff', nodeSel: '#ffb300', accent: '#4ea1ff', pitNode: '#ffd54a', wall: 'rgba(225,225,225,0.8)',
  start: '#ffffff', slot: 'rgba(255,255,255,0.75)', box: 'rgba(255,190,70,0.9)', text: '#d8dbe0'
};

export class Editor2D {
  constructor(canvas, app) {
    this.canvas = canvas; this.app = app;
    this.ctx = canvas.getContext('2d');
    this.view = { x: 0, z: 0, zoom: 1.2 };
    this.mouse = { x: 0, z: 0, sx: 0, sy: 0, inside: false };
    this.drag = null;
    this.measure = null;
    this.calib = null;            // null | { points: [] }
    this.pitFirst = null;         // arc length of the first click of the pit tool
    this.draft = null;            // the area or barrier being drawn: { type, points }
    this.space = false;
    this.pending = false;
    this.bind();
    new ResizeObserver(() => this.requestDraw()).observe(canvas);
  }

  // ------------------------------------------------------------------ coordinates
  toScreen(x, z) {
    const c = this.canvas;
    return [c.clientWidth / 2 + (x - this.view.x) * this.view.zoom, c.clientHeight / 2 + (z - this.view.z) * this.view.zoom];
  }
  toWorld(sx, sy) {
    const c = this.canvas;
    return [this.view.x + (sx - c.clientWidth / 2) / this.view.zoom, this.view.z + (sy - c.clientHeight / 2) / this.view.zoom];
  }
  fit() {
    const { D, project } = this.app, c = this.canvas;
    // Hidden (3D-only view): there is nothing to fit into yet, so do it when the editor is next shown.
    if (!c.clientWidth || !c.clientHeight) { this.fitLater = true; return; }
    this.fitLater = false;
    let b = null;
    if (D.ok) b = pavedBounds(D);
    else if (project.track.nodes.length) {
      b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (const n of project.track.nodes) { b.minX = Math.min(b.minX, n.x); b.maxX = Math.max(b.maxX, n.x); b.minZ = Math.min(b.minZ, n.z); b.maxZ = Math.max(b.maxZ, n.z); }
    }
    const ref = project.reference;
    if (!b && ref && ref.width) {
      const r = Math.hypot(ref.width, ref.height) * ref.mpp / 2;
      b = { minX: ref.x - r, maxX: ref.x + r, minZ: ref.z - r, maxZ: ref.z + r };
    }
    if (!b) { this.view = { x: 0, z: 0, zoom: 1.2 }; this.requestDraw(); this.app.updateStatus(); return; }
    const w = Math.max(20, b.maxX - b.minX), h = Math.max(20, b.maxZ - b.minZ);
    this.view.x = (b.minX + b.maxX) / 2; this.view.z = (b.minZ + b.maxZ) / 2;
    this.view.zoom = Math.max(0.01, Math.min(60, Math.min((c.clientWidth - 120) / w, (c.clientHeight - 120) / h)));
    this.requestDraw(); this.app.updateStatus();
  }

  // ------------------------------------------------------------------ hit testing
  hitNode(sx, sy) {
    const nodes = this.app.project.track.nodes;
    let best = -1, bd = HIT;
    nodes.forEach((n, i) => { const p = this.toScreen(n.x, n.z), d = Math.hypot(p[0] - sx, p[1] - sy); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  hitPitNode(sx, sy) {
    const pit = this.app.project.pit;
    if (!pit.enabled) return -1;
    let best = -1, bd = HIT;
    pit.nodes.forEach((n, i) => {
      let x = n.x, z = n.z;
      const pp = this.app.D.pit && this.app.D.pit.path;       // the ends are drawn where they are glued
      if (pp && i === 0) { x = pp.x[0]; z = pp.z[0]; }
      if (pp && i === pit.nodes.length - 1) { x = pp.x[pp.n - 1]; z = pp.z[pp.n - 1]; }
      const p = this.toScreen(x, z), d = Math.hypot(p[0] - sx, p[1] - sy);
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }
  /**
   * The two width handles of every node: where the road edges are, square to the track at the node.
   * Only while the Select tool is on and the road is wide enough on screen to tell a handle from its node.
   */
  widthHandles() {
    const app = this.app, D = app.D, out = [];
    if (!D.ok || app.tool !== 'select') return out;
    const P = D.path, nodes = app.project.track.nodes;
    for (let j = 0; j < P.nodeCount && j < nodes.length; j++) {
      const s = P.nodeS[j], q = pathAt(P, s), half = sampleAt(P, D.half, s);
      if (half * this.view.zoom < (app.selection.has(j) ? 10 : 13)) continue;      // closer than this the handle would sit on its node
      for (const side of [1, -1]) {
        const p = this.toScreen(q.x + q.nx * half * side, q.z + q.nz * half * side);
        out.push({ node: j, side, sx: p[0], sy: p[1], qx: q.x, qz: q.z, nx: q.nx, nz: q.nz });
      }
    }
    return out;
  }
  hitWidth(sx, sy) {
    let best = null, bd = HIT;
    for (const h of this.widthHandles()) { const d = Math.hypot(h.sx - sx, h.sy - sy); if (d < bd) { bd = d; best = h; } }
    return best;
  }
  hitCar(x, z) {
    const car = this.app.project.car;
    if (!car.visible) return false;
    const c = CAR_PRESETS[car.preset], dx = x - car.x, dz = z - car.z;
    const f = dx * Math.cos(car.heading) + dz * Math.sin(car.heading), l = -dx * Math.sin(car.heading) + dz * Math.cos(car.heading);
    const pad = 4 / this.view.zoom;
    return Math.abs(f) <= c.length / 2 + pad && Math.abs(l) <= c.width / 2 + pad;
  }
  /** Projection onto the track if (x,z) is on or near the road, else null. */
  onTrack(x, z, slack = 0) {
    const D = this.app.D;
    if (!D.ok) return null;
    const pr = projectToPath(D.path, x, z);
    return Math.abs(pr.d) <= sampleAt(D.path, D.half, pr.s) + slack + HIT / this.view.zoom ? pr : null;
  }
  hitStart(sx, sy) {
    const D = this.app.D;
    if (!D.ok || !D.closed) return false;
    const q = pathAt(D.path, D.startS), p = this.toScreen(q.x, q.z);
    return Math.hypot(p[0] - sx, p[1] - sy) < HIT + 3;
  }

  // ------------------------------------------------------------------ input
  bind() {
    const c = this.canvas, app = this.app;
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => this.down(e));
    c.addEventListener('pointermove', e => this.move(e));
    c.addEventListener('pointerup', e => this.up(e));
    c.addEventListener('pointercancel', e => this.up(e));
    c.addEventListener('pointerleave', () => { this.mouse.inside = false; this.requestDraw(); });
    c.addEventListener('dblclick', e => this.dbl(e));
    c.addEventListener('wheel', e => {
      e.preventDefault();
      const r = c.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      const before = this.toWorld(sx, sy);
      this.view.zoom = Math.max(0.01, Math.min(80, this.view.zoom * Math.exp(-e.deltaY * 0.0015)));
      const after = this.toWorld(sx, sy);
      this.view.x += before[0] - after[0]; this.view.z += before[1] - after[1];
      this.requestDraw(); app.updateStatus();
    }, { passive: false });
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const w = this.toWorld(sx, sy);
    this.mouse = { x: w[0], z: w[1], sx, sy, inside: true };
    return this.mouse;
  }

  down(e) {
    const app = this.app, m = this.pos(e), project = app.project;
    this.canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || this.space) { this.drag = { type: 'pan', sx: m.sx, sy: m.sy, vx: this.view.x, vz: this.view.z }; return; }
    if (e.button !== 0) return;
    const tool = app.tool;

    if (tool === 'measure') { this.measure = { ax: m.x, az: m.z, bx: m.x, bz: m.z }; this.drag = { type: 'measure' }; return; }

    if (tool === 'image') {
      if (this.calib) {
        this.calib.points.push({ x: m.x, z: m.z });
        if (this.calib.points.length === 2) app.finishCalibration(this.calib.points);
        this.requestDraw();
        return;
      }
      const ref = project.reference;
      if (ref && !ref.locked) this.drag = { type: 'image', mx: m.x, mz: m.z, ox: ref.x, oz: ref.z, moved: false };
      else if (ref) app.toast('The reference image is locked. Unlock it in the panel to move it.');
      return;
    }

    if (tool === 'car') { this.placeCar(m); this.drag = { type: 'car', moved: true }; return; }

    if (tool === 'area' || tool === 'barrier' || tool === 'item' || tool === 'road') { toolDown(this, m); return; }
    if (tool === 'line') { lineDown(this, m); return; }
    if (tool === 'kerb') { kerbToolDown(this, m); return; }

    if (tool === 'start') {
      const pr = this.onTrack(m.x, m.z, 30);
      if (pr) { app.edit(() => { project.start.x = pr.x; project.start.z = pr.z; }); app.commit(); }
      else app.toast('Click on the track to place the start/finish line.');
      return;
    }

    if (tool === 'pit') {
      if (!app.D.closed) { app.toast('Close the track into a loop before adding a pit lane.'); return; }
      const pr = this.onTrack(m.x, m.z, 40);
      if (!pr) { app.toast('Click on the track where the pit lane should leave it, then where it should rejoin.'); return; }
      if (this.pitFirst == null) { this.pitFirst = pr.s; app.setHint('Now click where the pit lane rejoins the track.'); }
      else {
        const sEntry = this.pitFirst; this.pitFirst = null;
        app.edit(() => { project.pit.nodes = generatePitNodes(project, app.D, sEntry, pr.s); project.pit.enabled = true; });
        app.commit(); app.setTool('select');
        app.toast('Pit lane added. Drag its nodes to reshape it; settings are in the Pit lane panel.');
      }
      this.requestDraw();
      return;
    }

    if (tool === 'draw') {
      const nodes = project.track.nodes;
      if (!project.track.closed) {
        if (nodes.length >= 3 && this.hitNode(m.sx, m.sy) === 0) { app.edit(() => { project.track.closed = true; }); app.commit(); app.setTool('select'); app.toast('Loop closed.'); return; }
        const hit = this.hitNode(m.sx, m.sy);
        if (hit >= 0) { app.selectNodes([hit]); this.startNodeDrag(m); return; }
        app.edit(() => { nodes.push(makeNode(project, m.x, m.z)); });
        app.selectNodes([nodes.length - 1]);
        app.commit();
        return;
      }
      const hit = this.hitNode(m.sx, m.sy);
      if (hit >= 0) { app.selectNodes([hit]); this.startNodeDrag(m); return; }
      const pr = this.onTrack(m.x, m.z);
      if (pr) this.insertNode(pr, m);
      return;
    }

    // select tool
    if (kerbHandleDown(this, m)) return;
    const hit = this.hitNode(m.sx, m.sy);
    if (hit >= 0) {
      const ctrl = e.ctrlKey || e.metaKey;
      let alone = null;
      if (e.shiftKey || ctrl) app.clickNode(hit, { shift: e.shiftKey, ctrl });
      else if (!app.selection.has(hit)) app.selectNodes([hit]);
      else { app.anchor = hit; if (app.selection.size > 1) alone = hit; }     // one of several: drag them all, or click to keep just this one
      if (app.selection.has(hit)) { this.startNodeDrag(m); this.drag.alone = alone; }
      return;
    }
    const wh = this.hitWidth(m.sx, m.sy);
    if (wh) {
      // a handle of a selected node widens the whole selection; any other handle picks its own node
      if (!app.selection.has(wh.node)) app.selectNodes([wh.node]);
      const nodes = project.track.nodes;
      this.drag = { type: 'width', ...wh, moved: false, cos: Math.cos(nodes[wh.node].camber * Math.PI / 180) || 1,
        start: nodes[wh.node].width, orig: [...app.selection].map(i => ({ i, w: nodes[i].width })) };
      return;
    }
    const ph = this.hitPitNode(m.sx, m.sy);
    if (ph >= 0) {
      app.selectPitNode(ph);
      const n = project.pit.nodes[ph];
      this.drag = { type: 'pit', index: ph, mx: m.x, mz: m.z, ox: n.x, oz: n.z, moved: false };
      return;
    }
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (selectDown(this, m, false, add)) return;
    if (!add && kerbBodyDown(this, m)) return;
    if (this.hitCar(m.x, m.z)) { this.drag = { type: 'car', moved: false, dx: project.car.x - m.x, dz: project.car.z - m.z }; return; }
    if (this.hitStart(m.sx, m.sy)) { this.drag = { type: 'start', moved: false }; return; }
    if (!this.onTrack(m.x, m.z, -1) && selectDown(this, m, true)) return;
    // a box picks up track nodes, or scenery when it holds no nodes (Alt: scenery only)
    this.drag = { type: 'box', sx: m.sx, sy: m.sy, ex: m.sx, ey: m.sy, add, scenery: e.altKey };
  }

  startNodeDrag(m) {
    const app = this.app, nodes = app.project.track.nodes;
    this.drag = { type: 'nodes', mx: m.x, mz: m.z, moved: false, orig: [...app.selection].map(i => ({ i, x: nodes[i].x, z: nodes[i].z })) };
  }

  insertNode(pr, m) {
    const app = this.app, project = app.project, D = app.D, P = D.path;
    let at = project.track.nodes.length;
    for (let j = 0; j < P.nodeCount; j++) if (P.nodeS[j] > pr.s) { at = j; break; }
    const nd = { x: pr.x, z: pr.z, width: +sampleAt(P, D.W, pr.s).toFixed(2), camber: +sampleAt(P, D.camber, pr.s).toFixed(2), elevation: +sampleAt(P, D.Y, pr.s).toFixed(2), kerb: 'auto' };
    app.edit(() => { project.track.nodes.splice(at, 0, nd); });
    app.selectNodes([at]);
    app.commit();
    if (m) this.startNodeDrag(m);
  }

  placeCar(m) {
    const app = this.app, car = app.project.car;
    app.edit(() => {
      car.x = m.x; car.z = m.z; car.visible = true;
      const pr = this.onTrack(m.x, m.z, 3);
      if (pr) car.heading = Math.atan2(pr.tz, pr.tx);
    }, { light: true });
  }

  move(e) {
    const app = this.app, m = this.pos(e), d = this.drag, project = app.project;
    app.updateStatus();
    if (!d) { this.updateCursor(m); this.requestDraw(); return; }
    if (d.type === 'pan') {
      this.view.x = d.vx - (m.sx - d.sx) / this.view.zoom; this.view.z = d.vz - (m.sy - d.sy) / this.view.zoom;
    } else if (d.type === 'nodes') {
      const dx = m.x - d.mx, dz = m.z - d.mz;
      if (!d.moved && Math.hypot(dx, dz) * this.view.zoom < 3) return;
      d.moved = true;
      app.edit(() => { for (const o of d.orig) { const n = project.track.nodes[o.i]; n.x = o.x + dx; n.z = o.z + dz; } }, { light: true });
    } else if (d.type === 'width') {
      // the grabbed edge follows the pointer; the other edge mirrors it, as width is shared by both sides
      const lat = Math.abs((m.x - d.qx) * d.nx + (m.z - d.qz) * d.nz);
      const target = Math.max(2, Math.min(60, Math.round(2 * lat / d.cos * 10) / 10));
      if (!d.moved && Math.abs(target - d.start) * this.view.zoom < 6) return;
      d.moved = true;
      const delta = target - d.start;
      app.edit(() => { for (const o of d.orig) project.track.nodes[o.i].width = Math.max(2, Math.min(60, Math.round((o.w + delta) * 10) / 10)); }, { light: true });
    } else if (d.type === 'pit') {
      const dx = m.x - d.mx, dz = m.z - d.mz;
      if (!d.moved && Math.hypot(dx, dz) * this.view.zoom < 3) return;
      d.moved = true;
      app.edit(() => { const n = project.pit.nodes[d.index]; n.x = d.ox + dx; n.z = d.oz + dz; }, { light: true });
    } else if (d.type === 'car') {
      d.moved = true;
      if (app.tool === 'car') this.placeCar(m); else this.placeCar({ x: m.x + d.dx, z: m.z + d.dz });
    } else if (d.type === 'start') {
      const pr = this.onTrack(m.x, m.z, 60);
      if (pr) { d.moved = true; app.edit(() => { project.start.x = pr.x; project.start.z = pr.z; }, { light: true }); }
    } else if (d.type === 'image') {
      d.moved = true;
      app.edit(() => { project.reference.x = d.ox + m.x - d.mx; project.reference.z = d.oz + m.z - d.mz; }, { light: true });
    } else if (d.type === 'measure') {
      this.measure.bx = m.x; this.measure.bz = m.z;
    } else if (d.type === 'box') {
      d.ex = m.sx; d.ey = m.sy;
    } else if (!lineMove(this, m, d) && !kerbMove(this, m, d)) objectMove(this, m, d);
    this.requestDraw();
  }

  up(e) {
    const app = this.app, d = this.drag;
    this.drag = null;
    if (!d) return;
    if (kerbUp(this, d)) { this.requestDraw(); return; }
    if (d.type === 'box') {
      const moved = Math.hypot(d.ex - d.sx, d.ey - d.sy) > 4;
      if (moved) {
        const x0 = Math.min(d.sx, d.ex), x1 = Math.max(d.sx, d.ex), y0 = Math.min(d.sy, d.ey), y1 = Math.max(d.sy, d.ey);
        const hits = [], items = [];
        const within = (x, z) => { const p = this.toScreen(x, z); return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1; };
        if (!d.scenery) app.project.track.nodes.forEach((n, i) => { if (within(n.x, n.z)) hits.push(i); });
        app.project.items.forEach((q, i) => { if (within(q.x, q.z)) items.push(i); });
        if (hits.length || !items.length) app.selectNodes(d.add ? [...new Set([...app.selection, ...hits])] : hits);
        else app.selectItems(d.add ? [...app.pickedItems(), ...items] : items);
      } else if (!d.add) {
        app.selectNodes([]);
        const w = this.toWorld(d.sx, d.sy);
        if (!clickInside(this, w[0], w[1])) app.selectObject(null);
      }
    } else if (d.type === 'nodes' && !d.moved && d.alone != null) {
      app.selectNodes([d.alone]);
    } else if (d.type === 'items' && !d.moved) {
      app.selectObject({ type: 'item', index: d.alone, node: null });
    } else if (d.moved && d.type !== 'pan' && d.type !== 'measure') {
      app.edit(() => {});          // full refresh after the light updates during the drag
      app.commit();
    }
    this.requestDraw();
  }

  dbl(e) {
    const app = this.app, m = this.pos(e), project = app.project;
    if (app.tool === 'area' || app.tool === 'barrier' || app.tool === 'road') { finishDraft(this, false); this.requestDraw(); return; }
    if (app.tool === 'line') { lineDbl(this, m); return; }
    if (app.tool !== 'select') return;
    if (this.finishedAt && performance.now() - this.finishedAt < 600) return;     // this double-click finished a drawing
    if (this.hitNode(m.sx, m.sy) >= 0) return;
    if (objectDbl(this, m)) return;
    const D = app.D;
    if (D.pit) {
      const pr = projectToPath(D.pit.path, m.x, m.z);
      if (pr.dist <= project.pit.width / 2 + HIT / this.view.zoom && !this.onTrack(m.x, m.z, -1)) {
        // insert a pit node after the last node that lies before this arc length
        let at = project.pit.nodes.length - 1;
        const pp = D.pit.path;
        for (let j = 1; j < pp.nodeCount; j++) if (pp.nodeS[j] > pr.s) { at = j; break; }
        app.edit(() => { project.pit.nodes.splice(at, 0, { x: pr.x, z: pr.z }); });
        app.selectPitNode(at); app.commit();
        return;
      }
    }
    const pr = this.onTrack(m.x, m.z);
    if (pr) this.insertNode(pr, null);
  }

  updateCursor(m) {
    const app = this.app;
    let cur = 'default';
    if (this.space) cur = 'grab';
    else if (app.tool === 'draw' || app.tool === 'start' || app.tool === 'pit' || app.tool === 'measure' || app.tool === 'area' || app.tool === 'barrier' || app.tool === 'road' || app.tool === 'item' || this.calib) cur = 'crosshair';
    else if (app.tool === 'image') cur = 'move';
    else if (app.tool === 'car') cur = 'crosshair';
    else if (app.tool === 'line') cur = lineCursor(this, m);
    else if (app.tool === 'kerb') cur = kerbCursor(this, m) || 'crosshair';

    else if (this.hitNode(m.sx, m.sy) >= 0) cur = 'pointer';
    else {
      const wh = this.hitWidth(m.sx, m.sy);
      this.hoverWidth = wh ? `${wh.node}:${wh.side}` : null;
      if (wh) cur = Math.abs(wh.nx) > Math.abs(wh.nz) ? 'ew-resize' : 'ns-resize';
      else if (this.hitPitNode(m.sx, m.sy) >= 0 || this.hitCar(m.x, m.z) || this.hitStart(m.sx, m.sy)) cur = 'pointer';
      else cur = objectCursor(this, m) || kerbCursor(this, m) || 'default';
    }
    if (cur !== 'ew-resize' && cur !== 'ns-resize') this.hoverWidth = null;
    this.canvas.style.cursor = cur;
  }

  /** Width handles: a short bar lying along each road edge at every node. */
  drawWidthHandles() {
    const ctx = this.ctx, app = this.app, d = this.drag && this.drag.type === 'width' ? this.drag : null;
    const list = this.widthHandles();
    if (!list.length) return;
    // a faint line across the road ties the two handles of a selected node together
    ctx.strokeStyle = 'rgba(255,179,0,0.55)'; ctx.lineWidth = 1;
    for (let k = 0; k < list.length; k += 2) {
      if (!app.selection.has(list[k].node)) continue;
      ctx.beginPath(); ctx.moveTo(list[k].sx, list[k].sy); ctx.lineTo(list[k + 1].sx, list[k + 1].sy); ctx.stroke();
    }
    for (const h of list) {
      const sel = app.selection.has(h.node), hot = (d && d.node === h.node) || this.hoverWidth === `${h.node}:${h.side}`;
      const len = hot ? 8 : sel ? 7 : 5.5, wid = hot ? 3 : 2.5;
      ctx.save();
      ctx.translate(h.sx, h.sy); ctx.rotate(Math.atan2(-h.nx, h.nz));        // along the edge: square to the normal
      ctx.beginPath(); ctx.rect(-len, -wid, len * 2, wid * 2);
      ctx.fillStyle = hot || sel ? C.nodeSel : C.accent; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#1a1d22'; ctx.stroke();
      ctx.restore();
    }
    if (d && d.moved) {
      const w = app.project.track.nodes[d.node].width, me = list.find(h => h.node === d.node && h.side === d.side);
      if (me) this.label(`${w.toFixed(1)} m wide`, me.sx + 46 * Math.sign(me.nx * d.side || 1), me.sy - 16);
    }
  }

  // ------------------------------------------------------------------ drawing
  requestDraw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  draw() {
    const c = this.canvas, ctx = this.ctx, app = this.app, { project, D, scene } = app;
    const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (this.fitLater && w && h) { this.fit(); }
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
    const zoom = this.view.zoom, map = (x, z) => this.toScreen(x, z);

    // reference image
    const ref = project.reference, img = app.refImage;
    if (ref && ref.visible && img && img.complete && img.naturalWidth) {
      const p = map(ref.x, ref.z);
      ctx.save();
      ctx.globalAlpha = ref.opacity;
      ctx.translate(p[0], p[1]); ctx.rotate(ref.rotation * Math.PI / 180); ctx.scale(ref.mpp * zoom, ref.mpp * zoom);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      ctx.restore();
    }
    this.drawGrid(w, h);

    const seeThrough = ref && ref.visible && img ? 0.62 : 0.95;
    if (scene && scene.overlay.terrain && D.ok) {
      const b = scene.overlay.terrain, a = map(b.minX, b.minZ), e = map(b.maxX, b.maxZ);
      ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(120,200,120,0.45)'; ctx.lineWidth = 1;
      ctx.strokeRect(a[0], a[1], e[0] - a[0], e[1] - a[1]); ctx.setLineDash([]);
    }
    drawAreas(this, seeThrough);
    // the other layouts, faintly: their road where it is not also this layout's shows as a ghost
    for (const g of app.ghosts) {
      const G = g.D;
      ctx.globalAlpha = 0.5 * seeThrough; ctx.fillStyle = C.road;
      ctx.beginPath(); traceRibbon(ctx, G.path, G.half, G.half, map); ctx.fill('evenodd');
      if (G.pit) { const ext = pitExtents(G.pit, false); ctx.beginPath(); traceRibbon(ctx, G.pit.path, ext.extL, ext.extR, map); ctx.fill('evenodd'); }
      ctx.globalAlpha = 1;
      ctx.setLineDash([3, 5]); ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1;
      ctx.beginPath(); traceCentre(ctx, G.path, map); ctx.stroke(); ctx.setLineDash([]);
    }
    if (D.ok) {
      const P = D.path;
      if (D.pit) {
        const ext = pitExtents(D.pit);
        ctx.globalAlpha = seeThrough; ctx.fillStyle = C.pit;
        ctx.beginPath(); traceRibbon(ctx, D.pit.path, ext.extL, ext.extR, map); ctx.fill('evenodd');
      }
      ctx.globalAlpha = seeThrough; ctx.fillStyle = C.road;
      ctx.beginPath(); traceRibbon(ctx, P, D.half, D.half, map); ctx.fill('evenodd');
      ctx.globalAlpha = 1;
      if (scene) {
        drawKerbs(this, map);
        this.drawSlots(scene.overlay.grid, C.slot, 4.6, 1.9);
        this.drawSlots(scene.overlay.boxes, C.box, 4.6, 2.0);
      }
      // road edges and centreline
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); traceRibbon(ctx, P, D.half, D.half, map); ctx.stroke();
      ctx.setLineDash([8, 7]); ctx.strokeStyle = C.centre; ctx.lineWidth = 1;
      ctx.beginPath(); traceCentre(ctx, P, map); ctx.stroke(); ctx.setLineDash([]);
      if (D.pit) { ctx.strokeStyle = 'rgba(255,213,74,0.6)'; ctx.beginPath(); traceCentre(ctx, D.pit.path, map); ctx.stroke(); }
      this.drawArrows(P);
      if (D.closed) this.drawStart();
    }
    drawObjects(this);
    drawKerbSelection(this);
    drawLine(this);

    // rubber band while drawing
    const nodes = project.track.nodes;
    if (app.tool === 'draw' && !project.track.closed && nodes.length && this.mouse.inside && !this.drag) {
      const a = map(nodes[nodes.length - 1].x, nodes[nodes.length - 1].z);
      ctx.setLineDash([4, 4]); ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(this.mouse.sx, this.mouse.sy); ctx.stroke(); ctx.setLineDash([]);
    }

    // pit nodes
    if (project.pit.enabled && D.pit) {
      const pp = D.pit.path, last = project.pit.nodes.length - 1;
      project.pit.nodes.forEach((n, i) => {
        const end = i === 0 || i === last;
        const p = end ? map(pp.x[i === 0 ? 0 : pp.n - 1], pp.z[i === 0 ? 0 : pp.n - 1]) : map(n.x, n.z);
        ctx.fillStyle = app.pitSel === i ? C.nodeSel : C.pitNode; ctx.strokeStyle = '#1a1d22'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (end) ctx.rect(p[0] - 4.5, p[1] - 4.5, 9, 9); else { ctx.moveTo(p[0], p[1] - 6); ctx.lineTo(p[0] + 6, p[1]); ctx.lineTo(p[0], p[1] + 6); ctx.lineTo(p[0] - 6, p[1]); ctx.closePath(); }
        ctx.fill(); ctx.stroke();
      });
    }
    this.drawWidthHandles();
    // track nodes
    nodes.forEach((n, i) => {
      const p = map(n.x, n.z), sel = app.selection.has(i);
      ctx.beginPath(); ctx.arc(p[0], p[1], sel ? 6.5 : 5, 0, Math.PI * 2);
      ctx.fillStyle = sel ? C.nodeSel : C.node; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#1a1d22'; ctx.stroke();
      if (i === 0 && !project.track.closed && nodes.length >= 3) {
        ctx.beginPath(); ctx.arc(p[0], p[1], 11, 0, Math.PI * 2); ctx.strokeStyle = C.accent; ctx.lineWidth = 2; ctx.stroke();
      }
    });

    // where the profile strip's cursor (or the drive camera) is on the lap
    if (app.hoverS != null && D.ok) {
      const q = pathAt(D.path, app.hoverS), p = map(q.x, q.z);
      ctx.strokeStyle = '#ff5fa2'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p[0], p[1], 8, 0, Math.PI * 2); ctx.stroke();
    }

    // reference car
    const car = project.car;
    if (car.visible) {
      const p = map(car.x, car.z);
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(car.heading); ctx.scale(zoom, zoom);
      drawCar2D(ctx, car.preset, 1);
      ctx.restore();
      if (zoom * CAR_PRESETS[car.preset].length < 14) {       // too small to see: mark where it is
        ctx.strokeStyle = '#ff7a59'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p[0], p[1], 9, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // measure, calibration, box select
    if (this.measure) {
      const a = map(this.measure.ax, this.measure.az), b = map(this.measure.bx, this.measure.bz);
      ctx.strokeStyle = C.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      const len = Math.hypot(this.measure.bx - this.measure.ax, this.measure.bz - this.measure.az);
      this.label(`${len.toFixed(len < 100 ? 2 : 1)} m`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 10);
    }
    if (this.calib) {
      ctx.fillStyle = '#ff5fa2'; ctx.strokeStyle = '#ff5fa2'; ctx.lineWidth = 2;
      const pts = this.calib.points.map(q => map(q.x, q.z));
      for (const p of pts) { ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, Math.PI * 2); ctx.fill(); }
      if (pts.length === 1 && this.mouse.inside) { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(this.mouse.sx, this.mouse.sy); ctx.stroke(); }
      if (pts.length === 2) { ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]); ctx.stroke(); }
    }
    if (this.drag && this.drag.type === 'box') {
      const d = this.drag;
      ctx.fillStyle = 'rgba(78,161,255,0.12)'; ctx.strokeStyle = C.accent; ctx.lineWidth = 1;
      ctx.fillRect(d.sx, d.sy, d.ex - d.sx, d.ey - d.sy); ctx.strokeRect(d.sx, d.sy, d.ex - d.sx, d.ey - d.sy);
    }
    if (this.pitFirst != null && D.ok) {
      const q = pathAt(D.path, this.pitFirst), p = map(q.x, q.z);
      ctx.fillStyle = C.pitNode; ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, Math.PI * 2); ctx.fill();
    }
    this.drawScaleBar(w, h);
    if (ref && ref.visible && ref.geo && img) {                // a satellite picture is shown with its credit
      ctx.font = '11px "Segoe UI", sans-serif'; ctx.textAlign = 'right';
      const tw = ctx.measureText(IMAGERY.credit).width + 12;
      ctx.fillStyle = 'rgba(20,22,26,0.7)'; ctx.fillRect(w - tw - 6, h - 24, tw, 18);
      ctx.fillStyle = C.text; ctx.fillText(IMAGERY.credit, w - 12, h - 11);
      ctx.textAlign = 'start';
    }
  }

  drawGrid(w, h) {
    const ctx = this.ctx, zoom = this.view.zoom;
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const g = steps.find(s => s * zoom >= 28) || 5000;
    const [x0, z0] = this.toWorld(0, 0), [x1, z1] = this.toWorld(w, h);
    for (const [step, style] of [[g, C.gridMinor], [g * 5, C.gridMajor]]) {
      ctx.strokeStyle = style; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { const p = this.toScreen(x, 0)[0]; ctx.moveTo(Math.round(p) + 0.5, 0); ctx.lineTo(Math.round(p) + 0.5, h); }
      for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) { const p = this.toScreen(0, z)[1]; ctx.moveTo(0, Math.round(p) + 0.5); ctx.lineTo(w, Math.round(p) + 0.5); }
      ctx.stroke();
    }
  }

  drawSlots(list, style, len, wid) {
    const ctx = this.ctx, zoom = this.view.zoom;
    if (zoom * len < 5) return;
    ctx.strokeStyle = style; ctx.lineWidth = 1;
    for (const s of list) {
      const p = this.toScreen(s.x, s.z);
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.atan2(s.tz, s.tx));
      ctx.strokeRect(-len / 2 * zoom, -wid / 2 * zoom, len * zoom, wid * zoom);
      ctx.beginPath(); ctx.moveTo(len / 2 * zoom, 0); ctx.lineTo((len / 2 - 0.9) * zoom, -0.5 * zoom); ctx.lineTo((len / 2 - 0.9) * zoom, 0.5 * zoom); ctx.closePath(); ctx.fillStyle = style; ctx.fill();
      ctx.restore();
    }
  }

  drawArrows(P) {
    const ctx = this.ctx, zoom = this.view.zoom;
    const every = Math.max(1, Math.round(170 / zoom / P.ds));
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (let i = Math.floor(every / 2); i < P.n; i += every) {
      const p = this.toScreen(P.x[i], P.z[i]);
      ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.atan2(P.tz[i], P.tx[i]));
      ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-4, -4.5); ctx.lineTo(-1.5, 0); ctx.lineTo(-4, 4.5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  drawStart() {
    const ctx = this.ctx, D = this.app.D, q = pathAt(D.path, D.startS), hw = sampleAt(D.path, D.W, D.startS) / 2;
    const a = this.toScreen(q.x + q.nx * hw, q.z + q.nz * hw), b = this.toScreen(q.x - q.nx * hw, q.z - q.nz * hw);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.strokeStyle = C.start; ctx.lineWidth = 3; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]);
    const off = this.toScreen(q.x + q.nx * (hw + 14 / this.view.zoom), q.z + q.nz * (hw + 14 / this.view.zoom));
    this.label('S/F', off[0], off[1]);
  }

  label(text, x, y) {
    const ctx = this.ctx;
    ctx.font = '12px "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width + 10;
    ctx.fillStyle = 'rgba(20,22,26,0.85)'; ctx.fillRect(x - tw / 2, y - 9, tw, 18);
    ctx.fillStyle = C.text; ctx.fillText(text, x, y);
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }

  drawScaleBar(w, h) {
    const ctx = this.ctx, zoom = this.view.zoom;
    const steps = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const len = [...steps].reverse().find(s => s * zoom <= 160) || 0.5;
    const px = len * zoom, x = 16, y = h - 18;
    ctx.fillStyle = 'rgba(20,22,26,0.8)'; ctx.fillRect(x - 8, y - 22, px + 16, 32);
    ctx.strokeStyle = C.text; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x, y); ctx.lineTo(x + px, y); ctx.lineTo(x + px, y - 5); ctx.stroke();
    ctx.fillStyle = C.text; ctx.font = '12px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(len >= 1000 ? `${len / 1000} km` : `${len} m`, x + px / 2, y - 8);
    ctx.textAlign = 'start';
  }
}
