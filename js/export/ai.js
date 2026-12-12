// Assetto Corsa's AI line files: ai/fast_lane.ai (the racing line, a closed loop) and
// ai/pit_lane.ai (the way through the pits). The layout and the meaning of every value were
// worked out from the files Kunos ships with Magione, and are written the same way:
//
//   int32 7 (version), int32 point count, int32 0 (lap time), int32 0 (sample count)
//   per point:   float x, y, z; float distance from the first point; int32 index
//   int32 count of the second list (the same)
//   per point, 18 floats:  speed (m/s), gas, brake (0..1), lateral g (+ in left turns), radius (m),
//                          distance to the left and right edge of the track (m), camber (+ when the road is
//                          banked into the turn), direction (+1 turning left, -1 right), surface normal (3),
//                          distance from the previous point, forward (3: along the step from the previous
//                          point), tag (0), grade (forward.y)
//   int32 1 if a grid follows:  float max x, 0, max z; float min x, 0, min z (the points' bounds and 350 m);
//                          int32 10 (neighbours); float 10 (cell size, m); int32 columns; per column: int32 rows;
//                          per cell: int32 10, then the 10 points nearest the middle of the cell, nearest first
//
// The pit lane file has no grid, and of the 18 values only speed, gas, lateral g and direction (1).

import { projectToPath, pathAt, sampleAt, smoothstep } from '../spline.js';
import { lineInfo, G, A_BRAKE, A_DRIVE, POWER, V_TOP } from '../line.js';

const GRID_MARGIN = 350, GRID_CELL = 10, GRID_NEIGHBOURS = 10;
export const PIT_SPEED = 16;              // m/s through the pits (the limiter cuts in at 80 km/h)
const PIT_SLOWEST = 9, PIT_FASTEST = 18.5;
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The values every point of a line carries, zeroed. */
const blank = () => ({ speed: 0, gas: 0, brake: 0, latG: 0, radius: 0, sideL: 0, sideR: 0, camber: 0, direction: 1, normal: [0, 0, 0], length: 0, forward: [0, 0, 0], tag: 0, grade: 0 });
const FIELDS = ['speed', 'gas', 'brake', 'latG', 'radius', 'sideL', 'sideR', 'camber', 'direction'];

/** How hard the generic car is on the pedals for a speed and a change of speed: { gas, brake }. */
function pedals(v, along) {
  if (along < -0.5) return { gas: 0, brake: clamp01(-along / A_BRAKE) };
  if (v >= V_TOP - 0.5) return { gas: 1, brake: 0 };
  return { gas: clamp01(0.25 + 0.75 * Math.max(0, along) / Math.min(A_DRIVE, POWER / Math.max(v, 5))), brake: 0 };
}

/**
 * The racing line as the game wants it: one point per path sample, starting at the start line.
 * @returns { points: [{ x, y, z, length }], extras: [{ speed, ... }] }, or null for an open track
 */
export function fastLane(D) {
  const info = lineInfo(D);
  if (!info) return null;
  const P = D.path, n = P.n, { line, speeds } = info;
  const i0 = Math.ceil(D.startS / P.ds - 1e-9) % n;
  const points = [], extras = [];
  for (let k = 0; k < n; k++) {
    const i = (i0 + k) % n, d = line.off[i];
    points.push({ x: P.x[i] + P.nx[i] * d, y: D.Y[i] + d * D.tanB[i], z: P.z[i] + P.nz[i] * d, length: 0, i });
  }
  let run = 0, dir = 1;
  for (let k = 0; k < n; k++) {
    const p = points[k], a = points[(k - 1 + n) % n], b = points[(k + 1) % n], i = p.i, d = line.off[i], e = blank();
    const dx = p.x - a.x, dy = p.y - a.y, dz = p.z - a.z, step = Math.hypot(dx, dy, dz) || 1e-6;
    if (k > 0) run += step;
    p.length = run;
    e.length = step;
    e.forward = [dx / step, dy / step, dz / step];
    e.grade = e.forward[1];
    // the road's own normal: forward x left, with the banking and the gradient in it
    const tl = Math.hypot(1, D.slope[i]), T = [P.tx[i] / tl, D.slope[i] / tl, P.tz[i] / tl], Lv = [P.nx[i] * D.cosB[i], D.sinB[i], P.nz[i] * D.cosB[i]];
    const N = [T[1] * Lv[2] - T[2] * Lv[1], T[2] * Lv[0] - T[0] * Lv[2], T[0] * Lv[1] - T[1] * Lv[0]], nl = Math.hypot(N[0], N[1], N[2]) || 1;
    e.normal = [N[0] / nl, N[1] / nl, N[2] / nl];
    // which way it turns: left when the next step swings towards the left of this one
    const turn = dz * (b.x - p.x) - dx * (b.z - p.z);
    if (Math.abs(turn) > 1e-9) dir = turn > 0 ? 1 : -1;
    e.direction = dir;
    e.camber = dir * (e.normal[0] * e.forward[2] - e.normal[2] * e.forward[0]);
    const v = speeds.v[i], kq = Math.max(line.k[i], 1e-7);
    e.speed = v;
    e.radius = 1 / kq;
    e.latG = dir * Math.min(3, v * v * kq / G);
    Object.assign(e, pedals(v, speeds.along[i]));
    e.sideL = Math.max(0, (D.half[i] - d) / (D.cosB[i] || 1));
    e.sideR = Math.max(0, (D.half[i] + d) / (D.cosB[i] || 1));
    extras.push(e);
  }
  for (const p of points) delete p.i;
  return { points, extras };
}

/**
 * The way through the pits: along the track towards the pit entry, moving across to it, through
 * the lane, and back onto the racing line after the exit.
 * @param heightAt  (x, z) -> height of the paving there, or null
 * @returns { points, extras } or null without a pit lane
 */
export function pitLane(D, heightAt) {
  const info = lineInfo(D), pit = D.pit;
  if (!info || !pit) return null;
  const P = D.path, L = D.length, pp = pit.path, { line, speeds } = info;
  const first = projectToPath(P, pp.x[0], pp.z[0]), last = projectToPath(P, pp.x[pp.n - 1], pp.z[pp.n - 1]);
  const between = ((first.s - last.s) % L + L) % L;             // track left over between the exit and the next entry
  const leadIn = Math.min(300, between * 0.6), leadOut = Math.min(200, between * 0.35), step = P.ds;
  const lineOff = s => sampleAt(P, line.off, s), lineV = s => sampleAt(P, speeds.v, s);
  const raw = [];
  const onTrack = (s, d, v) => { const q = pathAt(P, s); raw.push({ x: q.x + q.nx * d, z: q.z + q.nz * d, v, y: sampleAt(P, D.Y, s) + d * sampleAt(P, D.tanB, s) }); };
  for (let t = -leadIn; t < -1e-6; t += step) {
    const s = first.s + t, w = smoothstep(-leadIn * 0.6, 0, t);
    onTrack(s, lineOff(s) + (first.d - lineOff(s)) * w, Math.min(lineV(s), Math.sqrt(PIT_SPEED * PIT_SPEED + 2 * 4 * (-t + pit.limitIn))));
  }
  const joints = [raw.length];
  for (let i = 0; i < pp.n; i++) {
    const s = pp.s ? pp.s[i] : i * pp.ds, before = Math.max(0, pit.limitIn - s), after = Math.max(0, s - pit.limitOut);
    raw.push({ x: pp.x[i], z: pp.z[i], y: null, v: Math.sqrt(PIT_SPEED * PIT_SPEED + 2 * 4 * before + 2 * 3 * after) });
  }
  joints.push(raw.length);
  for (let t = step; t <= leadOut; t += step) {
    const s = last.s + t, w = smoothstep(0, leadOut * 0.6, t);
    onTrack(s, last.d + (lineOff(s) - last.d) * w, Math.min(lineV(s), Math.sqrt(PIT_SPEED * PIT_SPEED + 2 * 3 * (t + pp.length - pit.limitOut))));
  }
  // where the three stretches meet: no two points on top of each other, and the corner rounded off
  for (const j of joints.reverse()) {
    if (j > 0 && j < raw.length && Math.hypot(raw[j].x - raw[j - 1].x, raw[j].z - raw[j - 1].z) < step * 0.6) raw.splice(j, 1);
  }
  for (let pass = 0; pass < 6; pass++) {
    for (const j of joints) {
      const from = Math.max(1, j - 8), to = Math.min(raw.length - 2, j + 8), nx = [], nz = [];
      for (let k = from; k <= to; k++) { nx.push((raw[k - 1].x + 2 * raw[k].x + raw[k + 1].x) / 4); nz.push((raw[k - 1].z + 2 * raw[k].z + raw[k + 1].z) / 4); }
      for (let k = from; k <= to; k++) { raw[k].x = nx[k - from]; raw[k].z = nz[k - from]; }
    }
  }
  // heights: the paving itself where it can be found (the pit lane has no formula), and no steps between
  let prevY = null;
  for (const p of raw) {
    const h = heightAt ? heightAt(p.x, p.z) : null;
    if (h != null) p.y = h; else if (p.y == null) p.y = prevY;
    prevY = p.y;
  }
  for (let k = raw.length - 2; k >= 0; k--) if (raw[k].y == null) raw[k].y = raw[k + 1].y;
  const points = [], extras = [];
  let run = 0;
  raw.forEach((p, k) => {
    const a = raw[Math.max(0, k - 1)], b = raw[Math.min(raw.length - 1, k + 1)], e = blank();
    if (k > 0) run += Math.hypot(p.x - a.x, p.y - a.y, p.z - a.z);
    points.push({ x: p.x, y: p.y, z: p.z, length: run });
    const ax = p.x - a.x, az = p.z - a.z, bx = b.x - p.x, bz = b.z - p.z, la = Math.hypot(ax, az), lb = Math.hypot(bx, bz), lc = Math.hypot(ax + bx, az + bz);
    const kq = la > 1e-6 && lb > 1e-6 && lc > 1e-6 ? 2 * (az * bx - ax * bz) / (la * lb * lc) : 0;      // + = left
    // Kunos' own pit lane files stay between about 9 and 18.5 m/s from end to end, the stretch on the track included
    e.speed = Math.max(PIT_SLOWEST, Math.min(p.v, PIT_FASTEST, Math.sqrt(1.0 * G / Math.max(Math.abs(kq), 1e-6))));
    e.gas = 0.1;
    e.latG = Math.max(-1.5, Math.min(1.5, e.speed * e.speed * kq / G));
    extras.push(e);
  });
  return { points, extras };
}

/** The lookup grid that ends a fast lane file: which points are nearest each 10 m square of the map. */
export function buildGrid(points) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  const f = Math.fround, max = [f(x1 + GRID_MARGIN), 0, f(z1 + GRID_MARGIN)], min = [f(x0 - GRID_MARGIN), 0, f(z0 - GRID_MARGIN)];
  const nx = Math.floor((max[0] - min[0]) / GRID_CELL), nz = Math.floor((max[2] - min[2]) / GRID_CELL);
  const n = points.length, px = new Float32Array(n), pz = new Float32Array(n), want = Math.min(GRID_NEIGHBOURS, n);
  points.forEach((p, i) => { px[i] = p.x; pz[i] = p.z; });
  const cells = new Int32Array(nx * nz * want), bestD = new Float64Array(want), bestI = new Int32Array(want);
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const qx = min[0] + (ix + 0.5) * GRID_CELL, qz = min[2] + (iz + 0.5) * GRID_CELL;
      bestD.fill(Infinity);
      for (let i = 0; i < n; i++) {
        const dx = px[i] - qx, dz = pz[i] - qz, d = dx * dx + dz * dz;
        if (d >= bestD[want - 1]) continue;
        let j = want - 1;
        while (j > 0 && bestD[j - 1] > d) { bestD[j] = bestD[j - 1]; bestI[j] = bestI[j - 1]; j--; }
        bestD[j] = d; bestI[j] = i;
      }
      cells.set(bestI, (ix * nz + iz) * want);
    }
  }
  return { max, min, neighbours: GRID_NEIGHBOURS, cell: GRID_CELL, nx, nz, per: want, cells };
}

/** The bytes of an .ai file. `grid` (from buildGrid) only for the fast lane. */
export function writeAi({ points, extras, grid = null }) {
  const n = points.length;
  let size = 16 + n * 20 + 4 + n * 72 + 4;
  if (grid) size += 36 + grid.nx * (4 + grid.nz * (4 + grid.per * 4));
  const out = new Uint8Array(size), dv = new DataView(out.buffer);
  let o = 0;
  const i32 = v => { dv.setInt32(o, v, true); o += 4; }, f32 = v => { dv.setFloat32(o, v, true); o += 4; };
  i32(7); i32(n); i32(0); i32(0);
  points.forEach((p, k) => { f32(p.x); f32(p.y); f32(p.z); f32(p.length); i32(k); });
  i32(n);
  for (const e of extras) {
    for (const key of FIELDS) f32(e[key]);
    f32(e.normal[0]); f32(e.normal[1]); f32(e.normal[2]); f32(e.length); f32(e.forward[0]); f32(e.forward[1]); f32(e.forward[2]); f32(e.tag); f32(e.grade);
  }
  if (!grid) { i32(0); return out; }
  i32(1);
  for (const v of grid.max) f32(v);
  for (const v of grid.min) f32(v);
  i32(grid.neighbours); f32(grid.cell); i32(grid.nx);
  for (let ix = 0; ix < grid.nx; ix++) {
    i32(grid.nz);
    for (let iz = 0; iz < grid.nz; iz++) { i32(grid.per); for (let j = 0; j < grid.per; j++) i32(grid.cells[(ix * grid.nz + iz) * grid.per + j]); }
  }
  return out;
}

/** Read an .ai file back (for the tests): { version, points, extras, grid, bytesLeft }. */
export function readAi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const i32 = () => { const v = dv.getInt32(o, true); o += 4; return v; }, f32 = () => { const v = dv.getFloat32(o, true); o += 4; return v; };
  const version = i32(), n = i32(), lapTime = i32(), samples = i32();
  const points = [];
  for (let k = 0; k < n; k++) points.push({ x: f32(), y: f32(), z: f32(), length: f32(), id: i32() });
  const m = i32(), extras = [];
  for (let k = 0; k < m; k++) {
    const e = {};
    for (const key of FIELDS) e[key] = f32();
    e.normal = [f32(), f32(), f32()]; e.length = f32(); e.forward = [f32(), f32(), f32()]; e.tag = f32(); e.grade = f32();
    extras.push(e);
  }
  let grid = null;
  if (i32() === 1) {
    grid = { max: [f32(), f32(), f32()], min: [f32(), f32(), f32()], neighbours: i32(), cell: f32(), nx: i32(), cells: [] };
    for (let ix = 0; ix < grid.nx; ix++) {
      const nz = i32(); grid.nz = nz;
      for (let iz = 0; iz < nz; iz++) { const c = i32(), ids = []; for (let j = 0; j < c; j++) ids.push(i32()); grid.cells.push(ids); }
    }
  }
  return { version, lapTime, samples, points, extras, grid, bytesLeft: bytes.byteLength - o };
}

/**
 * Height of the highest of the scene's meshes whose name matches, over any point: (x, z) -> y or null.
 * Triangles are sorted into 8 m squares first, so asking is quick.
 */
export function heightSampler(scene, re) {
  const CELL = 8, map = new Map();
  const tris = [];
  for (const m of scene.meshes) {
    if (!re.test(m.name)) continue;
    const p = m.pos, ix = m.idx;
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3, id = tris.length / 9;
      tris.push(p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]);
      const x0 = Math.floor(Math.min(p[a], p[b], p[c]) / CELL), x1 = Math.floor(Math.max(p[a], p[b], p[c]) / CELL);
      const z0 = Math.floor(Math.min(p[a + 2], p[b + 2], p[c + 2]) / CELL), z1 = Math.floor(Math.max(p[a + 2], p[b + 2], p[c + 2]) / CELL);
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) { const key = i * 65536 + j; let l = map.get(key); if (!l) map.set(key, l = []); l.push(id); }
    }
  }
  return (x, z) => {
    const list = map.get(Math.floor(x / CELL) * 65536 + Math.floor(z / CELL));
    if (!list) return null;
    let best = null;
    for (const id of list) {
      const o = id * 9, ax = tris[o], az = tris[o + 2], bx = tris[o + 3], bz = tris[o + 5], cx = tris[o + 6], cz = tris[o + 8];
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-9) continue;
      const l0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den, l1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den, l2 = 1 - l0 - l1;
      if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
      const y = l0 * tris[o + 1] + l1 * tris[o + 4] + l2 * tris[o + 7];
      if (best == null || y > best) best = y;
    }
    return best;
  };
}

/** Both files for a project's track: { fast, pit } as bytes (pit is null without a pit lane), or null for an open track. */
export function buildAiFiles(D, scene) {
  const lane = fastLane(D);
  if (!lane) return null;
  const pit = D.pit ? pitLane(D, heightSampler(scene, /^1(ROAD|PITLANE)/)) : null;
  return { fast: writeAi({ ...lane, grid: buildGrid(lane.points) }), pit: pit ? writeAi(pit) : null, lane, pitLane: pit };
}
