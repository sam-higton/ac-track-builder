// Cheap derived data: the resampled centreline with width / camber / elevation on every sample,
// the start position, and the pit-lane path. Recomputed on every edit (a few milliseconds);
// the full 3D scene in build.js is rebuilt from it a moment later.

import { buildPath, interpolateNodes, projectToPath, sampleAt, signedArea, smoothstep, pathAt } from './spline.js';

const RAD = Math.PI / 180;

/** The pit building: how far its front stands back from the boxes, how deep and tall it is, and the floor left behind it. */
export const GARAGE = { setback: 0.4, depth: 8, back: 0.8, height: 4.3 };

export function deriveTrack(project) {
  const nodes = project.track.nodes;
  const D = { ok: false, closed: false, path: null, pit: null, warnings: [], length: 0 };
  if (nodes.length < 2) return D;
  const closed = !!project.track.closed && nodes.length >= 3;
  const path = buildPath(nodes, closed, project.detail.step);
  if (!path) return D;
  const n = path.n;
  D.ok = true; D.closed = closed; D.path = path; D.length = path.length;
  D.W = interpolateNodes(path, nodes.map(nd => nd.width));
  D.Y = interpolateNodes(path, nodes.map(nd => nd.elevation));
  const cam = interpolateNodes(path, nodes.map(nd => nd.camber));
  D.camber = cam;
  D.cosB = new Float64Array(n); D.sinB = new Float64Array(n); D.tanB = new Float64Array(n); D.half = new Float64Array(n);
  D.slope = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = cam[i] * RAD;
    D.cosB[i] = Math.cos(b); D.sinB[i] = Math.sin(b); D.tanB[i] = Math.tan(b);
    D.half[i] = D.W[i] / 2 * D.cosB[i];                    // half width as seen from above
  }
  for (let i = 0; i < n; i++) {
    const a = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const b = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    D.slope[i] = a === b ? 0 : (D.Y[b] - D.Y[a]) / ((closed ? 2 : (b - a)) * path.ds);
  }
  D.clockwise = signedArea(nodes) > 0;
  const st = project.start;
  D.startS = (st.x != null && st.z != null) ? projectToPath(path, st.x, st.z).s : 0;

  // Corners too tight for their width: the inside edge would fold over itself.
  let folds = 0;
  for (let i = 0; i < n; i++) if (Math.abs(path.k[i]) * D.half[i] > 0.97) folds++;
  if (folds) D.warnings.push('Some corners are tighter than half the track width, so the inside edge folds over. Widen the corner or narrow the track there.');
  if (!closed) D.warnings.push('The track is not a closed loop yet. Close it before exporting.');

  if (closed) D.pit = derivePit(project, D);
  // the racing line is worked out when first asked for (line.js)
  D.linePins = project.line ? project.line.pins : [];
  D.lineClear = project.line ? project.line.clear : 0;
  return D;
}

/** Point on the road surface: arc length s, lateral offset d measured along the surface (+ = left), lift above it. */
export function roadPoint(D, s, d, lift = 0) {
  const P = D.path, q = pathAt(P, s);
  const lerp = arr => arr[q.i] + (arr[q.b] - arr[q.i]) * q.f;
  const cosB = lerp(D.cosB), sinB = lerp(D.sinB);
  return [q.x + q.nx * d * cosB, lerp(D.Y) + d * sinB + lift, q.z + q.nz * d * cosB];
}

/** Level heading frame at arc length s: forward along the lap, up = +Y, left = up x forward. */
export function headingAt(D, s) {
  const q = pathAt(D.path, s);
  return { fwd: [q.tx, 0, q.tz], left: [q.tz, 0, -q.tx] };
}

function derivePit(project, D) {
  const pit = project.pit;
  if (!pit.enabled || pit.nodes.length < 2) return null;
  const main = D.path;
  const sign = pit.side === 'left' ? 1 : -1;
  const pw = pit.width;

  // The two ends are glued to the track: just inside the road edge on the pit side.
  const pts = pit.nodes.map(nd => ({ x: nd.x, z: nd.z }));
  const glue = pt => {
    const pr = projectToPath(main, pt.x, pt.z);
    const half = sampleAt(main, D.half, pr.s);
    const off = sign * Math.max(0, half - pw / 2 - 0.2);
    return { x: pr.x + pr.tz * off, z: pr.z - pr.tx * off, s: pr.s };
  };
  const first = glue(pts[0]), last = glue(pts[pts.length - 1]);
  pts[0] = first; pts[pts.length - 1] = last;
  const path = buildPath(pts, false, Math.min(project.detail.step, 1.5));
  if (!path) return null;
  const n = path.n;

  // How far each pit sample's centre sits outside the main road edge (negative = still on the road).
  const sep = new Float64Array(n), mainS = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const pr = projectToPath(main, path.x[i], path.z[i]);
    sep[i] = Math.abs(pr.d) - sampleAt(main, D.half, pr.s);
    mainS[i] = pr.s;
  }

  // Boxes go in the longest stretch that is clear of the road.
  let bestA = -1, bestB = -1, a = -1;
  for (let i = 0; i <= n; i++) {
    const clear = i < n && sep[i] >= pw / 2 + 1;
    if (clear && a < 0) a = i;
    if (!clear && a >= 0) { if (i - 1 - a > bestB - bestA) { bestA = a; bestB = i - 1; } a = -1; }
  }
  const boxes = [];
  const apron = new Float64Array(n), floor = new Float64Array(n);
  let spacing = 0, garage = null;
  const warnings = [];
  if (bestA >= 0) {
    const margin = 8;
    const usable = path.s[bestB] - path.s[bestA] - 2 * margin;
    let count = pit.boxes;
    spacing = Math.min(8, usable / count);
    if (spacing < 4.5) { count = Math.max(0, Math.floor(usable / 4.5)); spacing = 4.5; }
    if (count < pit.boxes) warnings.push(`The pit lane only has room for ${count} of the ${pit.boxes} pit boxes. Lengthen it or reduce the number of boxes.`);
    if (count > 0) {
      const z0 = path.s[bestA] + margin + (usable - count * spacing) / 2, z1 = z0 + count * spacing;
      const lat = sign * (pw / 2 + pit.apron - Math.max(1.3, pit.apron / 2));
      for (let j = 0; j < count; j++) {
        const q = pathAt(path, z0 + (j + 0.5) * spacing);
        boxes.push({ s: q.s, x: q.x + q.nx * lat, z: q.z + q.nz * lat, tx: q.tx, tz: q.tz });
      }
      for (let i = 0; i < n; i++) {
        apron[i] = pit.apron * smoothstep(z0 - 10, z0 - 2, path.s[i]) * (1 - smoothstep(z1 + 2, z1 + 10, path.s[i]));
      }
      // The garages stand on a strip of floor beyond the boxes, which is paved like the rest of the lane.
      if (pit.garages) {
        const F = GARAGE.setback + GARAGE.depth + GARAGE.back;
        for (let i = 0; i < n; i++) floor[i] = F * smoothstep(z0 - 4, z0 - 2, path.s[i]) * (1 - smoothstep(z1 + 2, z1 + 4, path.s[i]));
        garage = { s0: z0, s1: z1, bays: count };
      }
    }
  } else {
    warnings.push('The pit lane never leaves the track. Drag its middle nodes away from the road.');
  }
  for (const w of warnings) D.warnings.push(w);

  // Where the speed limit starts and ends. Left to itself: where the lane has come clear of the road.
  const L = path.length;
  let ca = -1, cb = -1;
  for (let i = 0; i < n; i++) if (sep[i] >= pw / 2 + 0.5) { if (ca < 0) ca = i; cb = i; }
  let limitIn = pit.limitIn != null ? pit.limitIn : (ca >= 0 ? path.s[ca] + 2 : 0);
  let limitOut = pit.limitOut != null ? L - pit.limitOut : (cb >= 0 ? path.s[cb] - 2 : L);
  limitIn = Math.max(0, Math.min(L, limitIn)); limitOut = Math.max(0, Math.min(L, limitOut));
  if (boxes.length) {                 // the boxes are always inside the limit
    limitIn = Math.min(limitIn, boxes[0].s - spacing / 2 - 1);
    limitOut = Math.max(limitOut, boxes[boxes.length - 1].s + spacing / 2 + 1);
  }
  if (limitOut - limitIn < 6) { const mid = (limitIn + limitOut) / 2; limitIn = Math.max(0, mid - 3); limitOut = Math.min(L, mid + 3); }

  return { path, n, sign, width: pw, apron, floor, garage, sep, mainS, boxes, spacing, entryS: first.s, exitS: last.s, limitIn, limitOut };
}

/**
 * Nodes for a new pit lane that runs beside the track from arc length sEntry to sExit
 * (in the direction of travel) on the chosen side.
 */
export function generatePitNodes(project, D, sEntry, sExit) {
  const main = D.path, L = main.length, pit = project.pit;
  const sign = pit.side === 'left' ? 1 : -1;
  let len = ((sExit - sEntry) % L + L) % L;
  if (len > 0.6 * L) { const t = sEntry; sEntry = sExit; sExit = t; len = L - len; }   // clicked the other way round
  if (len < 40) len = 40;
  const ramp = Math.max(20, Math.min(60, len * 0.28));
  const stops = [0, ramp * 0.5, ramp];
  const mid = len - 2 * ramp;
  const pieces = Math.max(1, Math.ceil(mid / 40));
  for (let k = 1; k <= pieces; k++) stops.push(ramp + mid * k / pieces);
  stops.push(len - ramp * 0.5, len);
  const nodes = [];
  for (const d of stops) {
    const s = sEntry + d;
    const q = pathAt(main, s);
    const half = sampleAt(main, D.half, s);
    const inside = Math.max(0, half - pit.width / 2 - 0.2);
    const outside = half + pit.gap + pit.width / 2;
    const w = smoothstep(0, ramp, d) * (1 - smoothstep(len - ramp, len, d));
    const off = sign * (inside + (outside - inside) * w);
    nodes.push({ x: q.x + q.nx * off, z: q.z + q.nz * off });
  }
  return nodes;
}
