// Barriers of every kind. A barrier is a "run": a line of points on the ground with the type it is
// built as. Automatic runs come from road.js (a set distance from the track, round the pit lane);
// hand-drawn ones from the project. Whatever a barrier looks like, what cars hit is a plain wall.

import { MeshBuilder, mulberry32 } from './mesh.js';
import { buildPath, projectToPath } from './spline.js';
import { wallRun, armcoRun, resampleRun, HIT_MIN } from './road.js';

/** Height above the ground of the types that have a fixed one (armco's is a setting). */
export const BARRIER_HEIGHT = { concrete: 1.0, fence: 3.4, tyres: 0.92, hay: 0.45 };
const FENCE_BASE = 0.9;                  // the concrete wall a catch fence stands on
const FENCE_LEAN = 0.35;                 // how far its top leans towards the track
export const TYRE_R = 0.31;              // one tyre: radius, and how tall it lies
const TYRE_H = 0.23, TYRE_SIDES = 6;
export const BALE = { len: 1.0, h: 0.45, d: 0.5 };

/** The line a hand-drawn barrier follows: a smooth curve through its points, or straight from one to the next. */
export function barrierLine(b, step = 1) {
  const pts = b.points, m = pts.length;
  if (m < 2) return [];
  const closed = !!b.closed && m >= 3;
  if (b.smooth !== false) {
    const path = buildPath(pts, closed, step);
    if (path) { const out = []; for (let i = 0; i < path.n; i++) out.push({ x: path.x[i], z: path.z[i] }); return out; }
  }
  const out = [], segs = closed ? m : m - 1;
  for (let k = 0; k < segs; k++) {
    const a = pts[k], c = pts[(k + 1) % m], cnt = Math.max(1, Math.round(Math.hypot(c.x - a.x, c.z - a.z) / step));
    for (let j = 0; j < cnt; j++) out.push({ x: a.x + (c.x - a.x) * j / cnt, z: a.z + (c.z - a.z) * j / cnt });
  }
  if (!closed) out.push({ x: pts[m - 1].x, z: pts[m - 1].z });
  return out;
}

/**
 * Runs for the hand-drawn barriers. Each faces the track: the side of the line the track is on,
 * decided once for the whole barrier so that it never flips half way along.
 */
export function manualBarrierRuns(project, D, ctx) {
  const runs = [];
  for (const b of project.barriers) {
    const line = barrierLine(b, 1), m = line.length;
    if (m < 2) continue;
    const loop = !!b.closed && b.points.length >= 3;
    let vote = 0;
    const pts = line.map((p, k) => {
      const a = line[loop ? (k - 1 + m) % m : Math.max(0, k - 1)], c = line[loop ? (k + 1) % m : Math.min(m - 1, k + 1)];
      let tx = c.x - a.x, tz = c.z - a.z;
      const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const q = ctx.fieldMain.query(p.x, p.z);
      if (q) vote += ((q.x - p.x) * tz - (q.z - p.z) * tx) >= 0 ? 1 : -1;        // + : the track is on the left of the line
      return { x: p.x, z: p.z, g: ctx.ground.at(p.x, p.z), tx, tz };
    });
    if (vote === 0) {
      const p = pts[m >> 1], pr = projectToPath(D.path, p.x, p.z);
      vote = ((pr.x - p.x) * p.tz - (pr.z - p.z) * p.tx) >= 0 ? 1 : -1;
    }
    const side = vote >= 0 ? 1 : -1;
    for (const p of pts) { p.fx = side * p.tz; p.fz = -side * p.tx; }
    runs.push({ pts, loop, type: b.type });
  }
  return runs;
}

/** One stack of tyres standing at (x, y, z). */
export function tyreStack(mb, x, y, z, turn = 0, layers = 4) {
  const top = y + layers * TYRE_H, first = mb.count;
  for (let k = 0; k <= TYRE_SIDES; k++) {
    const a = turn + k / TYRE_SIDES * Math.PI * 2, cx = x + Math.cos(a) * TYRE_R, cz = z + Math.sin(a) * TYRE_R;
    mb.v(cx, y - 0.06, cz, k / TYRE_SIDES * 2, 0.75 * layers / 4);
    mb.v(cx, top, cz, k / TYRE_SIDES * 2, 0);
  }
  for (let k = 0; k < TYRE_SIDES; k++) {
    const o = first + k * 2, a = turn + (k + 0.5) / TYRE_SIDES * Math.PI * 2;
    mb.quadFacing(o, o + 2, o + 3, o + 1, Math.cos(a), 0, Math.sin(a));
  }
  // the top tyre from above, with its hole
  const c = mb.v(x, top, z, 0.25, 0.875), ring = mb.count;
  for (let k = 0; k < TYRE_SIDES; k++) {
    const a = k / TYRE_SIDES * Math.PI * 2;
    mb.v(x + Math.cos(turn + a) * TYRE_R, top, z + Math.sin(turn + a) * TYRE_R, 0.25 + 0.24 * Math.cos(a), 0.875 + 0.12 * Math.sin(a));
  }
  for (let k = 0; k < TYRE_SIDES; k++) mb.triUp(c, ring + k, ring + (k + 1) % TYRE_SIDES);
}

/** One straw bale lying on the ground: centre of its base at (x, y, z), its length along the unit vector (tx, tz). */
export function hayBale(mb, x, y, z, tx, tz) {
  mb.box([x, y + BALE.h / 2 - 0.03, z], BALE.len / 2, BALE.h / 2 + 0.03, BALE.d / 2, [tx, 0, tz], [0, 1, 0], [-tz, 0, tx]);
}

function tyreRun(mb, pts, loop, rand) {
  for (const p of resampleRun(pts, loop, 2 * TYRE_R)) tyreStack(mb, p.x, p.g, p.z, rand() * 6.283);
}

function hayRun(mb, pts, loop, rand) {
  const rows = resampleRun(pts, loop, BALE.len + 0.03), m = rows.length;
  for (let k = 0; k < (loop ? m : m - 1); k++) {
    const a = rows[k], b = rows[(k + 1) % m];
    let tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1, yaw = (rand() - 0.5) * 0.12, cs = Math.cos(yaw), sn = Math.sin(yaw);
    [tx, tz] = [(tx * cs - tz * sn) / l, (tx * sn + tz * cs) / l];
    hayBale(mb, (a.x + b.x) / 2, (a.g + b.g) / 2, (a.z + b.z) / 2, tx, tz);
  }
}

/** A catch fence: chain-link mesh from the top of its concrete wall, leaning in at the top, on steel posts. Seen from both sides. */
function fenceRun(mb, steel, pts, loop) {
  const rows = resampleRun(pts, loop, 2), m = rows.length;
  if (m < 2) return;
  const count = loop ? m + 1 : m, H = BARRIER_HEIGHT.fence, knee = H - 0.4;
  for (const side of [1, -1]) {
    const first = mb.count;
    for (let k = 0; k < count; k++) {
      const p = rows[k % m], u = k * 2;
      mb.v(p.x, p.g + FENCE_BASE, p.z, u, H - FENCE_BASE);
      mb.v(p.x, p.g + knee, p.z, u, 0.45);
      mb.v(p.x + p.fx * FENCE_LEAN, p.g + H, p.z + p.fz * FENCE_LEAN, u, 0);
    }
    for (let k = 0; k < count - 1; k++) {
      const p = rows[k % m], a = first + k * 3;
      mb.quadFacing(a, a + 3, a + 4, a + 1, side * p.fx, 0, side * p.fz);
      mb.quadFacing(a + 1, a + 4, a + 5, a + 2, side * p.fx, -side * 0.6, side * p.fz);
    }
  }
  const post = start => { for (let v = start; v < steel.count; v++) { steel.t[v * 2] = 0.06 + 0.12 * steel.t[v * 2]; steel.t[v * 2 + 1] = 0.8 + 0.17 * steel.t[v * 2 + 1]; } };
  const ll = Math.hypot(FENCE_LEAN, 0.4);
  for (let k = 0; k < m; k += 2) {
    const p = rows[k], start = steel.count, back = -0.05;
    steel.box([p.x + p.fx * back, p.g + knee / 2, p.z + p.fz * back], 0.04, knee / 2, 0.04, [-p.fz, 0, p.fx], [0, 1, 0], [p.fx, 0, p.fz]);
    steel.box([p.x + p.fx * (back + FENCE_LEAN / 2), p.g + knee + 0.2, p.z + p.fz * (back + FENCE_LEAN / 2)], 0.035, ll / 2, 0.035,
      [-p.fz, 0, p.fx], [p.fx * FENCE_LEAN / ll, 0.4 / ll, p.fz * FENCE_LEAN / ll], [p.fx * 0.4 / ll, -FENCE_LEAN / ll, p.fz * 0.4 / ll]);
    post(start);                 // box faces come mapped 0..1: move them onto the post steel in the armco texture
  }
}

/**
 * Meshes for a list of runs: { pts: [{ x, z, g (ground height), fx, fz (unit vector towards the track) }], loop, type }.
 * `H` is the armco height. Returns { solid, see }: `see` is the see-through fence mesh, which has to go
 * after every solid mesh.
 */
export function buildBarrierMeshes(runs, H) {
  const steel = new MeshBuilder(), hit = new MeshBuilder(), concrete = new MeshBuilder(), fence = new MeshBuilder(), tyres = new MeshBuilder(), hay = new MeshBuilder();
  const rand = mulberry32(7717);
  const wall = (mb, pts, lo, hi, thick, loop) => wallRun(mb, pts.map(p => ({ x: p.x, z: p.z, base: p.g + lo, top: p.g + hi })), thick, loop);
  for (const r of runs) {
    if (r.pts.length < 2) continue;
    if (r.type === 'concrete') wall(concrete, r.pts, -0.6, BARRIER_HEIGHT.concrete, 0.35, r.loop);
    else if (r.type === 'fence') {
      wall(concrete, r.pts, -0.6, FENCE_BASE, 0.3, r.loop);
      fenceRun(fence, steel, r.pts, r.loop);
      wall(hit, r.pts, FENCE_BASE - 0.05, BARRIER_HEIGHT.fence, 0.2, r.loop);
    } else if (r.type === 'tyres') { tyreRun(tyres, r.pts, r.loop, rand); wall(hit, r.pts, -0.6, HIT_MIN, 2 * TYRE_R, r.loop); }
    else if (r.type === 'hay') { hayRun(hay, r.pts, r.loop, rand); wall(hit, r.pts, -0.6, HIT_MIN, BALE.d, r.loop); }
    else { armcoRun(steel, r.pts, r.loop, H); wall(hit, r.pts, -0.6, Math.max(H, HIT_MIN), 0.2, r.loop); }
  }
  return {
    solid: [
      ...steel.build('armco', 'armco', { shadows: true, maxTris: 6000 }),
      ...tyres.build('tyre_wall', 'tyres', { shadows: true, maxTris: 6000 }),
      ...hay.build('hay_bales', 'hay', { shadows: true, maxTris: 6000 }),
      ...hit.build('1WALL_barrier', 'wall', { physical: true, collision: true, maxTris: 2400 }),
      ...concrete.build('1WALL_concrete', 'wall', { physical: true, shadows: true, maxTris: 2400 })
    ],
    see: fence.build('catch_fence', 'fence', { alpha: true, shadows: true, maxTris: 6000 })
  };
}

/** Fewer points along a line, never further than `tol` from the original (Douglas-Peucker). */
export function simplifyLine(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a].x, az = pts[a].z, dx = pts[b].x - ax, dz = pts[b].z - az, len2 = dx * dx + dz * dz || 1e-12;
    let worst = 0, at = -1;
    for (let k = a + 1; k < b; k++) {
      const f = Math.max(0, Math.min(1, ((pts[k].x - ax) * dx + (pts[k].z - az) * dz) / len2));
      const d = Math.hypot(pts[k].x - ax - dx * f, pts[k].z - az - dz * f);
      if (d > worst) { worst = d; at = k; }
    }
    if (worst > tol && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, k) => keep[k]);
}
