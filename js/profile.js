// The strip under the editor: elevation, camber or width against distance round the lap.
// Node values are the dots; drag them up and down.
// The wheel zooms in along the lap, Ctrl + wheel zooms the height, and dragging the background moves the view.

import { pathAt, sampleAt } from './spline.js';

const MODES = {
  elevation: { key: 'elevation', arr: 'Y', unit: 'm', snap: 0.1, fine: 0.01, minSpan: 4, lo: -2000, hi: 9000, color: '#7bd88f' },
  camber: { key: 'camber', arr: 'camber', unit: '°', snap: 0.5, fine: 0.1, minSpan: 8, lo: -45, hi: 45, color: '#ffb86b', symmetric: true },
  width: { key: 'width', arr: 'W', unit: 'm', snap: 0.25, fine: 0.05, minSpan: 6, lo: 2, hi: 60, color: '#6cb6ff', fromZero: true }
};
const PAD = { l: 48, r: 14, t: 12, b: 22 };
export const MIN_SPAN = 20;          // metres of lap: the closest the strip zooms in
export const MAX_VZOOM = 40;         // how far the height axis zooms in on the fitted range
const BAR = 8;                       // the scroll bar's hit area along the bottom edge, px
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Zoom a window [a, b] by `factor` (above 1 = closer) keeping the point `at` (0 = a, 1 = b) where it is,
 * inside the full extent [lo, hi] and never narrower than `minSpan`. Returns null when it shows everything.
 */
export function zoomWindow(win, factor, at, lo, hi, minSpan) {
  const full = hi - lo;
  if (!(full > 0) || !(factor > 0)) return null;
  const a = win ? win[0] : lo, b = win ? win[1] : hi;
  const span = clamp((b - a) / factor, Math.min(minSpan, full), full);
  if (!(span < full * 0.999)) return null;
  const from = clamp(a + (b - a) * at - span * at, lo, hi - span);
  return [from, from + span];
}
/** Slide a window by `d` without letting it leave [lo, hi]. */
export function slideWindow(win, d, lo, hi) {
  if (!win) return null;
  const span = win[1] - win[0];
  if (!(span < (hi - lo) * 0.999)) return null;
  const from = clamp(win[0] + d, lo, hi - span);
  return [from, from + span];
}

export class ProfileView {
  constructor(canvas, app) {
    this.canvas = canvas; this.app = app; this.ctx = canvas.getContext('2d');
    this.mode = 'elevation';
    this.drag = null; this.hover = null; this.pending = false; this.busy = false;
    this.full = { lo: 0, hi: 1 };       // the values fitted, with a little room
    this.range = { lo: 0, hi: 1 };      // the values on show
    this.hwin = null;                   // null = the whole lap, else [from, to] in metres
    this.vwin = { elevation: null, camber: null, width: null };     // null = fitted, else [low, high]
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    canvas.addEventListener('pointerup', () => this.up());
    canvas.addEventListener('pointercancel', () => this.up());
    canvas.addEventListener('pointerleave', () => { this.hover = null; this.app.hoverS = null; this.requestDraw(); this.app.editor.requestDraw(); });
    canvas.addEventListener('dblclick', e => this.dbl(e));
    canvas.addEventListener('wheel', e => this.wheel(e), { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    new ResizeObserver(() => this.requestDraw()).observe(canvas);
  }

  setMode(mode) { this.mode = mode; this.viewChanged(); }
  get cfg() { return MODES[this.mode]; }
  get L() { return this.app.D.length || 1; }
  get plotW() { return Math.max(1, this.canvas.clientWidth - PAD.l - PAD.r); }
  get plotH() { return Math.max(1, this.canvas.clientHeight - PAD.t - PAD.b); }

  sx(s) { const h = this.hwin, s0 = h ? h[0] : 0, s1 = h ? h[1] : this.L; return PAD.l + (s - s0) / (s1 - s0) * this.plotW; }
  sy(v) { return PAD.t + (1 - (v - this.range.lo) / (this.range.hi - this.range.lo)) * this.plotH; }
  toS(px) { const h = this.hwin, s0 = h ? h[0] : 0, s1 = h ? h[1] : this.L; return clamp(s0 + (px - PAD.l) / this.plotW * (s1 - s0), 0, this.L); }
  toV(py) { return this.range.lo + (1 - (py - PAD.t) / this.plotH) * (this.range.hi - this.range.lo); }

  computeRange() {
    const { D, project } = this.app, cfg = this.cfg;
    let lo = Infinity, hi = -Infinity;
    if (D.ok) { const a = D[cfg.arr]; for (let i = 0; i < a.length; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; } }
    for (const n of project.track.nodes) { lo = Math.min(lo, n[cfg.key]); hi = Math.max(hi, n[cfg.key]); }
    if (lo === Infinity) { lo = 0; hi = 1; }
    if (cfg.symmetric) { const m = Math.max(Math.abs(lo), Math.abs(hi), cfg.minSpan / 2); lo = -m; hi = m; }
    if (cfg.fromZero) lo = 0;
    if (hi - lo < cfg.minSpan) { const mid = (hi + lo) / 2; lo = cfg.fromZero ? 0 : mid - cfg.minSpan / 2; hi = lo + cfg.minSpan; }
    const pad = (hi - lo) * 0.12;
    this.full = { lo: cfg.fromZero ? 0 : lo - pad, hi: hi + pad };
    this.fitView();
  }

  /** Keep the zoomed windows inside what there is to show (the track may have changed under them). */
  fitView() {
    const f = this.full, L = this.L;
    if (this.hwin) this.hwin = zoomWindow(this.hwin, 1, 0, 0, L, MIN_SPAN);
    const v = this.vwin[this.mode] && zoomWindow(this.vwin[this.mode], 1, 0, f.lo, f.hi, (f.hi - f.lo) / MAX_VZOOM);
    this.vwin[this.mode] = v || null;
    this.range = v ? { lo: v[0], hi: v[1] } : { ...f };
  }

  // ------------------------------------------------------------------ zoom and pan
  /** factor above 1 zooms in along the lap; px is the place on screen that stays put (default: the middle). */
  zoomH(factor, px) {
    if (!this.app.D.ok) return;
    const at = px == null ? 0.5 : clamp((px - PAD.l) / this.plotW, 0, 1);
    this.hwin = zoomWindow(this.hwin, factor, at, 0, this.L, MIN_SPAN);
    this.viewChanged();
  }
  /** The same for the height axis; py is the place on screen that stays put. */
  zoomV(factor, py) {
    if (!this.app.D.ok) return;
    const f = this.full, at = py == null ? 0.5 : clamp(1 - (py - PAD.t) / this.plotH, 0, 1);
    this.vwin[this.mode] = zoomWindow(this.vwin[this.mode], factor, at, f.lo, f.hi, (f.hi - f.lo) / MAX_VZOOM);
    this.viewChanged();
  }
  /** Move the view by a distance on screen: positive dx shows what is further round the lap. */
  panBy(dx, dy) {
    const f = this.full, h = this.hwin, v = this.vwin[this.mode];
    if (h && dx) this.hwin = slideWindow(h, dx / this.plotW * (h[1] - h[0]), 0, this.L);
    if (v && dy) this.vwin[this.mode] = slideWindow(v, dy / this.plotH * (v[1] - v[0]), f.lo, f.hi);
    this.viewChanged();
  }
  resetView() {
    this.hwin = null; this.vwin = { elevation: null, camber: null, width: null };
    this.viewChanged();
  }
  /** How far in the strip is, for the read-out beside its buttons. */
  zoomInfo() {
    const f = this.full, v = this.vwin[this.mode], h = this.hwin;
    return { lap: h ? this.L / (h[1] - h[0]) : 1, height: v ? (f.hi - f.lo) / (v[1] - v[0]) : 1, closest: !!h && h[1] - h[0] <= Math.min(MIN_SPAN, this.L) * 1.001 };
  }
  viewChanged() {
    this.fitView();
    // the pointer has not moved, but what is under it has
    if (this.hover) { this.hover.s = this.toS(this.hover.px); this.app.hoverS = this.hover.s; this.app.editor.requestDraw(); }
    this.requestDraw();
    if (this.app.updateStripZoom) this.app.updateStripZoom();
  }
  /** Bring node j into view if the strip is zoomed in somewhere else (it was picked in the track editor). */
  reveal(j) {
    const { D, project } = this.app, h = this.hwin, v = this.vwin[this.mode], node = project.track.nodes[j];
    if ((!h && !v) || this.busy || this.drag || !node || !D.ok) return;
    const s = D.path.nodeS[j], val = node[this.cfg.key];
    if (!Number.isFinite(s)) return;
    const outside = (w, at) => w && (at < w[0] + (w[1] - w[0]) * 0.1 || at > w[1] - (w[1] - w[0]) * 0.1);
    const along = outside(h, s), up = outside(v, val);
    if (!along && !up) return;
    if (along) this.hwin = slideWindow(h, s - (h[0] + h[1]) / 2, 0, this.L);
    if (up) this.vwin[this.mode] = slideWindow(v, val - (v[0] + v[1]) / 2, this.full.lo, this.full.hi);
    this.viewChanged();
  }

  wheel(e) {
    if (!this.app.D.ok) return;
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) this.zoomV(Math.exp(-dy * 0.0016), py);
    else if (e.shiftKey || Math.abs(dx) > Math.abs(dy)) this.panBy(dx || dy, 0);     // Shift + wheel, or a sideways swipe
    else this.zoomH(Math.exp(-dy * 0.0016), px);
    if (px >= PAD.l - 4) { this.hover = { px, py, s: this.toS(px) }; this.app.hoverS = this.hover.s; this.app.editor.requestDraw(); }
  }

  /** The scroll bar along the bottom edge, when zoomed in along the lap: the thumb's left and right on screen. */
  thumb() {
    const h = this.hwin;
    if (!h) return null;
    const W = this.plotW, L = this.L, w = Math.max(14, (h[1] - h[0]) / L * W);
    const x = PAD.l + (W - w) * (h[0] / Math.max(1e-9, L - (h[1] - h[0])));
    return { x, w };
  }
  /** Put the window where the thumb's left edge would be at screen x. */
  scrollTo(x) {
    const h = this.hwin; if (!h) return;
    const t = this.thumb(), W = this.plotW, span = h[1] - h[0], L = this.L;
    const from = clamp((x - PAD.l) / Math.max(1, W - t.w), 0, 1) * (L - span);
    this.hwin = [from, from + span];
    this.viewChanged();
  }

  nodeAt(px, py) {
    const { D, project } = this.app;
    if (!D.ok || px < PAD.l - 8 || px > PAD.l + this.plotW + 8) return -1;
    let best = -1, bd = 10;
    project.track.nodes.forEach((n, j) => {
      const d = Math.hypot(this.sx(D.path.nodeS[j]) - px, this.sy(n[this.cfg.key]) - py);
      if (d < bd) { bd = d; best = j; }
    });
    return best;
  }
  onBar(py) { return !!this.hwin && py >= this.canvas.clientHeight - BAR; }

  down(e) {
    const app = this.app, r = this.canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const ctrl = e.ctrlKey || e.metaKey, primary = e.button === 0;
    const j = primary && !this.onBar(py) ? this.nodeAt(px, py) : -1;
    if (j < 0) {
      this.canvas.setPointerCapture(e.pointerId);
      if (primary && this.onBar(py)) {
        const t = this.thumb();
        if (px < t.x || px > t.x + t.w) this.scrollTo(px - t.w / 2);       // a click beside the thumb brings it there
        this.drag = { type: 'scroll', grab: px - this.thumb().x };
        return;
      }
      // the background: drag to move a zoomed view; a plain click still clears the selection
      const v = this.vwin[this.mode];
      this.drag = { type: 'pan', px, py, h: this.hwin && [...this.hwin], v: v && [...v], moved: false, clear: primary && !e.shiftKey && !ctrl };
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    let alone = null;
    this.busy = true;                // picking in the strip itself must not make the strip jump
    try {
      // along the strip, Shift takes the nodes in between as they are laid out here, never round the back of the lap
      if (e.shiftKey || ctrl) app.clickNode(j, { shift: e.shiftKey, ctrl, linear: true });
      else if (!app.selection.has(j)) app.selectNodes([j]);
      else { app.anchor = j; if (app.selection.size > 1) alone = j; }
    } finally { this.busy = false; }
    if (!app.selection.has(j)) return;          // Ctrl-click took it out of the selection
    const key = this.cfg.key;
    this.drag = { type: 'nodes', py, moved: false, alone, range: { ...this.range }, orig: [...app.selection].map(i => ({ i, v: app.project.track.nodes[i][key] })) };
  }

  move(e) {
    const app = this.app, r = this.canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const d = this.drag, cfg = this.cfg;
    if (d && d.type === 'nodes') {
      if (!d.moved && Math.abs(py - d.py) < 3) return;
      d.moved = true;
      const dv = -(py - d.py) / this.plotH * (d.range.hi - d.range.lo);      // measured against the range the drag started with
      const step = e.shiftKey ? cfg.fine : cfg.snap;
      app.edit(() => {
        for (const o of d.orig) app.project.track.nodes[o.i][cfg.key] = Math.max(cfg.lo, Math.min(cfg.hi, Math.round((o.v + dv) / step) * step));
      }, { light: true });
      return;
    }
    if (d && d.type === 'scroll') { this.scrollTo(px - d.grab); return; }
    if (d && d.type === 'pan') {
      if (!d.moved && Math.hypot(px - d.px, py - d.py) < 4) return;
      d.moved = true;
      const f = this.full;
      if (d.h) this.hwin = slideWindow(d.h, -(px - d.px) / this.plotW * (d.h[1] - d.h[0]), 0, this.L);
      if (d.v) this.vwin[this.mode] = slideWindow(d.v, (py - d.py) / this.plotH * (d.v[1] - d.v[0]), f.lo, f.hi);
      this.canvas.style.cursor = d.h || d.v ? 'grabbing' : 'default';
      this.viewChanged();
      return;
    }
    if (app.D.ok && px >= PAD.l - 4 && !this.onBar(py)) { this.hover = { px, py, s: this.toS(px) }; app.hoverS = this.hover.s; }
    else { this.hover = null; app.hoverS = null; }
    this.canvas.style.cursor = this.onBar(py) ? 'default' : this.nodeAt(px, py) >= 0 ? 'ns-resize' : (this.hwin || this.vwin[this.mode]) && px >= PAD.l ? 'grab' : 'default';
    this.requestDraw(); app.editor.requestDraw();
  }

  up() {
    const d = this.drag, app = this.app;
    this.drag = null;
    if (!d) return;
    if (d.type === 'nodes') {
      if (d.moved) { app.edit(() => {}); app.commit(); }
      else if (d.alone != null) { this.busy = true; try { app.selectNodes([d.alone]); } finally { this.busy = false; } }
    } else if (d.type === 'pan') {
      if (!d.moved && d.clear) app.selectNodes([]);
      this.canvas.style.cursor = 'default';
    }
    this.requestDraw();
  }

  dbl(e) {
    const app = this.app, r = this.canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    if (!app.D.ok || this.onBar(py) || px < PAD.l || px > PAD.l + this.plotW || this.nodeAt(px, py) >= 0) return;
    const s = this.toS(px), q = pathAt(app.D.path, s);
    this.busy = true;
    try { app.editor.insertNode({ s, x: q.x, z: q.z }, null); } finally { this.busy = false; }
  }

  requestDraw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  draw() {
    const c = this.canvas, ctx = this.ctx, app = this.app, { D, project } = app, cfg = this.cfg;
    const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#16181c'; ctx.fillRect(0, 0, w, h);
    ctx.font = '11px "Segoe UI", sans-serif';
    if (!D.ok) {
      ctx.fillStyle = '#7d838c'; ctx.textAlign = 'center';
      ctx.fillText('Draw a track to see its elevation, camber and width here.', w / 2, h / 2);
      ctx.textAlign = 'start';
      return;
    }
    if (!this.drag || this.drag.type !== 'nodes') this.computeRange();
    const { lo, hi } = this.range, P = D.path, L = D.length;
    const W = this.plotW, x0 = PAD.l, x1 = PAD.l + W, yb = h - PAD.b;
    const s0 = this.hwin ? this.hwin[0] : 0, s1 = this.hwin ? this.hwin[1] : L;

    // horizontal grid with value labels
    const span = hi - lo, raw = span / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 5, 10].map(k => k * mag).find(k => k >= raw) || raw;
    const places = step < 0.1 ? 3 : 2;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
      const y = Math.round(this.sy(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-9 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.fillStyle = '#8b919a'; ctx.fillText(`${+v.toFixed(places)}${cfg.unit}`, x0 - 6, y);
    }
    // distance ticks
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const dstep = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(k => k / (s1 - s0) * W >= 60) || 5000;
    ctx.fillStyle = '#6f757e';
    for (let s = Math.ceil(s0 / dstep - 1e-9) * dstep; s <= s1 + 1e-6; s += dstep) ctx.fillText(`${s} m`, this.sx(s), h - 9);

    // everything drawn against the lap stays inside the plot
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, 0, W, yb); ctx.clip();

    // start line
    const xs = this.sx(D.startS);
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath(); ctx.moveTo(xs, PAD.t); ctx.lineTo(xs, yb); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#c9cdd3'; ctx.fillText('S/F', xs, PAD.t + 9);

    // the curve: only the part of the lap on show, with one sample either side
    const arr = D[cfg.arr];
    let first = -1, lastX = 0, firstX = 0;
    ctx.beginPath();
    for (let i = 0; i < P.n; i++) {
      if (i + 1 < P.n && P.s[i + 1] < s0) continue;
      if (i > 0 && P.s[i - 1] > s1) break;
      const x = this.sx(P.s[i]), y = this.sy(arr[i]);
      if (first < 0) { first = i; firstX = x; ctx.moveTo(x, y); } else ctx.lineTo(x, y);
      lastX = x;
    }
    if (P.closed && first >= 0 && P.s[P.n - 1] <= s1) { lastX = this.sx(L); ctx.lineTo(lastX, this.sy(arr[0])); }
    if (first >= 0) {
      ctx.strokeStyle = cfg.color; ctx.lineWidth = 2; ctx.stroke();
      ctx.lineTo(lastX, yb); ctx.lineTo(firstX, yb); ctx.closePath();
      ctx.globalAlpha = 0.10; ctx.fillStyle = cfg.color; ctx.fill(); ctx.globalAlpha = 1;
    }

    // gradient between nodes, written over the part of each stretch that is on show
    const nodes = project.track.nodes;
    if (this.mode === 'elevation') {
      ctx.fillStyle = '#9aa0a8';
      for (let j = 0; j < nodes.length; j++) {
        const last = j === nodes.length - 1;
        if (last && !P.closed) break;
        const a = P.nodeS[j], b = last ? L : P.nodeS[j + 1], v0 = nodes[j].elevation, v1 = nodes[(j + 1) % nodes.length].elevation;
        const xa = Math.max(x0, this.sx(a)), xb = Math.min(x1, this.sx(b));
        if (xb - xa < 50 || b - a < 1) continue;
        const ya = this.sy(sampleAt(P, arr, this.toS(xa))), yz = this.sy(sampleAt(P, arr, this.toS(xb)));
        if (Math.min(ya, yz) > yb || Math.max(ya, yz) < 0) continue;          // that stretch is above or below a zoomed view
        ctx.fillText(`${((v1 - v0) / (b - a) * 100).toFixed(1)}%`, (xa + xb) / 2, clamp(Math.min(ya, yz) - 8, 9, yb - 4));
      }
    }
    ctx.restore();

    // node dots (allowed to poke a little past the plot's sides)
    ctx.save();
    ctx.beginPath(); ctx.rect(x0 - 7, 0, W + 14, yb + 1); ctx.clip();
    nodes.forEach((n, j) => {
      const x = this.sx(P.nodeS[j]);
      if (x < x0 - 7 || x > x1 + 7) return;
      const y = this.sy(n[cfg.key]), sel = app.selection.has(j);
      ctx.beginPath(); ctx.arc(x, y, sel ? 6 : 4.5, 0, Math.PI * 2);
      ctx.fillStyle = sel ? '#ffb300' : '#ffffff'; ctx.fill();
      ctx.strokeStyle = '#16181c'; ctx.lineWidth = 1.5; ctx.stroke();
    });
    ctx.restore();

    // scroll bar: which part of the lap is on show
    const t = this.thumb();
    if (t) {
      ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fillRect(x0, h - 5, W, 4);
      ctx.fillStyle = this.drag && this.drag.type === 'scroll' ? '#6cb6ff' : '#5d6673'; ctx.fillRect(t.x, h - 5, t.w, 4);
    }

    // hover read-out
    if (this.hover && !this.drag && this.hover.px <= x1 + 4) {
      const s = this.hover.s, v = sampleAt(P, arr, s), x = this.sx(s);
      ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, yb); ctx.stroke();
      const text = `${s1 - s0 < 200 ? s.toFixed(1) : Math.round(s)} m   ${v.toFixed(2)}${cfg.unit}`;
      const tw = ctx.measureText(text).width + 12, bx = Math.min(w - tw - 4, Math.max(PAD.l, x + 8));
      ctx.fillStyle = 'rgba(20,22,26,0.9)'; ctx.fillRect(bx, PAD.t + 2, tw, 18);
      ctx.fillStyle = '#d8dbe0'; ctx.textAlign = 'left'; ctx.fillText(text, bx + 6, PAD.t + 15);
    }
    ctx.textAlign = 'start';
  }
}
