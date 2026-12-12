// Generators for everything that follows the track: road, kerbs, painted lines, start line and
// grid, pit lane, grass verges and barriers. All output is in world space (X right, Y up, Z down-screen).

import { MeshBuilder, mulberry32 } from './mesh.js';
import { smoothstep, pathAt, sampleAt } from './spline.js';
import { roadPoint, headingAt } from './track.js';
import { getTexture, alphaAt, grooveV, grooveMarkU, GROOVE_BAND_U, GROOVE_MARKS, ROAD_TILE, GRASS_TILE, TINT_TILE } from './textures.js';
import { rubberAmount, lineSpeeds } from './line.js';
import { KERB_KEYS, KERB_PROFILE, SAUSAGE, profileHeight, kerbRange } from './kerbs.js';

const LIFT = 0.018;          // painted lines sit this far above the surface
const GROOVE_LIFT = 0.009;   // laid rubber sits under the paint
const WEAR_LIFT = 0.025;     // worn strip on the verge
const TINT_LIFT = 0.03;      // colour variation over the grass
const DUMMY_HEIGHT = 1.0;    // spawn / timing points sit this far above the surface
const CHUNK = 2400;          // triangles per mesh along a ribbon (keeps meshes local for culling)
const SUNK = 0.3;            // grass under painted ground is dropped this far

/** Runs of consecutive samples for which on(i) is true: [{ start, count, full }]. Wraps on closed paths. */
export function runsOf(n, closed, on) {
  const flags = new Uint8Array(n);
  let any = false, all = true;
  for (let i = 0; i < n; i++) { if (on(i)) { flags[i] = 1; any = true; } else all = false; }
  if (!any) return [];
  if (all) return [{ start: 0, count: n, full: closed }];
  let i0 = 0;
  if (closed) while (flags[i0]) i0++;
  const out = [];
  let start = -1;
  for (let k = 0; k <= n; k++) {
    const f = k < n ? flags[closed ? (i0 + k) % n : k] : 0;
    if (f && start < 0) start = k;
    if (!f && start >= 0) { out.push({ start: closed ? (i0 + start) % n : start, count: k - start, full: false }); start = -1; }
  }
  return out;
}

/** Point on the banked cross-section of sample i, q metres beyond the road edge on `side` (+1 left, -1 right). */
function edgePoint(D, i, side, q) {
  const P = D.path, d = side * (D.W[i] / 2 + q);
  return [P.x[i] + P.nx[i] * d * D.cosB[i], D.Y[i] + d * D.sinB[i], P.z[i] + P.nz[i] * d * D.cosB[i]];
}

// ---------------------------------------------------------------------------------------------- road

export function buildRoad(D) {
  const P = D.path, n = P.n, mb = new MeshBuilder();
  const rows = D.closed ? n + 1 : n;
  const tile = D.length / Math.max(1, Math.round(D.length / ROAD_TILE));
  const fr = [1, 0.5, 0, -0.5, -1];
  for (let r = 0; r < rows; r++) {
    const i = r % n, hw = D.W[i] / 2;
    for (let c = 0; c < 5; c++) {
      const d = hw * fr[c];
      mb.v(P.x[i] + P.nx[i] * d * D.cosB[i], D.Y[i] + d * D.sinB[i], P.z[i] + P.nz[i] * d * D.cosB[i], (hw - d) / ROAD_TILE, r * P.ds / tile);
    }
  }
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < 4; c++) { const a = r * 5 + c; mb.quadUp(a, a + 1, a + 6, a + 5); }
  return mb.build('1ROAD_main', 'asphalt', { physical: true, maxTris: CHUNK });
}

// ---------------------------------------------------------------------------------------------- rubber

const BAND_MIN = 1.4, BAND_GROW = 1.5;   // half width of the rubbered band: narrow on the straights, wide where cars brake
const MARK_ROWS = 32000;                 // most cross-sections all the single tyre marks may use together

/** Smooth, repeatable wobble in -1..1 along a distance (metres), for breaking up anything too even. */
function wobble(s, period, seed) {
  const f = s / period, i = Math.floor(f), t = f - i, u = t * t * (3 - 2 * t);
  const h = q => { let x = (q * 374761393 + seed * 668265263) | 0; x = (x ^ (x >>> 13)) * 1274126177 | 0; return ((x ^ (x >>> 16)) >>> 0) / 2147483647.5 - 1; };
  return h(i) + (h(i + 1) - h(i)) * u;
}

/**
 * Rubber on the racing line, in three layers that all lie on the road surface:
 *
 *  - "groove": one ribbon all the way round, whose texture coordinate v sets how much rubber shows at
 *    each point (rubberAmount: dark where cars brake and corner, faint on the straights);
 *  - "groove_marks": hundreds of single tyre marks laid over it, each a pair of narrow strips a car's
 *    width apart that starts, wanders a little off the line and fades out again, no two as dark;
 *  - "tyre_marks": the odd ones that leave the line: wheels locked under braking that slide straight
 *    on, and slides on the way out of corners.
 *
 * The first two use the material the game fades in as a session goes on (data\groove.ini lists
 * them by name, so the names matter); the last is old rubber that is always there.
 * Everything is worked out in plan view: dp = metres left of the centreline as seen from above.
 */
export function buildRubber(project, D, line) {
  const P = D.path, n = P.n, ds = P.ds;
  const clip = project.extras.lines ? 0.36 : 0.1;           // stop at the inside of the white edge line
  const room = i => (D.W[i] / 2 - clip) * D.cosB[i];
  const sp = lineSpeeds(D, line), amount = rubberAmount(D, line, sp);
  // extras.grooveAmount (per cent) turns all of it up or down: what is drawn is that share of the amount
  // worked out, so less rubber is both fainter and thinner. How wide and how many the marks are stays.
  const gain = Math.max(0, Math.min(1.5, (project.extras.grooveAmount ?? 100) / 100));
  const shown = amt => grooveV(Math.min(1, amt * gain));
  const put = (mb, i, dp, lift, u, v) => mb.v(P.x[i] + P.nx[i] * dp, D.Y[i] + dp * D.tanB[i] + lift, P.z[i] + P.nz[i] * dp, u, v);

  // the band
  const band = new MeshBuilder();
  const stride = Math.max(1, Math.ceil((n + 1) * 3 / 55000));
  for (const run of runsOf(n, true, i => room(i) > 0.3)) {
    const last = run.count - 1 + (run.full ? 1 : 0), list = [];
    for (let r = 0; r < last; r += stride) list.push(r);
    list.push(last);
    const first = band.count;
    for (const r of list) {
      const i = (run.start + r) % n, s = i * ds, c = line.off[i], lim = room(i);
      // patchy, never perfectly even: the amount drifts a little and the streaks wander sideways
      const amt = Math.max(0.06, Math.min(1, amount[i] + (0.07 + 0.08 * amount[i]) * (0.7 * wobble(s, 23, 1) + 0.3 * wobble(s, 5.5, 2))));
      const half = BAND_MIN + BAND_GROW * amt;
      const a = Math.min(c + half, lim), b = Math.max(c - half, -lim);
      const v = shown(amt), shift = 0.02 * wobble(s, 37, 3);
      for (const d of [a, (a + b) / 2, b]) {
        const across = Math.max(0, Math.min(1, 0.5 - (d - c) / (2 * half) + shift));
        put(band, i, d, GROOVE_LIFT, GROOVE_BAND_U[0] + (GROOVE_BAND_U[1] - GROOVE_BAND_U[0]) * across, v);
      }
    }
    for (let k = 0; k < list.length - 1; k++) for (let q = 0; q < 2; q++) { const o = first + k * 3 + q; band.quadUp(o, o + 1, o + 4, o + 3); }
  }

  // One tyre's mark: at(k) gives { i, dp, amt } for its k-th cross-section, or null where it stops.
  // It also stops wherever it would leave the road.
  const strip = (mb, count, at, width, variant, lift) => {
    const [u0, u1] = grooveMarkU(variant);
    let prev = -1;
    for (let k = 0; k < count; k++) {
      const q = at(k);
      if (!q || Math.abs(q.dp) + width / 2 > room(q.i)) { prev = -1; continue; }
      const v = shown(q.amt), a = put(mb, q.i, q.dp + width / 2, lift, u0, v);
      put(mb, q.i, q.dp - width / 2, lift, u1, v);
      if (prev >= 0) mb.quadUp(prev, prev + 1, a + 1, a);
      prev = a;
    }
  };

  const rand = mulberry32(4057 + n * 7 + Math.round(D.length));
  const gauss = () => (rand() + rand() + rand() - 1.5) * 2;

  // single passes of a car: more of them, longer and further off line where more rubber goes down
  const marks = new MeshBuilder();
  const site = Math.max(1, Math.round(6 / ds));
  const rate = i => 0.15 + 1.5 * Math.pow(amount[i], 1.2), reach = i => 0.45 + 0.8 * amount[i];
  let expect = 0;
  for (let i = 0; i < n; i += site) expect += rate(i) * 63 * reach(i) / ds * 1.8;
  const thin = Math.min(1, MARK_ROWS / Math.max(1, expect));
  for (let i0 = 0; i0 < n; i0 += site) {
    const want = rate(i0) * thin;
    let count = Math.floor(want) + (rand() < want - Math.floor(want) ? 1 : 0);
    while (count-- > 0) {
      const start = i0 + Math.floor(rand() * site);
      const rows = Math.max(6, Math.round((18 + rand() * 90) * reach(i0) / ds));
      const off0 = gauss() * (0.3 + 0.75 * amount[i0]), drift = (rand() - 0.5) * 0.03 * ds, seed = Math.floor(rand() * 1e6);
      const dark = 0.3 + 0.7 * rand(), width = 0.19 + rand() * 0.13, track = 1.45 + rand() * 0.25, variant = Math.floor(rand() * GROOVE_MARKS);
      for (const side of rand() < 0.2 ? [rand() < 0.5 ? 1 : -1] : [1, -1]) {
        strip(marks, rows, k => {
          const i = (start + k) % n, t = k / (rows - 1);
          const fade = smoothstep(0, 0.1, t) * (1 - smoothstep(0.75, 1, t));
          return { i, dp: line.off[i] + off0 + drift * k + 0.2 * wobble((start + k) * ds, 31, seed) + side * track / 2, amt: Math.min(1, dark * fade * (0.45 + 0.75 * amount[i])) };
        }, width, variant, GROOVE_LIFT + 0.001);
      }
    }
  }

  // lock-ups: straight on from somewhere in a braking zone, whatever the line does next
  const skid = new MeshBuilder();
  const X = i => P.x[i] + P.nx[i] * line.off[i], Z = i => P.z[i] + P.nz[i] * line.off[i];
  for (const run of runsOf(n, true, i => sp.along[i] < -6)) {
    if (run.count * ds < 12) continue;
    let count = 1 + Math.floor(rand() * 3);
    while (count-- > 0) {
      const i0 = (run.start + Math.floor((0.25 + 0.75 * rand()) * run.count)) % n, a = (i0 - 1 + n) % n, b = (i0 + 1) % n;
      let hx = X(b) - X(a), hz = Z(b) - Z(a);
      const hl = Math.hypot(hx, hz) || 1, turn = (rand() - 0.5) * 0.05, cs = Math.cos(turn), sn = Math.sin(turn);
      [hx, hz] = [(hx * cs - hz * sn) / hl, (hx * sn + hz * cs) / hl];
      const len = 14 + rand() * 34, dark = 0.5 + 0.5 * rand(), width = 0.16 + rand() * 0.08, lat0 = (rand() - 0.5) * 2.2;
      const variant = rand() < 0.5 ? 3 : 0, rows = Math.ceil(len / ds) + 3;
      for (const side of rand() < 0.55 ? [1, -1] : [rand() < 0.5 ? 1 : -1]) {
        const px0 = X(i0) + P.nx[i0] * (lat0 + side * 0.76), pz0 = Z(i0) + P.nz[i0] * (lat0 + side * 0.76);
        strip(skid, rows, k => {
          const i = (i0 + k) % n, den = hx * P.nz[i] - hz * P.nx[i];
          if (Math.abs(den) < 0.3) return null;                     // the road has turned too far across the mark
          const t = ((P.x[i] - px0) * P.nz[i] - (P.z[i] - pz0) * P.nx[i]) / den;
          if (t < -1 || t > len) return null;
          const f = Math.max(0, t) / len;
          return { i, dp: (px0 + hx * t - P.x[i]) * P.nx[i] + (pz0 + hz * t - P.z[i]) * P.nz[i], amt: dark * smoothstep(0, 0.06, f) * (1 - smoothstep(0.55, 1, f)) };
        }, width, variant, GROOVE_LIFT + 0.002);
      }
    }
  }
  // slides out of corners: a pair of marks swinging wide of the line
  for (const run of runsOf(n, true, i => sp.across[i] > 8.5 && sp.along[i] > 0.8)) {
    if (run.count * ds < 8 || rand() < 0.35) continue;
    const i0 = (run.start + Math.floor(rand() * run.count * 0.6)) % n, out = P.k[i0] > 0 ? -1 : 1;
    const len = 12 + rand() * 22, rows = Math.max(4, Math.ceil(len / ds)), swing = 0.8 + rand() * 1.6, dark = 0.45 + 0.5 * rand();
    const lat0 = (rand() - 0.5) * 1.2, width = 0.2 + rand() * 0.1;
    for (const side of [1, -1]) {
      strip(skid, rows, k => {
        const i = (i0 + k) % n, t = k / (rows - 1);
        return { i, dp: line.off[i] + lat0 + side * 0.76 + out * swing * t * t, amt: dark * smoothstep(0, 0.1, t) * (1 - smoothstep(0.6, 1, t)) };
      }, width, 1, GROOVE_LIFT + 0.002);
    }
  }

  return {
    meshes: [...band.build('groove', 'groove', { decal: true, alpha: true }), ...marks.build('groove_marks', 'groove', { decal: true, alpha: true, maxTris: 8000 })],
    skids: skid.build('tyre_marks', 'skid', { decal: true, alpha: true, maxTris: 8000 })
  };
}

export function buildEdgeLines(D) {
  const P = D.path, n = P.n, mb = new MeshBuilder();
  const rows = D.closed ? n + 1 : n;
  for (const side of [1, -1]) {
    const base = mb.count;
    for (let r = 0; r < rows; r++) {
      const i = r % n;
      const a = edgePoint(D, i, side, -0.20), b = edgePoint(D, i, side, -0.35);
      mb.v(a[0], a[1] + LIFT, a[2], 0, r); mb.v(b[0], b[1] + LIFT, b[2], 1, r);
    }
    for (let r = 0; r < rows - 1; r++) { const a = base + r * 2; mb.quadUp(a, a + 1, a + 3, a + 2); }
  }
  return mb.build('lines_edge', 'line', { decal: true, maxTris: CHUNK * 2 });
}

// ---------------------------------------------------------------------------------------------- kerbs

/**
 * The kerbs of the track.
 * @returns { L, R        kerb width on each side for every sample (0 = no kerb)
 *            relL, relR  how much of its full width and height the kerb has there (it tapers in at both ends)
 *            TL, TR      which kind it is there: an index into KERB_KEYS
 *            list }      the kerbs one by one: [{ side (1 left, -1 right), type, width, from, len (m round the lap), auto }]
 * A layout that keeps its kerbs by hand (project.kerbs is a list) gets exactly those, in that order.
 * Otherwise they come from the curvature (the inside of each corner, and the outside on the way
 * out), the nodes' own settings, and are left out where the pit lane joins the road.
 */
export function computeKerbs(project, D, pitField) {
  const P = D.path, n = P.n, ds = P.ds, ex = project.extras, closed = D.closed;
  const L = new Float64Array(n), R = new Float64Array(n);
  const out = { L, R, relL: new Float64Array(n), relR: new Float64Array(n), TL: new Uint8Array(n), TR: new Uint8Array(n), list: [] };
  if (!ex.kerbs) return out;
  /** Lay the listed kerbs onto the samples. Where two overlap, the wider one shows; of two as wide, the later one. */
  const lay = () => {
    for (const k of out.list) {
      const W = k.side > 0 ? L : R, rels = k.side > 0 ? out.relL : out.relR, T = k.side > 0 ? out.TL : out.TR;
      const i0 = Math.round(k.from / ds), count = Math.max(1, Math.round((k.from + k.len) / ds) - i0 + 1);
      const full = closed && count >= n, taper = Math.max(ds, Math.min(4, k.len / 3)), t = Math.max(0, KERB_KEYS.indexOf(k.type));
      for (let r = 0; r < Math.min(count, n); r++) {
        let i = i0 + r;
        if (closed) i %= n; else if (i >= n) break;
        const rel = full ? 1 : smoothstep(0, taper, (Math.min(r, count - 1 - r) + 1) * ds), w = k.width * rel;
        if (w >= W[i]) { W[i] = w; rels[i] = rel; T[i] = t; }
      }
    }
    return out;
  };
  if (project.kerbs) {
    for (const k of project.kerbs) { const r = kerbRange(D, k); out.list.push({ side: k.side === 'left' ? 1 : -1, type: k.type, width: k.width, from: r.from, len: r.len, auto: false }); }
    return lay();
  }
  const thr = 1 / ex.kerbRadius;
  const maskL = new Uint8Array(n), maskR = new Uint8Array(n);
  const mark = (mask, from, to) => {
    for (let k = from; k <= to; k++) {
      let i = k;
      if (closed) i = ((k % n) + n) % n; else if (k < 0 || k >= n) continue;
      mask[i] = 1;
    }
  };
  const nodes = project.track.nodes;
  const nodeIdx = Array.from(P.nodeS, sv => Math.min(n - 1, Math.round(sv / ds)));
  const handled = new Uint8Array(nodes.length);
  const pad = Math.round(10 / ds), e3 = Math.round(3 / ds);

  for (const sign of [1, -1]) {
    const found = runsOf(n, closed, i => (sign > 0 ? P.k[i] > thr : P.k[i] < -thr));
    // join pieces of the same corner that are separated by a short straight-ish gap
    const runs = [];
    for (const r of found) {
      const prev = runs[runs.length - 1];
      if (prev && !prev.full) {
        const gap = ((r.start - (prev.start + prev.count)) % n + n) % n;
        if (gap * ds < 10) { prev.count += gap + r.count; continue; }
      }
      runs.push({ ...r });
    }
    for (const run of runs) {
      if (run.count * ds < 6) continue;
      const a = run.start, b = run.start + run.count - 1;
      const modes = new Set();
      nodes.forEach((nd, j) => {
        const rel = closed ? ((nodeIdx[j] - (a - pad)) % n + n) % n : nodeIdx[j] - (a - pad);
        if (rel >= 0 && rel <= run.count - 1 + 2 * pad) { modes.add(nd.kerb); if (nd.kerb !== 'auto') handled[j] = 1; }
      });
      if (modes.has('off')) continue;
      const wantL = modes.has('left') || modes.has('both'), wantR = modes.has('right') || modes.has('both');
      if (wantL || wantR) {
        if (wantL) mark(maskL, a - e3, b + e3);
        if (wantR) mark(maskR, a - e3, b + e3);
      } else {
        const inside = sign > 0 ? maskL : maskR, outside = sign > 0 ? maskR : maskL;
        mark(inside, a - e3, b + e3);
        const exitLen = Math.max(12, Math.min(40, run.count * ds * 0.6));
        mark(outside, b - Math.round(5 / ds), b + Math.round(exitLen / ds));
      }
    }
  }
  // Nodes that ask for a kerb where there is no corner get a short one around them.
  nodes.forEach((nd, j) => {
    if (handled[j] || nd.kerb === 'auto' || nd.kerb === 'off') return;
    const w = Math.round(15 / ds);
    if (nd.kerb === 'left' || nd.kerb === 'both') mark(maskL, nodeIdx[j] - w, nodeIdx[j] + w);
    if (nd.kerb === 'right' || nd.kerb === 'both') mark(maskR, nodeIdx[j] - w, nodeIdx[j] + w);
  });
  // No kerb where the pit lane joins the road.
  if (D.pit && pitField) {
    const side = D.pit.sign, mask = side > 0 ? maskL : maskR, kw = ex.kerbWidth;
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      const p = edgePoint(D, i, side, kw / 2);
      if (pitField.dist(p[0], p[2]) < kw / 2 + 1.0) mask[i] = 0;
    }
  }
  for (const [side, mask] of [[1, maskL], [-1, maskR]]) {
    for (const run of runsOf(n, closed, i => mask[i] === 1)) {
      out.list.push({ side, type: ex.kerbType, width: ex.kerbWidth, from: run.start * ds, len: run.full ? D.length : (run.count - 1) * ds, auto: true });
    }
  }
  return lay();
}

/**
 * The kerbs as meshes, and as outlines for the 2D view.
 * Meshes: 1KERB_L / 1KERB_R (normal, raised, and the kerb under a sausage), 1PAINT_L / 1PAINT_R
 * (painted: flat, grips like the road), 1KERB_sausage_L / _R (the yellow humps).
 * @returns { meshes, overlay: [{ ...the kerb as in kerbs.list, index, inner: [x, z, ...], outer: [x, z, ...] }] }
 */
export function buildKerbs(D, kerbs) {
  const P = D.path, n = P.n, ds = P.ds, meshes = [];
  for (const [side, arr, rels, types, tag] of [[1, kerbs.L, kerbs.relL, kerbs.TL, 'L'], [-1, kerbs.R, kerbs.relR, kerbs.TR, 'R']]) {
    const solid = new MeshBuilder(), flat = new MeshBuilder(), hump = new MeshBuilder();
    KERB_KEYS.forEach((type, t) => {
      const prof = KERB_PROFILE[type], cols = prof.length, mb = type === 'painted' ? flat : solid;
      for (const run of runsOf(n, D.closed, i => arr[i] > 0.03 && types[i] === t)) {
        const rows = run.count + (run.full ? 1 : 0), base = mb.count;
        for (let r = 0; r < rows; r++) {
          const i = (run.start + r) % n, k = arr[i], rel = rels[i], v = (run.start + r) * ds / 4;
          for (const [u, h] of prof) { const p = edgePoint(D, i, side, k * u); mb.v(p[0], p[1] + h * rel, p[2], u, v); }
        }
        for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) { const a = base + r * cols + c; mb.quadUp(a, a + 1, a + cols + 1, a + cols); }
        if (type !== 'sausage') continue;
        // The hump: only where the kerb has (nearly) its full width, rising out of it over the last of the taper.
        const grow = r => smoothstep(0.72, 1, rels[(run.start + r) % n]);
        let prev = -1;
        for (let r = 0; r < rows; r++) {
          const here = grow(r) > 0 || (r > 0 && grow(r - 1) > 0) || (r + 1 < rows && grow(r + 1) > 0);
          if (!here) { prev = -1; continue; }
          const i = (run.start + r) % n, k = arr[i], rel = rels[i], g = grow(r), at = hump.count;
          const hw = Math.min(SAUSAGE.width, 0.5 * k), mid = k - SAUSAGE.inset - hw / 2, v = (run.start + r) * ds / 2;
          for (const [across, up] of [[-0.5, 0], [-0.28, 0.74], [0, 1], [0.28, 0.74], [0.5, 0]]) {
            const d = mid + across * hw, p = edgePoint(D, i, side, d);
            // its feet are a little way into the kerb, so no gap shows under it
            hump.v(p[0], p[1] + profileHeight(type, d / k) * rel + (up > 0 ? SAUSAGE.height * up * g : -0.006), p[2], across + 0.5, v);
          }
          if (prev >= 0) for (let c = 0; c < 4; c++) hump.quadUp(prev + c, prev + c + 1, at + c + 1, at + c);
          prev = at;
        }
      }
    });
    meshes.push(...solid.build(`1KERB_${tag}`, 'kerb', { physical: true, maxTris: CHUNK }));
    meshes.push(...flat.build(`1PAINT_${tag}`, 'kerb', { physical: true, maxTris: CHUNK }));
    meshes.push(...hump.build(`1KERB_sausage_${tag}`, 'sausage', { physical: true, maxTris: CHUNK }));
  }
  const overlay = kerbs.list.map((k, index) => {
    const arr = k.side > 0 ? kerbs.L : kerbs.R, inner = [], outer = [];
    const i0 = Math.round(k.from / ds), count = Math.max(1, Math.round((k.from + k.len) / ds) - i0 + 1);
    for (let r = 0; r < Math.min(count + (D.closed && count >= n ? 1 : 0), n + 1); r++) {
      let i = i0 + r;
      if (D.closed) i %= n; else if (i >= n) break;
      const e = edgePoint(D, i, k.side, 0), o = edgePoint(D, i, k.side, Math.max(arr[i], 0.03));
      inner.push(e[0], e[2]); outer.push(o[0], o[2]);
    }
    return { ...k, index, inner, outer };
  });
  return { meshes, overlay };
}

/** Outer edge of everything paved on each side of the main track (road edge, or kerb where there is one). */
export function mainEdges(D, kerbs) {
  const P = D.path, n = P.n;
  const outer = KERB_KEYS.map(type => profileHeight(type, 1));          // how high the back of each kind of kerb stands
  const make = (side, arr, rels, types) => {
    const e = { n, closed: D.closed, x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n),
      ox: new Float64Array(n), oz: new Float64Array(n), ext: new Float64Array(n) };
    for (let i = 0; i < n; i++) {
      const k = arr[i], p = edgePoint(D, i, side, k);
      e.x[i] = p[0]; e.y[i] = p[1] + (k > 0.03 ? outer[types[i]] * rels[i] : 0); e.z[i] = p[2];
      e.ox[i] = side * P.nx[i]; e.oz[i] = side * P.nz[i];
      e.ext[i] = (D.W[i] / 2 + k) * D.cosB[i];
    }
    return e;
  };
  return { L: make(1, kerbs.L, kerbs.relL, kerbs.TL), R: make(-1, kerbs.R, kerbs.relR, kerbs.TR) };
}

// ---------------------------------------------------------------------------------------------- start line, grid, timing

export function buildStart(project, D) {
  const P = D.path, st = project.start, s0 = D.startS, L = D.length;
  const meshes = [], dummies = [], grid = [];
  const level = (name, s, d) => {
    const p = roadPoint(D, s, d, DUMMY_HEIGHT), h = headingAt(D, s);
    dummies.push({ name, pos: p, fwd: h.fwd, left: h.left });
    return { p, h };
  };

  // chequered strip across the road
  const mb = new MeshBuilder();
  const cols = 9;
  for (let r = 0; r < 3; r++) {
    const s = s0 - 0.5 + r * 0.5, w = sampleAt(P, D.W, s);
    for (let c = 0; c < cols; c++) {
      const d = w / 2 - w * c / (cols - 1);
      const p = roadPoint(D, s, d, LIFT + 0.005);
      mb.v(p[0], p[1], p[2], (w / 2 - d), r * 0.5);
    }
  }
  for (let r = 0; r < 2; r++) for (let c = 0; c < cols - 1; c++) { const a = r * cols + c; mb.quadUp(a, a + 1, a + cols + 1, a + cols); }
  meshes.push(...mb.build('start_line', 'start', { decal: true }));

  // grid slots: staggered, one every `spacing` metres behind the line, following the road
  const marks = new MeshBuilder();
  const strip = (sa, sb, da, db) => {
    const q = [roadPoint(D, sa, da, LIFT), roadPoint(D, sa, db, LIFT), roadPoint(D, sb, db, LIFT), roadPoint(D, sb, da, LIFT)];
    const ids = q.map((p, k) => marks.v(p[0], p[1], p[2], k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0));
    marks.quadUp(ids[0], ids[1], ids[2], ids[3]);
  };
  const poleSide = st.pole === 'left' ? 1 : -1;
  for (let j = 0; j < st.slots; j++) {
    const s = s0 - 6 - j * st.spacing;
    const d = poleSide * (j % 2 === 0 ? 1 : -1) * sampleAt(P, D.W, s) * 0.22;
    const { p, h } = level(`AC_START_${j}`, s, d);
    grid.push({ x: p[0], z: p[2], tx: h.fwd[0], tz: h.fwd[2] });
    strip(s + 2.7, s + 2.85, d - 1.3, d + 1.3);
    strip(s + 1.4, s + 2.7, d - 1.3, d - 1.18);
    strip(s + 1.4, s + 2.7, d + 1.18, d + 1.3);
  }
  meshes.push(...marks.build('grid_marks', 'line', { decal: true }));

  level('AC_HOTLAP_START_0', s0 - Math.min(250, 0.3 * L), 0);
  const gate = (idx, s) => {
    const w = sampleAt(P, D.W, s) / 2 + 2;
    level(`AC_TIME_${idx}_L`, s, w);
    level(`AC_TIME_${idx}_R`, s, -w);
  };
  gate(0, s0);
  gate(1, s0 + L / 2);
  return { meshes, dummies, grid };
}

// ---------------------------------------------------------------------------------------------- pit lane

/**
 * Paved half-widths of the pit ribbon to its own left / right. The apron (the boxes) and, beyond it, the
 * floor the garages stand on are on the side away from the track; `floor: false` leaves the floor out.
 */
export function pitExtents(pit, floor = true) {
  const n = pit.n, extL = new Float64Array(n), extR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const out = pit.apron[i] + (floor ? pit.floor[i] : 0);
    extL[i] = pit.width / 2 + (pit.sign > 0 ? out : 0);
    extR[i] = pit.width / 2 + (pit.sign < 0 ? out : 0);
  }
  return { extL, extR };
}

export function buildPit(project, D, ctx) {
  const pit = D.pit, pp = pit.path, n = pit.n, sg = pit.sign, pw = pit.width, P = D.path;
  const { fieldMain, base, edges } = ctx;
  const COLS = 5;
  const vx = new Float64Array(n * COLS), vy = new Float64Array(n * COLS), vz = new Float64Array(n * COLS);
  const snapped = new Uint8Array(n * COLS);
  const colQ = i => [-sg * pw / 2, 0, sg * pw / 2, sg * (pw / 2 + pit.apron[i]), sg * (pw / 2 + pit.apron[i] + pit.floor[i])];
  const lerpM = (arr, q) => arr[q.i] + (arr[q.b] - arr[q.i]) * q.f;

  for (let i = 0; i < n; i++) {
    const qs = colQ(i);
    for (let c = 0; c < COLS; c++) {
      const px = pp.x[i] + pp.nx[i] * qs[c], pz = pp.z[i] + pp.nz[i] * qs[c];
      const q = fieldMain.query(px, pz);
      const o = i * COLS + c;
      if (q && q.e < 0.02) {
        // On the road: tuck the vertex just inside (and a hair under) the road edge so the two surfaces join cleanly.
        const sd = q.d >= 0 ? 1 : -1, ext = lerpM(sd > 0 ? edges.L.ext : edges.R.ext, q);
        const lat = sd * Math.max(0, ext - 0.15);
        let nxm = lerpM(P.nx, q), nzm = lerpM(P.nz, q);
        const l = Math.hypot(nxm, nzm) || 1; nxm /= l; nzm /= l;
        const half = lerpM(D.half, q);
        vx[o] = q.x + nxm * lat; vz[o] = q.z + nzm * lat;
        vy[o] = lerpM(D.Y, q) + Math.max(-half, Math.min(half, lat)) * lerpM(D.tanB, q) - 0.008;
        snapped[o] = 1;
      } else {
        let y = base.eval(px, pz);
        if (q) {
          const sd = q.d >= 0 ? 1 : -1;
          const edgeH = lerpM(D.Y, q) + sd * lerpM(D.half, q) * lerpM(D.tanB, q);
          y = edgeH + (y - edgeH) * smoothstep(10, 30, q.e);
        }
        vx[o] = px; vy[o] = y; vz[o] = pz;
      }
    }
  }

  // Three stretches of the same paving: ordinary road up to the speed-limit line, the limited lane
  // (the surface the game reads as "in the pits"), and ordinary road again after the second line.
  const rowIn = Math.max(0, Math.min(n - 2, Math.round(pit.limitIn / pp.ds))), rowOut = Math.max(rowIn + 1, Math.min(n - 1, Math.round(pit.limitOut / pp.ds)));
  const parts = [['1ROAD_pit_in', new MeshBuilder(), new Map()], ['1PITLANE', new MeshBuilder(), new Map()], ['1ROAD_pit_out', new MeshBuilder(), new Map()]];
  const vert = (part, o) => {
    let id = part[2].get(o);
    if (id === undefined) { const i = Math.floor(o / COLS), c = o - i * COLS; id = part[1].v(vx[o], vy[o], vz[o], colQ(i)[c] / 4 + 8, pp.s[i] / 4); part[2].set(o, id); }
    return id;
  };
  for (let i = 0; i < n - 1; i++) for (let c = 0; c < COLS - 1; c++) {
    const a = i * COLS + c, b = a + 1, d = a + COLS, e = d + 1;
    if (snapped[a] && snapped[b] && snapped[d] && snapped[e]) continue;
    const part = parts[i < rowIn ? 0 : i < rowOut ? 1 : 2];
    part[1].quadUp(vert(part, a), vert(part, b), vert(part, e), vert(part, d));
  }
  const meshes = [];
  for (const [name, mb] of parts) meshes.push(...mb.build(name, 'pit', { physical: true, maxTris: CHUNK }));

  // Surface lookup at lateral offset q (pit frame, + = left) on row i, and at any arc length.
  const surfRow = (i, q) => {
    const qs = colQ(i), t = q * sg;                         // t grows towards the apron side
    const ts = [-pw / 2, 0, pw / 2, pw / 2 + pit.apron[i], pw / 2 + pit.apron[i] + pit.floor[i]];
    let c = 0;
    while (c < COLS - 2 && t > ts[c + 1]) c++;
    const span = ts[c + 1] - ts[c];
    const f = span > 1e-6 ? Math.max(0, Math.min(1, (t - ts[c]) / span)) : 0;
    const a = i * COLS + c, b = a + 1;
    return [vx[a] + (vx[b] - vx[a]) * f, vy[a] + (vy[b] - vy[a]) * f, vz[a] + (vz[b] - vz[a]) * f];
  };
  const surfAt = (s, q, lift = 0) => {
    const fi = Math.max(0, Math.min(n - 1.001, s / pp.ds)), i = Math.floor(fi), f = fi - i;
    const a = surfRow(i, q), b = surfRow(Math.min(n - 1, i + 1), q);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + lift, a[2] + (b[2] - a[2]) * f];
  };

  // Painted lines: lane edge towards the track, and the line between lane and boxes.
  const lines = new MeshBuilder();
  const lineRun = (run, qa, qb) => {
    const first = lines.count;
    for (let r = 0; r < run.count; r++) {
      const i = run.start + r, a = surfRow(i, qa), b = surfRow(i, qb);
      lines.v(a[0], a[1] + LIFT, a[2], 0, r); lines.v(b[0], b[1] + LIFT, b[2], 1, r);
    }
    for (let r = 0; r < run.count - 1; r++) { const a = first + r * 2; lines.quadUp(a, a + 1, a + 3, a + 2); }
  };
  if (project.extras.lines) {
    for (const run of runsOf(n, false, i => !snapped[i * COLS] && pit.sep[i] >= pw / 2 + 0.3)) lineRun(run, -sg * (pw / 2 - 0.18), -sg * (pw / 2 - 0.30));
    for (const run of runsOf(n, false, i => pit.apron[i] > 0.6)) lineRun(run, sg * (pw / 2 - 0.06), sg * (pw / 2 + 0.06));
  }
  // Pit boxes: a line across the apron between neighbouring boxes, and one spawn point per box.
  const dummies = [], boxes = [];
  const cross = s => {
    const ap = sampleAt(pp, pit.apron, s);
    if (ap < 0.6) return;
    const q = [surfAt(s - 0.06, sg * pw / 2, LIFT), surfAt(s - 0.06, sg * (pw / 2 + ap), LIFT), surfAt(s + 0.06, sg * (pw / 2 + ap), LIFT), surfAt(s + 0.06, sg * pw / 2, LIFT)];
    const ids = q.map((p, k) => lines.v(p[0], p[1], p[2], k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0));
    lines.quadUp(ids[0], ids[1], ids[2], ids[3]);
  };
  pit.boxes.forEach((bx, j) => {
    const ap = sampleAt(pp, pit.apron, bx.s);
    const lat = sg * (pw / 2 + ap - Math.max(1.3, ap / 2));
    const p = surfAt(bx.s, lat, DUMMY_HEIGHT);
    dummies.push({ name: `AC_PIT_${j}`, pos: p, fwd: [bx.tx, 0, bx.tz], left: [bx.tz, 0, -bx.tx] });
    boxes.push({ x: p[0], z: p[2], tx: bx.tx, tz: bx.tz });
    cross(bx.s - pit.spacing / 2);
    if (j === pit.boxes.length - 1) cross(bx.s + pit.spacing / 2);
  });
  // The two speed-limit lines, painted across the lane.
  if (project.extras.lines) {
    for (const s of [pp.s[rowIn], pp.s[rowOut]]) {
      const a = -sg * (pw / 2 - 0.12), b = sg * (pw / 2 - 0.12);
      const q = [surfAt(s - 0.13, a, LIFT), surfAt(s - 0.13, b, LIFT), surfAt(s + 0.13, b, LIFT), surfAt(s + 0.13, a, LIFT)];
      const ids = q.map((p, k) => lines.v(p[0], p[1], p[2], k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0));
      lines.quadUp(ids[0], ids[1], ids[2], ids[3]);
    }
  }
  meshes.push(...lines.build('lines_pit', 'line', { decal: true }));

  // Paved edges of the pit ribbon, for verges and walls.
  const edge = (col, dir) => {
    const e = { n, closed: false, x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n),
      ox: new Float64Array(n), oz: new Float64Array(n), skip: new Uint8Array(n) };
    for (let i = 0; i < n; i++) {
      const o = i * COLS + col;
      e.x[i] = vx[o]; e.y[i] = vy[o]; e.z[i] = vz[o];
      e.ox[i] = dir * pp.nx[i]; e.oz[i] = dir * pp.nz[i];
      e.skip[i] = snapped[o];
    }
    return e;
  };
  return { meshes, dummies, boxes, inner: edge(0, -sg), outer: edge(COLS - 1, sg), surfAt, limits: [pp.s[rowIn], pp.s[rowOut]] };
}

// ---------------------------------------------------------------------------------------------- verges

/**
 * Grass strip running outward from a paved edge. Its width is cut back wherever another paved
 * surface (or the far side of a tight corner) is closer than the full width, so verges from
 * neighbouring edges meet in the middle instead of overlapping. Full-width verges end buried
 * just under the terrain. `other` is the paved field of any other ribbon (the pit lane, for the
 * track's edges): where that ribbon lies over the edge itself, the verge carries on a few
 * centimetres lower, underneath it, so there is neither a hole nor grass level with the paving.
 */
export function buildVerge(mb, edge, V, field, base, other = null, sink = null) {
  const n = edge.n, raw = new Float64Array(n), w = new Float64Array(n), under = new Float64Array(n), sunk = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (edge.skip && edge.skip[i]) continue;
    if (other && other.dist(edge.x[i], edge.z[i]) < 0.02) under[i] = 0.05;
    const ok = v => field.dist(edge.x[i] + edge.ox[i] * v, edge.z[i] + edge.oz[i] * v) >= v * 0.97 - 0.08;
    if (ok(V)) { raw[i] = V; continue; }
    let lo = 0, hi = V;
    for (let it = 0; it < 12; it++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    raw[i] = lo;
  }
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let o = -2; o <= 2; o++) {
      let q = i + o;
      if (edge.closed) q = (q + n) % n; else if (q < 0 || q >= n) continue;
      sum += raw[q]; cnt++;
    }
    w[i] = Math.min(raw[i], sum / cnt);
  }
  const rows = edge.closed ? n + 1 : n, first = mb.count, mid = new Float64Array(n);
  for (let r = 0; r < rows; r++) {
    // The far end always finishes a little low: under the terrain when the verge is full width, and a few
    // centimetres under whatever cut it short otherwise, so grass never lies level with paving it touches.
    const i = r % n, v = w[i] < 0.05 ? 0 : w[i], bury = 0.3 * smoothstep(0.6 * V, 0.95 * V, v) + 0.05 * smoothstep(0, 1, v);
    for (let c = 0; c < 3; c++) {
      const f = c / 2, px = edge.x[i] + edge.ox[i] * v * f, pz = edge.z[i] + edge.oz[i] * v * f;
      // a zero-width row collapses onto the edge point, so its triangles vanish instead of standing on end
      let y = ((c === 0 || v === 0) ? edge.y[i] : edge.y[i] + (base.eval(px, pz) - edge.y[i]) * f - bury * smoothstep(0.5, 1, f)) - under[i];
      // painted ground (runoff, gravel) lies where the grass would be: the grass drops out of its way
      // (more the further inside its outline, so that the edge of the paint comes out as a clean line)
      const deep = sink ? sink.depth(px, pz) : 0;
      if (deep > 0) { y -= SUNK * smoothstep(0, 1.2, deep); if (c < 2) sunk[i] = 1; }
      if (c === 1) mid[i] = y;
      mb.v(px, y, pz, px / GRASS_TILE, pz / GRASS_TILE);
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    if (w[r % n] < 0.15 && w[(r + 1) % n] < 0.15) continue;
    for (let c = 0; c < 2; c++) { const a = first + r * 3 + c; mb.quadUp(a, a + 1, a + 4, a + 3); }
  }
  return { w, mid, under, sunk };
}

/**
 * The worn, dry strip where the grass meets the track: a decal lying on the first metre of a verge.
 * `verge` is what buildVerge returned for the same edge.
 */
export function buildWear(mb, edge, verge, ds, length) {
  const n = edge.n, WIDTH = 1.3, vScale = Math.max(1, Math.round(length / 7)) / length;
  for (const run of runsOf(n, edge.closed, i => verge.w[i] > 0.9 && !verge.under[i] && !verge.sunk[i])) {
    const rows = run.count + (run.full ? 1 : 0), first = mb.count;
    for (let r = 0; r < rows; r++) {
      const i = (run.start + r) % n, half = verge.w[i] / 2;
      const ends = run.full ? 1 : smoothstep(0, 4, Math.min(r, rows - 1 - r));
      const q = Math.min(WIDTH, half * 0.9) * ends, v = (run.start + r) * ds * vScale;
      const y = edge.y[i] + (verge.mid[i] - edge.y[i]) * (q / half);
      mb.v(edge.x[i], edge.y[i] + WEAR_LIFT, edge.z[i], 0, v);
      mb.v(edge.x[i] + edge.ox[i] * q, y + WEAR_LIFT, edge.z[i] + edge.oz[i] * q, 1, v);
    }
    for (let r = 0; r < rows - 1; r++) { const a = first + r * 2; mb.quadUp(a, a + 1, a + 3, a + 2); }
  }
}

/**
 * Large-scale colour variation for grass: a copy of a grass mesh lifted a few centimetres and
 * mapped with the tint texture. Triangles the tint leaves clear are left out, and so are those with
 * a corner where skip(x, z) is true.
 */
export function tintOverlay(name, src, skip = null) {
  const tint = getTexture('tint'), p = src.pos;
  const a = v => alphaAt(tint, p[v * 3] / TINT_TILE, p[v * 3 + 2] / TINT_TILE);
  const map = new Map(), pos = [], nrm = [], uv = [], idx = [];
  for (let t = 0; t < src.idx.length; t += 3) {
    const i0 = src.idx[t], i1 = src.idx[t + 1], i2 = src.idx[t + 2];
    const cx = (p[i0 * 3] + p[i1 * 3] + p[i2 * 3]) / 3, cz = (p[i0 * 3 + 2] + p[i1 * 3 + 2] + p[i2 * 3 + 2]) / 3;
    if (Math.max(a(i0), a(i1), a(i2), alphaAt(tint, cx / TINT_TILE, cz / TINT_TILE)) < 0.03) continue;
    // none over painted ground (runoff, gravel), which lies barely higher than the tint does
    if (skip && (skip(p[i0 * 3], p[i0 * 3 + 2]) || skip(p[i1 * 3], p[i1 * 3 + 2]) || skip(p[i2 * 3], p[i2 * 3 + 2]))) continue;
    for (const o of [i0, i1, i2]) {
      let q = map.get(o);
      if (q === undefined) {
        q = pos.length / 3; map.set(o, q);
        pos.push(p[o * 3], p[o * 3 + 1] + TINT_LIFT, p[o * 3 + 2]);
        nrm.push(src.nrm[o * 3], src.nrm[o * 3 + 1], src.nrm[o * 3 + 2]);
        uv.push(p[o * 3] / TINT_TILE, p[o * 3 + 2] / TINT_TILE);
      }
      idx.push(q);
    }
  }
  if (!idx.length) return null;
  return { name, mat: 'tint', physical: false, shadows: false, decal: true, ref: false, alpha: true, collision: false,
    pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(idx) };
}

// ---------------------------------------------------------------------------------------------- barriers

/** A free-standing wall along a polyline of { x, z, base, top }. */
export function wallRun(mb, pts, thick, loop = false) {
  const m = pts.length;
  if (m < 2) return;
  const h = thick / 2;
  const nrm = pts.map((p, j) => {
    const a = pts[loop ? (j - 1 + m) % m : Math.max(0, j - 1)], b = pts[loop ? (j + 1) % m : Math.min(m - 1, j + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    return { tx: dx / l, tz: dz / l, nx: dz / l, nz: -dx / l };
  });
  const count = loop ? m + 1 : m;
  const A = [], B = [], T = [];
  let u = 0;
  for (let k = 0; k < count; k++) {
    const j = k % m, p = pts[j], q = nrm[j];
    if (k > 0) { const pr = pts[(k - 1) % m]; u += Math.hypot(p.x - pr.x, p.z - pr.z) / 2; }
    const lx = p.x + q.nx * h, lz = p.z + q.nz * h, rx = p.x - q.nx * h, rz = p.z - q.nz * h;
    const hv = (p.top - p.base) / 2;
    A.push(mb.v(lx, p.base, lz, u, hv), mb.v(lx, p.top, lz, u, 0));
    B.push(mb.v(rx, p.base, rz, u, hv), mb.v(rx, p.top, rz, u, 0));
    T.push(mb.v(lx, p.top, lz, u, 0), mb.v(rx, p.top, rz, u, 0.15));
  }
  for (let k = 0; k < count - 1; k++) {
    const q = nrm[k % m], o = k * 2;
    mb.quadFacing(A[o], A[o + 2], A[o + 3], A[o + 1], q.nx, 0, q.nz);
    mb.quadFacing(B[o], B[o + 2], B[o + 3], B[o + 1], -q.nx, 0, -q.nz);
    mb.quadFacing(T[o], T[o + 2], T[o + 3], T[o + 1], 0, 1, 0);
  }
  if (!loop) {
    for (const [j, dir] of [[0, -1], [m - 1, 1]]) {
      const p = pts[j], q = nrm[j];
      const lx = p.x + q.nx * h, lz = p.z + q.nz * h, rx = p.x - q.nx * h, rz = p.z - q.nz * h;
      const ids = [mb.v(lx, p.base, lz, 0, 1), mb.v(rx, p.base, rz, 0.15, 1), mb.v(rx, p.top, rz, 0.15, 0), mb.v(lx, p.top, lz, 0, 0)];
      mb.quadFacing(ids[0], ids[1], ids[2], ids[3], q.tx * dir, 0, q.tz * dir);
    }
  }
}

// Armco: corrugated steel W-beams bolted to posts. One beam is 0.31 m tall; taller barriers stack more of them.
const RAIL_H = 0.31, RAIL_GAP = 0.03, RAIL_FOOT = 0.11, RAIL_MAX = 5;
export const HIT_MIN = 1.1;          // what cars hit is never lower than this, however low the rail looks
const RAIL_STEP = 2;          // metres between cross-sections; a 4 m panel is two of them, with a post at each joint
const MOUNT = 0.03;           // the back of the beams sits this far in front of the barrier line
// The beam's section, bottom to top: [height, how far it stands proud of the posts]
const PROFILE = [[0, 0], [0.032, 0.072], [0.092, 0.072], [0.155, 0.024], [0.218, 0.072], [0.278, 0.072], [0.31, 0]];

/** How many full-size beams fit under a barrier whose top is H above the ground (1 to 5). */
export const armcoRails = H => Math.max(1, Math.min(RAIL_MAX, Math.floor((H - RAIL_FOOT + RAIL_GAP) / (RAIL_H + RAIL_GAP) + 1e-6)));
/** Where the top of the barrier ends up: the height asked for, or the lowest one beam on its posts can be. */
export const armcoTop = H => Math.max(H, RAIL_FOOT + RAIL_H);
/** Height of the underside of the lowest beam: the stack hangs from the top, so the top is exactly the height set. */
export const armcoFoot = H => { const rails = armcoRails(H); return armcoTop(H) - rails * RAIL_H - (rails - 1) * RAIL_GAP; };

/** Evenly spaced cross-sections along a run of { x, z, g, fx, fz } (g = ground height, f = unit vector towards the track). */
export function resampleRun(pts, loop, step) {
  const m = pts.length, cum = [0];
  for (let k = 1; k < m; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
  const total = cum[m - 1] + (loop ? Math.hypot(pts[0].x - pts[m - 1].x, pts[0].z - pts[m - 1].z) : 0);
  if (total < 0.2) return [];
  const segs = Math.max(2, 2 * Math.round(total / (2 * step))), count = loop ? segs : segs + 1;
  const out = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = total * k / segs;
    while (j < m - 1 && cum[j + 1] < s) j++;
    const a = pts[j], b = pts[j + 1 < m ? j + 1 : (loop ? 0 : j)];
    const end = j + 1 < m ? cum[j + 1] : total, f = end > cum[j] ? Math.max(0, Math.min(1, (s - cum[j]) / (end - cum[j]))) : 0;
    out.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, g: a.g + (b.g - a.g) * f, fx: a.fx + (b.fx - a.fx) * f, fz: a.fz + (b.fz - a.fz) * f });
  }
  // square each cross-section to the run itself, facing the side the original points faced
  const n = out.length, face = out.map((p, k) => {
    const a = out[loop ? (k - 1 + n) % n : Math.max(0, k - 1)], b = out[loop ? (k + 1) % n : Math.min(n - 1, k + 1)];
    const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz) || 1;
    const sign = (tz * p.fx - tx * p.fz) >= 0 ? 1 : -1;
    return [sign * tz / l, -sign * tx / l];
  });
  out.forEach((p, k) => { p.fx = face[k][0]; p.fz = face[k][1]; });
  return out;
}

/** Visible guard rail along a run, its top `H` above the ground: stacked beams with a flat back, and a post under every panel joint. */
export function armcoRun(mb, pts, loop, H) {
  const rows = resampleRun(pts, loop, RAIL_STEP), m = rows.length;
  if (m < 2) return;
  const PL = PROFILE.length, arc = [0];
  for (let q = 1; q < PL; q++) arc.push(arc[q - 1] + Math.hypot(PROFILE[q][0] - PROFILE[q - 1][0], PROFILE[q][1] - PROFILE[q - 1][1]));
  const rails = armcoRails(H), top = armcoTop(H), foot = armcoFoot(H);
  const count = loop ? m + 1 : m, per = rails * (PL + 2), first = mb.count;
  for (let k = 0; k < count; k++) {
    const p = rows[k % m], u = k / 2;                        // one texture repeat per panel
    for (let j = 0; j < rails; j++) {
      const y0 = p.g + foot + j * (RAIL_H + RAIL_GAP);
      for (let q = 0; q < PL; q++) {
        const off = MOUNT + PROFILE[q][1];
        mb.v(p.x + p.fx * off, y0 + PROFILE[q][0], p.z + p.fz * off, u, 0.72 - 0.69 * arc[q] / arc[PL - 1]);
      }
    }
    for (let j = 0; j < rails; j++) {
      const y0 = p.g + foot + j * (RAIL_H + RAIL_GAP), off = MOUNT - 0.002;
      mb.v(p.x + p.fx * off, y0, p.z + p.fz * off, u, 0.72);
      mb.v(p.x + p.fx * off, y0 + RAIL_H, p.z + p.fz * off, u, 0.03);
    }
  }
  for (let k = 0; k < count - 1; k++) {
    const p = rows[k % m], a = first + k * per, b = a + per;
    for (let j = 0; j < rails; j++) {
      for (let q = 0; q < PL - 1; q++) { const o = j * PL + q; mb.quadFacing(a + o, b + o, b + o + 1, a + o + 1, p.fx, 0, p.fz); }
      const o = rails * PL + j * 2;
      mb.quadFacing(a + o, b + o, b + o + 1, a + o + 1, -p.fx, 0, -p.fz);
    }
  }
  for (let k = 0; k < m; k += 2) {
    const p = rows[k], yb = p.g - 0.3, yt = p.g + top - 0.025, back = MOUNT - 0.057, start = mb.count;
    mb.box([p.x + p.fx * back, (yb + yt) / 2, p.z + p.fz * back], 0.035, (yt - yb) / 2, 0.055, [-p.fz, 0, p.fx], [0, 1, 0], [p.fx, 0, p.fz]);
    // box faces come mapped 0..1: move them onto the post steel at the bottom of the texture
    for (let v = start; v < mb.count; v++) { mb.t[v * 2] = 0.06 + 0.12 * mb.t[v * 2]; mb.t[v * 2 + 1] = 0.8 + 0.17 * mb.t[v * 2 + 1]; }
  }
}

/**
 * Where the automatic barriers run: a set distance from the track on both sides, and round the pit
 * lane. Returns runs of points { x, z, g (ground height), fx, fz (unit vector towards what the
 * barrier guards) }, each with the type it is to be built as; barriers.js turns runs into meshes.
 */
export function autoBarrierRuns(project, D, ctx) {
  const ex = project.extras, Db = ex.barrierDist;
  const { field, fieldMain, base, edges, pitGeo } = ctx, sink = ctx.runoff;
  const mainType = ex.barrierType, pitType = project.pit.wall === 'auto' ? mainType : project.pit.wall;
  const runs = [];
  const point = (x, z, fx, fz) => ({ x, z, g: base.eval(x, z), fx, fz });
  const collect = (n, closed, type, at) => {
    // at(i) -> point or null; consecutive points become a run
    const pts = new Array(n);
    for (let i = 0; i < n; i++) pts[i] = at(i);
    for (const run of runsOf(n, closed, i => !!pts[i])) {
      if (run.count < 2) continue;
      const list = [];
      for (let r = 0; r < run.count; r++) list.push(pts[(run.start + r) % n]);
      runs.push({ pts: list, loop: run.full, type });
    }
  };

  // Painted ground (a gravel trap, a runoff) pushes the barrier out to its far side, and the
  // barrier eases out to it and back over a few metres either end.
  const offsets = e => {
    const n = e.n, off = new Float64Array(n).fill(Db);
    if (!sink) return off;
    let any = false;
    for (let i = 0; i < n; i++) {
      let d = 0.5;
      while (d <= Db + 3 && !sink(e.x[i] + e.ox[i] * d, e.z[i] + e.oz[i] * d)) d += 1;
      if (d > Db + 3) continue;
      while (d < Db + 300 && sink(e.x[i] + e.ox[i] * d, e.z[i] + e.oz[i] * d)) d += 1;
      off[i] = Math.max(Db, d + 1.5); any = true;
    }
    if (!any) return off;
    const w = Math.max(1, Math.round(6 / D.path.ds));
    const at = (arr, k) => arr[e.closed ? ((k % n) + n) % n : Math.max(0, Math.min(n - 1, k))];
    const ease = src => {                                      // never closer than src anywhere
      const wide = new Float64Array(n), out = new Float64Array(n);
      for (let i = 0; i < n; i++) { let m = 0; for (let o = -w; o <= w; o++) m = Math.max(m, at(src, i + o)); wide[i] = m; }
      for (let i = 0; i < n; i++) { let s = 0; for (let o = -w; o <= w; o++) s += at(wide, i + o); out[i] = s / (2 * w + 1); }
      return out;
    };
    // Easing out can land a point on paint that lies further from the track (or on another arm of the same outline): move on past that too.
    let out = ease(off);
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        let d = out[i];
        if (!sink(e.x[i] + e.ox[i] * d, e.z[i] + e.oz[i] * d)) continue;
        while (d < Db + 300 && sink(e.x[i] + e.ox[i] * d, e.z[i] + e.oz[i] * d)) d += 1;
        out[i] = d + 1.5; moved = true;
      }
      if (!moved) break;
      out = ease(out);
    }
    return out;
  };

  for (const e of [edges.L, edges.R]) {
    const off = offsets(e);
    collect(e.n, e.closed, mainType, i => {
      const x = e.x[i] + e.ox[i] * off[i], z = e.z[i] + e.oz[i] * off[i];
      return field.dist(x, z) >= Db - 0.75 ? point(x, z, -e.ox[i], -e.oz[i]) : null;
    });
  }
  if (pitGeo && D.pit) {
    const pp = D.pit.path, Lp = pp.length, near = Math.min(Db, 1.5);
    // garage side: starts out at the main barrier's distance and closes in beside the boxes (behind the garages)
    collect(pitGeo.outer.n, false, pitType, i => {
      const e = pitGeo.outer;
      if (e.skip[i]) return null;
      const wgt = smoothstep(0, 30, pp.s[i]) * (1 - smoothstep(Lp - 30, Lp, pp.s[i]));
      const off = Db + (near - Db) * wgt;
      const x = e.x[i] + e.ox[i] * off, z = e.z[i] + e.oz[i] * off;
      return field.dist(x, z) >= off - 0.75 ? point(x, z, -e.ox[i], -e.oz[i]) : null;
    });
    // pit wall on the island between the lane and the track
    collect(pitGeo.inner.n, false, pitType, i => {
      const e = pitGeo.inner;
      if (e.skip[i]) return null;
      const q = fieldMain.query(e.x[i], e.z[i]);
      const gap = q ? q.e : Infinity;
      if (gap < 2) return null;
      const off = Math.min(gap / 2, 2);
      return point(e.x[i] + e.ox[i] * off, e.z[i] + e.oz[i] * off, -e.ox[i], -e.oz[i]);
    });
  }

  // Close small openings between the ends of neighbouring runs.
  const ends = [];
  runs.forEach((r, k) => { if (!r.loop) { ends.push({ p: r.pts[0], run: k, used: false }, { p: r.pts[r.pts.length - 1], run: k, used: false }); } });
  const links = [];
  for (const a of ends) {
    if (a.used) continue;
    let best = null, bd = 7;
    for (const b of ends) {
      if (b === a || b.used || b.run === a.run) continue;
      const d = Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z);
      if (d < bd && d > 0.05) { bd = d; best = b; }
    }
    if (best) {
      a.used = best.used = true;
      links.push({ pts: [{ ...a.p }, { ...best.p }], loop: false, type: runs[a.run].type === runs[best.run].type ? runs[a.run].type : mainType });
    }
  }
  return runs.concat(links);
}
