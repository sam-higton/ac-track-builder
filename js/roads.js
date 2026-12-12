// Service roads, and the roads of the layouts that are not the one being built. Neither is made the
// way the track is (banked, with kerbs and verges): both are simply laid on the ground like runoff,
// as rows of four-cornered pieces that areas.js drapes over the terrain. Where one runs under the
// track itself, areas.js leaves it out, so a layout that shares most of its road with another only
// adds the stretches that differ.

import { deriveTrack } from './track.js';
import { pitExtents } from './road.js';
import { barrierLine } from './barriers.js';
import { layoutView } from './model.js';

const STEP = 3;                  // metres along the road per piece
const INSET = 0.15;              // another layout's road is laid this much narrower, so shared stretches hide wholly under the track
/** How far above the grass each kind lies: different, so that one laid across another does not flicker. */
export const ROAD_LIFT = { other: 0.062, service: 0.074 };
const SURFACE_KIND = { tarmac: 'road', concrete: 'concrete', gravel: 'dirt' };

/** The line a service road follows: points a few metres apart. */
export const roadLine = road => barrierLine({ points: road.points, smooth: road.smooth, closed: false }, STEP);

/** Service roads as pieces of painted ground: [{ kind, lift, points: [4 corners] }]. `extra` makes them that much wider. */
export function serviceAreas(project, extra = 0) {
  const out = [];
  for (const road of project.roads) {
    const line = roadLine(road), n = line.length, half = (road.width + extra) / 2;
    if (n < 2) continue;
    const L = [], R = [];
    for (let i = 0; i < n; i++) {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)];
      let tx = b.x - a.x, tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l; tz /= l;
      L.push({ x: line[i].x + tz * half, z: line[i].z - tx * half });
      R.push({ x: line[i].x - tz * half, z: line[i].z + tx * half });
    }
    const kind = SURFACE_KIND[road.surface] || 'road';
    for (let i = 0; i + 1 < n; i++) out.push({ kind, lift: ROAD_LIFT.service, piece: true, points: [L[i], L[i + 1], R[i + 1], R[i]] });
  }
  return out;
}

/**
 * Open the automatic barriers where a service road passes through them: the points of each run that
 * `inside` says are on a road go, and what is left either side becomes runs of its own.
 */
export function gateRuns(runs, inside) {
  const out = [];
  for (const run of runs) {
    const pts = run.pts, n = pts.length, on = pts.map(p => inside(p.x, p.z));
    if (!on.includes(true)) { out.push(run); continue; }
    // a loop is walked from just after one of its gaps, so that no stretch is split in two at the seam
    const first = run.loop ? on.indexOf(true) : 0;
    let seg = [];
    const flush = () => { if (seg.length >= 2) out.push({ ...run, loop: false, pts: seg }); seg = []; };
    for (let k = 0; k < n; k++) {
      const i = (first + k) % n;
      if (on[i]) flush(); else seg.push(pts[i]);
    }
    flush();
  }
  return out;
}

const cache = new WeakMap();
/** deriveTrack for layout i, worked out again only when that layout has changed. */
export function derivedLayout(project, i) {
  const lay = project.layouts[i], sig = JSON.stringify([lay.track, lay.pit, lay.start, project.detail.step]);
  const c = cache.get(lay);
  if (c && c.sig === sig) return c.D;
  let D;
  try { D = deriveTrack(layoutView(project, i)); } catch (err) { D = { ok: false, closed: false, path: null, pit: null, warnings: [], length: 0 }; }
  cache.set(lay, { sig, D });
  return D;
}

/** The layouts other than the current one that have a road to show: [{ index, name, D }]. */
export function otherLayouts(project) {
  const out = [];
  project.layouts.forEach((lay, i) => {
    if (i === project.layout) return;
    const D = derivedLayout(project, i);
    if (D.ok) out.push({ index: i, name: lay.name, D });
  });
  return out;
}

function ribbon(path, extL, extR, out) {
  const n = path.n, stride = Math.max(1, Math.round(STEP / path.ds)), last = path.closed ? n : n - 1;
  const ext = (e, i) => Math.max(0.2, (typeof e === 'number' ? e : e[i]) - INSET);
  const left = i => ({ x: path.x[i] + path.nx[i] * ext(extL, i), z: path.z[i] + path.nz[i] * ext(extL, i) });
  const right = i => ({ x: path.x[i] - path.nx[i] * ext(extR, i), z: path.z[i] - path.nz[i] * ext(extR, i) });
  for (let i = 0; i < last; i += stride) {
    const j = Math.min(i + stride, last) % n;
    out.push({ kind: 'road', lift: ROAD_LIFT.other, piece: true, points: [left(i), left(j), right(j), right(i)] });
  }
}

/** The road and pit lane of every other layout, as pieces of painted ground. */
export function otherLayoutAreas(project) {
  const out = [];
  for (const { D } of otherLayouts(project)) {
    ribbon(D.path, D.half, D.half, out);
    if (D.pit) { const e = pitExtents(D.pit, false); ribbon(D.pit.path, e.extL, e.extR, out); }
  }
  return out;
}
