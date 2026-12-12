// The racing line: the smoothest path round the lap that stays on the road. It is where rubber
// gets laid down, so the groove decals follow it. Found by sliding a chain of points sideways
// across the road until the path bends as little as possible (with a slight pull towards the
// shorter way round), first coarsely and then in finer steps.

import { pathAt, sampleAt, projectToPath } from './spline.js';

export const LINE_EDGE_CLEAR = 1.3;     // the centre of the line keeps this far from the road edges (m, plan view)
const SHORT_PULL = 1e-4;                // weight of "shorter" against "straighter", per square metre

/**
 * The line can be bent by hand: D.linePins are points it has to pass through (it is still made as
 * smooth as it can be either side of them), and D.lineClear replaces LINE_EDGE_CLEAR.
 * Worked out once per derived track.
 * @returns { off, k, pins }  per path sample: lateral offset of the line from the centreline in plan
 *                      view (+ = left), and the line's own curvature (1/m, unsigned); pins: for each
 *                      of D.linePins, { s, d } where it holds the line. Null for open tracks.
 */
export function racingLine(D) {
  if (!D.ok || !D.closed) return null;
  if (D._line) return D._line;
  const P = D.path, n = P.n, L = D.length;
  const clear = D.lineClear > 0 ? D.lineClear : LINE_EDGE_CLEAR;
  const pins = (D.linePins || []).map(p => { const pr = projectToPath(P, p.x, p.z); return { s: pr.s, d: pr.d }; });
  let prev = null;
  for (const [h, sweeps] of [[24, 400], [12, 200], [6, 120]]) {
    const m = Math.max(12, Math.round(L / h));
    const cx = new Float64Array(m), cz = new Float64Array(m), nx = new Float64Array(m), nz = new Float64Array(m);
    const lim = new Float64Array(m), d = new Float64Array(m), px = new Float64Array(m), pz = new Float64Array(m);
    const held = new Float64Array(m).fill(NaN);              // where a pin holds the line, its offset
    for (const p of pins) held[Math.round(p.s / L * m) % m] = p.d;
    for (let j = 0; j < m; j++) {
      const s = j * L / m, q = pathAt(P, s);
      cx[j] = q.x; cz[j] = q.z; nx[j] = q.nx; nz[j] = q.nz;
      lim[j] = Math.max(0, sampleAt(P, D.half, s) - clear);
      if (prev) {
        const f = j / m * prev.length, i = Math.floor(f) % prev.length, t = f - Math.floor(f);
        d[j] = prev[i] + (prev[(i + 1) % prev.length] - prev[i]) * t;
      }
      if (held[j] === held[j]) d[j] = held[j];
      d[j] = Math.max(-lim[j], Math.min(lim[j], d[j]));
      px[j] = cx[j] + nx[j] * d[j]; pz[j] = cz[j] + nz[j] * d[j];
    }
    const lam = SHORT_PULL * (L / m) * (L / m);
    const relax = j => {
      if (held[j] === held[j]) return;
      const a = (j - 1 + m) % m, a2 = (j - 2 + m) % m, b = (j + 1) % m, b2 = (j + 2) % m;
      // with p = c + n*d:  A = p[j-2] - 2p[j-1] + c,  B = p[j-1] + p[j+1] - 2c,  C = c - 2p[j+1] + p[j+2]
      const An = (px[a2] - 2 * px[a] + cx[j]) * nx[j] + (pz[a2] - 2 * pz[a] + cz[j]) * nz[j];
      const Bn = (px[a] + px[b] - 2 * cx[j]) * nx[j] + (pz[a] + pz[b] - 2 * cz[j]) * nz[j];
      const Cn = (cx[j] - 2 * px[b] + px[b2]) * nx[j] + (cz[j] - 2 * pz[b] + pz[b2]) * nz[j];
      const best = ((2 + lam) * Bn - An - Cn) / (6 + 2 * lam);
      let v = d[j] + 1.5 * (best - d[j]);                 // over-relaxed, then kept on the road
      if (v > lim[j]) v = lim[j]; else if (v < -lim[j]) v = -lim[j];
      d[j] = v; px[j] = cx[j] + nx[j] * v; pz[j] = cz[j] + nz[j] * v;
    };
    for (let it = 0; it < sweeps; it++) {
      if (it & 1) for (let j = m - 1; j >= 0; j--) relax(j); else for (let j = 0; j < m; j++) relax(j);
    }
    prev = d;
  }

  // Back onto the path samples: a smooth (Catmull-Rom) curve through the coarse offsets.
  const m = prev.length, off = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = (i * P.ds / L) * m, j = Math.floor(f), t = f - j;
    const p0 = prev[(j - 1 + m) % m], p1 = prev[j % m], p2 = prev[(j + 1) % m], p3 = prev[(j + 2) % m];
    const v = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
    const lim = Math.max(0, D.half[i] - clear);
    off[i] = Math.max(-lim, Math.min(lim, v));
  }

  // Curvature of the line itself, from points a few metres either side.
  const k = new Float64Array(n), w = Math.max(1, Math.round(4 / P.ds));
  const X = i => P.x[i] + P.nx[i] * off[i], Z = i => P.z[i] + P.nz[i] * off[i];
  for (let i = 0; i < n; i++) {
    const a = (i - w + n) % n, b = (i + w) % n;
    const ax = X(i) - X(a), az = Z(i) - Z(a), bx = X(b) - X(i), bz = Z(b) - Z(i);
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz), lc = Math.hypot(ax + bx, az + bz);
    k[i] = la > 1e-6 && lb > 1e-6 && lc > 1e-6 ? Math.abs(2 * (ax * bz - az * bx) / (la * lb * lc)) : 0;
  }
  D._line = { off, k, pins };
  return D._line;
}

/**
 * The line with what a car does on it, worked out once per derived track:
 * { line, speeds, lapTime (s), top, slowest (m/s) }, or null for open tracks.
 */
export function lineInfo(D) {
  const line = racingLine(D);
  if (!line) return null;
  if (!line.info) {
    const P = D.path, n = P.n, sp = lineSpeeds(D, line);
    let t = 0, top = 0, slowest = Infinity;
    for (let i = 0; i < n; i++) {
      const b = (i + 1) % n;
      const len = Math.hypot(P.x[b] + P.nx[b] * line.off[b] - P.x[i] - P.nx[i] * line.off[i], P.z[b] + P.nz[b] * line.off[b] - P.z[i] - P.nz[i] * line.off[i]);
      t += 2 * len / (sp.v[i] + sp.v[b]);
      top = Math.max(top, sp.v[i]); slowest = Math.min(slowest, sp.v[i]);
    }
    line.info = { line, speeds: sp, lapTime: t, top, slowest };
  }
  return line.info;
}

// A plain, quick road-going race car: enough to say where it brakes, corners and puts its power down.
export const G = 9.81;
export const A_LAT = 1.25 * G;       // cornering grip
export const A_BRAKE = 1.1 * G;      // braking
export const A_DRIVE = 0.55 * G;     // traction out of slow corners
export const POWER = 260;            // W per kg, limits acceleration at speed
export const V_TOP = 80;             // m/s

/**
 * Speed round the lap on the racing line, from the usual three passes: corner speed from curvature,
 * then walking backwards for braking and forwards for acceleration, sharing grip between turning
 * and braking / accelerating.
 * @returns { v, along, across }  per path sample: speed (m/s), acceleration along the line (m/s2,
 *                                negative = braking) and across it (m/s2, unsigned)
 */
export function lineSpeeds(D, line) {
  const n = D.path.n, ds = D.path.ds;
  // curvature eased over a few metres: one wobble in the line is not a corner
  const k = new Float64Array(n), w = Math.max(1, Math.round(5 / ds));
  for (let i = 0; i < n; i++) { let s = 0; for (let o = -w; o <= w; o++) s += line.k[((i + o) % n + n) % n]; k[i] = s / (2 * w + 1); }
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.min(V_TOP, Math.sqrt(A_LAT / Math.max(k[i], 1e-5)));
  // share of grip left over at sample i when passing it at speed u
  const spare = (i, u) => Math.sqrt(Math.max(0, 1 - Math.min(1, u * u * k[i] / A_LAT) ** 2));
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 2 * n - 1; j >= 0; j--) {
      const i = j % n, b = (i + 1) % n, lim = Math.sqrt(v[b] * v[b] + 2 * A_BRAKE * spare(i, v[b]) * ds);
      if (lim < v[i]) v[i] = lim;
    }
    for (let j = 0; j < 2 * n; j++) {
      const i = j % n, a = (i - 1 + n) % n;
      const lim = Math.sqrt(v[a] * v[a] + 2 * Math.min(A_DRIVE, POWER / Math.max(v[a], 5)) * spare(i, v[a]) * ds);
      if (lim < v[i]) v[i] = lim;
    }
  }
  const along = new Float64Array(n), across = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = (i + 1) % n;
    along[i] = (v[b] * v[b] - v[i] * v[i]) / (2 * ds);
    across[i] = v[i] * v[i] * k[i];
  }
  return { v, along, across };
}

/**
 * How much rubber lies on the racing line at each path sample, 0..1: most where cars brake, a good
 * deal through corners, some where they put the power down out of slow ones, little on the straights.
 */
export function rubberAmount(D, line, speeds = null) {
  const n = D.path.n, ds = D.path.ds, sp = speeds || lineSpeeds(D, line);
  let amt = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const brake = Math.min(1, Math.max(0, -sp.along[i]) / A_BRAKE);
    const corner = Math.min(1, sp.across[i] / A_LAT);
    const drive = Math.min(1, Math.max(0, sp.along[i]) / A_DRIVE) * Math.max(0, Math.min(1, 1.4 - sp.v[i] / 40));
    amt[i] = 0.13 + 0.87 * Math.max(Math.min(1, 1.35 * Math.pow(brake, 0.9)), 0.6 * corner, 0.36 * drive);
  }
  // ease the joins between zones over a few metres
  const w = Math.max(1, Math.round(4 / ds));
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let o = -w; o <= w; o++) s += amt[((i + o) % n + n) % n]; out[i] = s / (2 * w + 1); }
    amt = out;
  }
  return amt;
}
