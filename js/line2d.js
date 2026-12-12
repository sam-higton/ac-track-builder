// The racing line in the 2D editor: drawn in the colours of what a car does on it (red braking,
// green on the power, amber in between), and bent by hand with the Racing line tool: press on the
// road to put a point there and drag it; the line passes through every such point and is kept as
// smooth as it can be either side. editor2d.js owns the canvas and the mouse.

import { projectToPath, sampleAt } from './spline.js';
import { lineInfo } from './line.js';

const HIT = 10;                                  // pixels
const COLORS = ['#ff5252', '#ffc93c', '#4cd964'];    // braking, holding, accelerating

/** Where each hand-placed point holds the line: [{ x, z, sx, sy }] in the order of project.line.pins. */
function handles(ed) {
  const D = ed.app.D, info = D.ok ? lineInfo(D) : null;
  if (!info) return [];
  const P = D.path;
  return info.line.pins.map(pin => {
    const i = Math.round(pin.s / P.ds) % P.n, x = P.x[i] + P.nx[i] * info.line.off[i], z = P.z[i] + P.nz[i] * info.line.off[i], p = ed.toScreen(x, z);
    return { x, z, sx: p[0], sy: p[1] };
  });
}

/** The pointer's place on the road, kept within what the line is allowed: { x, z } or null off the track. */
function onRoad(ed, m, slack) {
  const D = ed.app.D, P = D.path, pr = projectToPath(P, m.x, m.z), half = sampleAt(P, D.half, pr.s);
  if (Math.abs(pr.d) > half + slack) return null;
  const lim = Math.max(0, half - ed.app.project.line.clear), d = Math.max(-lim, Math.min(lim, pr.d));
  return { x: pr.x + pr.tz * d, z: pr.z - pr.tx * d };
}

/** Pointer down with the Racing line tool. */
export function lineDown(ed, m) {
  const app = ed.app, project = app.project;
  if (!app.D.ok || !app.D.closed) { app.toast('Close the track into a loop first: the racing line goes all the way round.'); return; }
  const hs = handles(ed);
  let best = -1, bd = HIT;
  hs.forEach((h, i) => { const d = Math.hypot(h.sx - m.sx, h.sy - m.sy); if (d < bd) { bd = d; best = i; } });
  if (best >= 0) { app.selectPin(best); ed.drag = { type: 'pin', index: best, moved: false, sx: m.sx, sy: m.sy }; return; }
  const q = onRoad(ed, m, 0);
  if (!q) { app.selectPin(null); return; }
  app.edit(() => { project.line.pins.push(q); }, { light: true });
  app.selectPin(project.line.pins.length - 1);
  ed.drag = { type: 'pin', index: project.line.pins.length - 1, moved: true, sx: m.sx, sy: m.sy };
}

/** Dragging one of the line's points. Returns true when the drag was one of ours. */
export function lineMove(ed, m, d) {
  if (d.type !== 'pin') return false;
  if (!d.moved && Math.hypot(m.sx - d.sx, m.sy - d.sy) < 3) return true;
  const q = onRoad(ed, m, 30), app = ed.app;
  if (q) { d.moved = true; app.edit(() => { const pin = app.project.line.pins[d.index]; if (pin) { pin.x = q.x; pin.z = q.z; } }, { light: true }); }
  return true;
}

/** Double-click on one of the line's points takes it away. */
export function lineDbl(ed, m) {
  const app = ed.app, hs = handles(ed);
  const i = hs.findIndex(h => Math.hypot(h.sx - m.sx, h.sy - m.sy) < HIT);
  if (i < 0) return false;
  app.edit(() => { app.project.line.pins.splice(i, 1); });
  app.selectPin(null); app.commit();
  return true;
}

export function lineCursor(ed, m) {
  if (handles(ed).some(h => Math.hypot(h.sx - m.sx, h.sy - m.sy) < HIT)) return 'move';
  return ed.app.D.ok && onRoad(ed, m, 0) ? 'crosshair' : 'default';
}

/** The line, and with the tool picked its points. */
export function drawLine(ed) {
  const app = ed.app, D = app.D, ctx = ed.ctx, tool = app.tool === 'line';
  if (!D.ok || !D.closed || !(tool || app.project.line.show)) return;
  const info = lineInfo(D);
  if (!info) return;
  const P = D.path, n = P.n, { line, speeds } = info;
  const cls = i => (speeds.along[i] < -2 ? 0 : speeds.along[i] > 0.6 ? 2 : 1);
  const at = i => ed.toScreen(P.x[i] + P.nx[i] * line.off[i], P.z[i] + P.nz[i] * line.off[i]);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (const pass of [0, 1]) {                    // a dark edge first, so it reads on tarmac and on a photo alike
    let i = 0;
    while (i < n) {
      const c = cls(i);
      let j = i;
      ctx.beginPath();
      let p = at(i); ctx.moveTo(p[0], p[1]);
      while (j < n && cls(j) === c) { j++; p = at(j % n); ctx.lineTo(p[0], p[1]); }
      ctx.strokeStyle = pass ? COLORS[c] : 'rgba(10,12,16,0.75)';
      ctx.lineWidth = pass ? (tool ? 2.5 : 2) : (tool ? 5 : 4);
      ctx.stroke();
      i = j;
    }
  }
  ctx.lineCap = 'butt';
  if (!tool) return;
  handles(ed).forEach((h, i) => {
    const on = app.pinSel === i;
    ctx.beginPath(); ctx.arc(h.sx, h.sy, on ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fillStyle = on ? '#ffb300' : '#ffffff'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#1a1d22'; ctx.stroke();
  });
}
