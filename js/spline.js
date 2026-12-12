// Centreline maths: a centripetal Catmull-Rom spline through the nodes, resampled at a
// uniform arc-length step, plus overshoot-free (PCHIP) interpolation of per-node values.
//
// World axes used everywhere in the app: X right, Z down the screen, Y up (metres).
// For a direction of travel t = (tx, tz) the driver's LEFT is n = (tz, -tx).

const EPS = 1e-9;

function crPoint(p0, p1, p2, p3, u, out) {
  // Barry-Goldman evaluation with centripetal knots (alpha = 0.5): no cusps or loops.
  const d01 = Math.sqrt(Math.hypot(p1.x - p0.x, p1.z - p0.z)) || 1e-4;
  const d12 = Math.sqrt(Math.hypot(p2.x - p1.x, p2.z - p1.z)) || 1e-4;
  const d23 = Math.sqrt(Math.hypot(p3.x - p2.x, p3.z - p2.z)) || 1e-4;
  const t0 = 0, t1 = d01, t2 = t1 + d12, t3 = t2 + d23;
  const t = t1 + u * (t2 - t1);
  const a1x = ((t1 - t) * p0.x + (t - t0) * p1.x) / (t1 - t0), a1z = ((t1 - t) * p0.z + (t - t0) * p1.z) / (t1 - t0);
  const a2x = ((t2 - t) * p1.x + (t - t1) * p2.x) / (t2 - t1), a2z = ((t2 - t) * p1.z + (t - t1) * p2.z) / (t2 - t1);
  const a3x = ((t3 - t) * p2.x + (t - t2) * p3.x) / (t3 - t2), a3z = ((t3 - t) * p2.z + (t - t2) * p3.z) / (t3 - t2);
  const b1x = ((t2 - t) * a1x + (t - t0) * a2x) / (t2 - t0), b1z = ((t2 - t) * a1z + (t - t0) * a2z) / (t2 - t0);
  const b2x = ((t3 - t) * a2x + (t - t1) * a3x) / (t3 - t1), b2z = ((t3 - t) * a2z + (t - t1) * a3z) / (t3 - t1);
  out.x = ((t2 - t) * b1x + (t - t1) * b2x) / (t2 - t1);
  out.z = ((t2 - t) * b1z + (t - t1) * b2z) / (t2 - t1);
}

/**
 * Build a resampled path through `points` ([{x,z}]).
 * Closed paths have n samples at s = i * ds (sample n would be sample 0 again).
 * Open paths have n samples covering 0..length inclusive.
 */
export function buildPath(points, closed, step = 1.5) {
  const m = points.length;
  if (m < 2) return null;
  if (closed && m < 3) closed = false;
  const P = i => {
    if (closed) return points[((i % m) + m) % m];
    if (i < 0) return { x: 2 * points[0].x - points[1].x, z: 2 * points[0].z - points[1].z };
    if (i >= m) return { x: 2 * points[m - 1].x - points[m - 2].x, z: 2 * points[m - 1].z - points[m - 2].z };
    return points[i];
  };

  // 1. Fine polyline, remembering the arc length at which each node sits.
  const segs = closed ? m : m - 1;
  const fx = [], fz = [], fs = [];
  const nodeS = new Float64Array(m);
  const tmp = { x: 0, z: 0 };
  let acc = 0, lx = points[0].x, lz = points[0].z;
  fx.push(lx); fz.push(lz); fs.push(0);
  for (let i = 0; i < segs; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    nodeS[i] = acc;
    const chord = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const sub = Math.max(8, Math.min(4000, Math.ceil(chord / 0.25)));
    for (let k = 1; k <= sub; k++) {
      crPoint(p0, p1, p2, p3, k / sub, tmp);
      acc += Math.hypot(tmp.x - lx, tmp.z - lz);
      lx = tmp.x; lz = tmp.z;
      fx.push(lx); fz.push(lz); fs.push(acc);
    }
  }
  if (!closed) nodeS[m - 1] = acc;
  const length = acc;
  if (!(length > EPS)) return null;

  // 2. Resample at a uniform step.
  const cells = Math.max(closed ? 8 : 2, Math.round(length / step));
  const n = closed ? cells : cells + 1;
  const ds = length / cells;
  const x = new Float64Array(n), z = new Float64Array(n), s = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = Math.min(length, i * ds);
    while (j < fs.length - 2 && fs[j + 1] < target) j++;
    const span = fs[j + 1] - fs[j];
    const f = span > EPS ? (target - fs[j]) / span : 0;
    x[i] = fx[j] + (fx[j + 1] - fx[j]) * f;
    z[i] = fz[j] + (fz[j + 1] - fz[j]) * f;
    s[i] = target;
  }

  // 3. Tangents, left normals, signed curvature (positive = turning left).
  const tx = new Float64Array(n), tz = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const b = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    let dx = x[b] - x[a], dz = z[b] - z[a];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    tx[i] = dx; tz[i] = dz; nx[i] = dz; nz[i] = -dx;
  }
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const b = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const span = (b === a) ? 1 : (closed ? 2 * ds : (b - a) * ds);
    raw[i] = -(tx[a] * tz[b] - tz[a] * tx[b]) / span;
  }
  const k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let o = -2; o <= 2; o++) {
      let q = i + o;
      if (closed) q = (q + n) % n; else if (q < 0 || q >= n) continue;
      sum += raw[q]; cnt++;
    }
    k[i] = sum / cnt;
  }

  return { closed, n, ds, length, x, z, s, tx, tz, nx, nz, k, nodeS, nodeCount: m };
}

/** Position and frame at arc length `sAt` (wraps on closed paths, clamps on open ones). */
export function pathAt(path, sAt) {
  const { n, ds, length, closed } = path;
  let sv = sAt;
  if (closed) sv = ((sv % length) + length) % length; else sv = Math.max(0, Math.min(length, sv));
  let i = Math.floor(sv / ds);
  if (!closed && i >= n - 1) i = n - 2;
  if (closed && i >= n) i = n - 1;
  const f = Math.max(0, Math.min(1, sv / ds - i));
  const b = closed ? (i + 1) % n : i + 1;
  const lerp = (arr) => arr[i] + (arr[b] - arr[i]) * f;
  let tX = lerp(path.tx), tZ = lerp(path.tz);
  const l = Math.hypot(tX, tZ) || 1; tX /= l; tZ /= l;
  return { x: lerp(path.x), z: lerp(path.z), tx: tX, tz: tZ, nx: tZ, nz: -tX, s: sv, i, f, b };
}

/** Linear lookup of a per-sample array at arc length `sAt`. */
export function sampleAt(path, arr, sAt) {
  const { n, ds, length, closed } = path;
  let sv = sAt;
  if (closed) sv = ((sv % length) + length) % length; else sv = Math.max(0, Math.min(length, sv));
  let i = Math.floor(sv / ds);
  if (!closed && i >= n - 1) i = n - 2;
  if (closed && i >= n) i = n - 1;
  const f = Math.max(0, Math.min(1, sv / ds - i));
  const b = closed ? (i + 1) % n : i + 1;
  return arr[i] + (arr[b] - arr[i]) * f;
}

/** Nearest point on the path: arc length, signed lateral offset (+ = left) and distance. */
export function projectToPath(path, px, pz) {
  const { n, closed, x, z, ds } = path;
  const segs = closed ? n : n - 1;
  let best = Infinity, bi = 0, bf = 0;
  for (let i = 0; i < segs; i++) {
    const b = closed ? (i + 1) % n : i + 1;
    const ax = x[i], az = z[i], dx = x[b] - ax, dz = z[b] - az;
    const len2 = dx * dx + dz * dz;
    let f = len2 > EPS ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    const qx = ax + dx * f - px, qz = az + dz * f - pz;
    const d2 = qx * qx + qz * qz;
    if (d2 < best) { best = d2; bi = i; bf = f; }
  }
  const b = closed ? (bi + 1) % n : bi + 1;
  const qx = x[bi] + (x[b] - x[bi]) * bf, qz = z[bi] + (z[b] - z[bi]) * bf;
  let tX = path.tx[bi] + (path.tx[b] - path.tx[bi]) * bf, tZ = path.tz[bi] + (path.tz[b] - path.tz[bi]) * bf;
  const l = Math.hypot(tX, tZ) || 1; tX /= l; tZ /= l;
  const d = (px - qx) * tZ + (pz - qz) * -tX;
  return { s: (bi + bf) * ds, d, dist: Math.sqrt(best), x: qx, z: qz, tx: tX, tz: tZ, i: bi, f: bf };
}

/**
 * Interpolate one value per node onto every sample, without overshoot (monotone cubic).
 * `knots` are the arc lengths of the nodes (path.nodeS).
 */
export function interpolateNodes(path, values) {
  const { n, s, closed, length } = path;
  const knots = path.nodeS, m = values.length;
  const out = new Float64Array(n);
  if (m === 0) return out;
  if (m === 1) { out.fill(values[0]); return out; }

  // Interval i runs from knot i to knot i+1 (wrapping to knot 0 + length when closed).
  const cnt = closed ? m : m - 1;
  const h = new Float64Array(cnt), delta = new Float64Array(cnt);
  for (let i = 0; i < cnt; i++) {
    const i1 = (i + 1) % m;
    h[i] = Math.max(EPS, (i1 === 0 && closed ? knots[0] + length : knots[i1]) - knots[i]);
    delta[i] = (values[i1] - values[i]) / h[i];
  }
  const slope = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const hasPrev = closed || i > 0, hasNext = closed || i < m - 1;
    if (!hasPrev) { slope[i] = delta[0]; continue; }
    if (!hasNext) { slope[i] = delta[cnt - 1]; continue; }
    const ip = (i - 1 + cnt) % cnt, ic = i % cnt;
    const d0 = delta[ip], d1 = delta[ic];
    if (d0 * d1 <= 0) { slope[i] = 0; continue; }
    const w1 = 2 * h[ic] + h[ip], w2 = h[ic] + 2 * h[ip];
    slope[i] = (w1 + w2) / (w1 / d0 + w2 / d1);
  }
  let iv = 0;
  for (let q = 0; q < n; q++) {
    let sv = s[q];
    if (closed && sv < knots[0]) sv += length;       // before the first knot: belongs to the wrap interval
    if (!closed) sv = Math.max(knots[0], Math.min(knots[m - 1], sv));
    // find interval (knots are increasing; samples are increasing except for the wrap)
    if (closed && sv >= knots[0] + length) sv -= length;
    iv = 0;
    for (let i = cnt - 1; i >= 0; i--) { if (sv >= knots[i]) { iv = i; break; } }
    const i1 = (iv + 1) % m;
    const t = Math.max(0, Math.min(1, (sv - knots[iv]) / h[iv]));
    const t2 = t * t, t3 = t2 * t;
    out[q] = (2 * t3 - 3 * t2 + 1) * values[iv] + (t3 - 2 * t2 + t) * h[iv] * slope[iv]
           + (-2 * t3 + 3 * t2) * values[i1] + (t3 - t2) * h[iv] * slope[i1];
  }
  return out;
}

/** Twice the signed area in screen axes: positive = clockwise as seen in the editor. */
export function signedArea(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    a += p.x * q.z - q.x * p.z;
  }
  return a / 2;
}

export const smoothstep = (a, b, v) => {
  if (a === b) return v < a ? 0 : 1;
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
