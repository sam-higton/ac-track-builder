// Painted ground: tarmac runoff and gravel traps, and (as rows of small pieces from roads.js) service
// roads and the roads of the other layouts. Each is an outline; here it
// becomes a mesh draped over the ground. So that grass never shows through, the mesh is cut along
// the very triangles of the terrain under it (and into pieces of two metres or so near the track),
// which makes it lie exactly parallel to the terrain, a few centimetres above. Verges drop out of
// its way (buildVerge), and terrain that is wholly covered is left out (buildTerrain).

import { MeshBuilder } from './mesh.js';
import { smoothstep } from './spline.js';
import { GRAVEL_TILE, RUNOFF_TILE, ROAD_TILE, CONCRETE_TILE } from './textures.js';

const LIFT = 0.05;           // how far painted ground lies above the grass: its outline is a small step up
const FINE = 2.2;            // largest piece (m)

export function pointInPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from a point to the outline of a closed shape. */
export function outlineDist(pts, x, z) {
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j], dx = pts[i].x - a.x, dz = pts[i].z - a.z, len2 = dx * dx + dz * dz || 1e-12;
    const f = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    const d = Math.hypot(x - a.x - dx * f, z - a.z - dz * f);
    if (d < best) best = d;
  }
  return best;
}

/** (x, z) -> is this point on painted ground? Null when nothing is painted. Its .depth(x, z) says how far inside. */
export function areaIndex(areas) {
  const list = [];
  for (const a of areas) {
    if (a.points.length < 3) continue;
    const box = { pts: a.points, piece: !!a.piece, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const p of a.points) { box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x); box.z0 = Math.min(box.z0, p.z); box.z1 = Math.max(box.z1, p.z); }
    list.push(box);
  }
  if (!list.length) return null;
  // Roads come as hundreds of small pieces: those are looked up through a coarse grid; the few big outlines are simply tried in turn.
  const CELL = 16, big = [], cells = new Map();
  for (const a of list) {
    const i0 = Math.floor(a.x0 / CELL), i1 = Math.floor(a.x1 / CELL), j0 = Math.floor(a.z0 / CELL), j1 = Math.floor(a.z1 / CELL);
    if (list.length < 40 || (i1 - i0 + 1) * (j1 - j0 + 1) > 16) { big.push(a); continue; }
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const key = i * 1048576 + j, c = cells.get(key);
      if (c) c.push(a); else cells.set(key, [a]);
    }
  }
  const NONE = [];
  const near = (x, z) => cells.get(Math.floor(x / CELL) * 1048576 + Math.floor(z / CELL)) || NONE;
  const hit = (a, x, z) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1 && pointInPoly(a.pts, x, z);
  const inside = (x, z) => {
    for (const a of big) if (hit(a, x, z)) return true;
    for (const a of near(x, z)) if (hit(a, x, z)) return true;
    return false;
  };
  // A piece of a road (four corners: two along one side, two back along the other) joins the pieces
  // before and after it, so only its two sides are edges of the road.
  const seg = (p, q, x, z) => {
    const dx = q.x - p.x, dz = q.z - p.z, f = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz || 1e-12)));
    return Math.hypot(x - p.x - dx * f, z - p.z - dz * f);
  };
  const depthIn = (a, x, z) => (a.piece && a.pts.length === 4 ? Math.min(seg(a.pts[0], a.pts[1], x, z), seg(a.pts[2], a.pts[3], x, z)) : outlineDist(a.pts, x, z));
  /** How far inside the outline of painted ground a point is (0 when it is on none). */
  inside.depth = (x, z) => {
    let best = 0;
    for (const a of big) if (hit(a, x, z)) best = Math.max(best, depthIn(a, x, z));
    for (const a of near(x, z)) if (hit(a, x, z)) best = Math.max(best, depthIn(a, x, z));
    return best;
  };
  return inside;
}

/** Triangles [i, j, k] (indices into pts) covering a simple outline, by clipping ears. */
export function triangulate(pts) {
  const n = pts.length, out = [];
  if (n < 3) return out;
  let area = 0;
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p.x * q.z - q.x * p.z; }
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(area >= 0 ? i : n - 1 - i);          // work with a positive turning sense
  const cross = (a, b, c) => (pts[b].x - pts[a].x) * (pts[c].z - pts[a].z) - (pts[b].z - pts[a].z) * (pts[c].x - pts[a].x);
  const inTri = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  let guard = n * n + 8;
  while (idx.length > 3 && guard-- > 0) {
    let cut = -1;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      if (cross(a, b, c) <= 1e-12) continue;                                // a reflex or flat corner is not an ear
      let clear = true;
      for (const p of idx) if (p !== a && p !== b && p !== c && inTri(p, a, b, c)) { clear = false; break; }
      if (clear) { cut = k; break; }
    }
    if (cut < 0) {          // an outline that crosses itself: cut the flattest corner and carry on
      cut = 0;
    }
    const a = idx[(cut + idx.length - 1) % idx.length], b = idx[cut], c = idx[(cut + 1) % idx.length];
    if (Math.abs(cross(a, b, c)) > 1e-12) out.push([a, b, c]);
    idx.splice(cut, 1);
  }
  if (idx.length === 3 && Math.abs(cross(idx[0], idx[1], idx[2])) > 1e-12) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** The part of a convex polygon (flat [x, z, ...]) where nx * x + nz * z + c >= 0. */
function clip(poly, nx, nz, c) {
  const out = [], m = poly.length;
  for (let k = 0; k < m; k += 2) {
    const ax = poly[k], az = poly[k + 1], bx = poly[(k + 2) % m], bz = poly[(k + 3) % m];
    const da = nx * ax + nz * az + c, db = nx * bx + nz * bz + c;
    if (da >= 0) out.push(ax, az);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) { const t = da / (da - db); out.push(ax + (bx - ax) * t, az + (bz - az) * t); }
  }
  return out;
}
const clipBox = (poly, x0, z0, x1, z1) => {
  let p = clip(poly, 1, 0, -x0);
  if (p.length >= 6) p = clip(p, -1, 0, x1);
  if (p.length >= 6) p = clip(p, 0, 1, -z0);
  if (p.length >= 6) p = clip(p, 0, -1, z1);
  return p;
};
const polyArea = p => { let a = 0; for (let k = 0; k < p.length; k += 2) a += p[k] * p[(k + 3) % p.length] - p[(k + 2) % p.length] * p[k + 1]; return Math.abs(a) / 2; };

/**
 * Cut a triangle into the pieces that lie in one terrain triangle each (grid: { minX, minZ, cx, cz }
 * with the terrain's own diagonals), and those into pieces no bigger than FINE. Without a grid the
 * pieces are simply squares of a FINE lattice.
 */
function pieces(tri, grid, emit) {
  let x0 = Math.min(tri[0], tri[2], tri[4]), x1 = Math.max(tri[0], tri[2], tri[4]), z0 = Math.min(tri[1], tri[3], tri[5]), z1 = Math.max(tri[1], tri[3], tri[5]);
  const g = grid || { minX: 0, minZ: 0, cx: FINE, cz: FINE };
  const sx = Math.max(1, Math.ceil(g.cx / FINE - 1e-6)), sz = Math.max(1, Math.ceil(g.cz / FINE - 1e-6));
  for (let j = Math.floor((z0 - g.minZ) / g.cz); j <= Math.floor((z1 - g.minZ) / g.cz); j++) {
    for (let i = Math.floor((x0 - g.minX) / g.cx); i <= Math.floor((x1 - g.minX) / g.cx); i++) {
      const cx0 = g.minX + i * g.cx, cz0 = g.minZ + j * g.cz;
      const cell = clipBox(tri, cx0, cz0, cx0 + g.cx, cz0 + g.cz);
      if (cell.length < 6) continue;
      let halves = [cell];
      if (grid) {
        // the terrain splits odd cells from (x1, z0) to (x0, z1), even ones from (x0, z0) to (x1, z1)
        const odd = (i + j) & 1;
        const nx = odd ? 1 / g.cx : -1 / g.cx, nz = 1 / g.cz, c = odd ? -(cx0 / g.cx + cz0 / g.cz + 1) : cx0 / g.cx - cz0 / g.cz;
        halves = [clip(cell, nx, nz, c), clip(cell, -nx, -nz, -c)];
      }
      for (const half of halves) {
        if (half.length < 6) continue;
        if (sx === 1 && sz === 1) { emit(half); continue; }
        for (let b = 0; b < sz; b++) for (let a = 0; a < sx; a++) {
          const p = clipBox(half, cx0 + g.cx * a / sx, cz0 + g.cz * b / sz, cx0 + g.cx * (a + 1) / sx, cz0 + g.cz * (b + 1) / sz);
          if (p.length >= 6) emit(p);
        }
      }
    }
  }
}

/**
 * @param painted  [{ kind, points, lift? }]: runoff and gravel (kinds tarmac, gravel), and the pieces of
 *                 service roads and other layouts' roads (kinds road, concrete, dirt)
 * @param ctx      { ground } from ground.js
 * @param grid     the terrain's grid, or null when there is no terrain
 */
export function buildAreas(project, painted, ctx, grid) {
  const TILES = { tarmac: RUNOFF_TILE, gravel: GRAVEL_TILE, road: ROAD_TILE, concrete: CONCRETE_TILE, dirt: GRAVEL_TILE };
  const builders = {};
  for (const k of Object.keys(TILES)) builders[k] = new MeshBuilder();
  for (const area of painted) {
    const pts = area.points;
    if (pts.length < 3 || area.kind === 'trees') continue;     // trees grow on the ground as it is (scenery.js)
    const mb = builders[area.kind] || builders.tarmac, tile = TILES[area.kind] || RUNOFF_TILE, lift = area.lift || LIFT;
    const ids = new Map(), under = [];
    const vertex = (x, z) => {
      const key = Math.round(x * 500) * 2097152 + Math.round(z * 500);
      let id = ids.get(key);
      if (id !== undefined) return id;
      const g = ctx.ground.probe(x, z);
      let y;
      if (g.paved) y = g.y - (g.paved === 1 ? 0.03 : 0.04);            // tucked under the road or the pit lane
      else {
        y = g.y + lift * smoothstep(0, 0.6, g.e);                      // level with the paving where it meets it
      }
      id = mb.v(x, y, z, x / tile, z / tile);
      ids.set(key, id); under[id] = g.paved ? 1 : 0;
      return id;
    };
    for (const t of triangulate(pts)) {
      const tri = [pts[t[0]].x, pts[t[0]].z, pts[t[1]].x, pts[t[1]].z, pts[t[2]].x, pts[t[2]].z];
      pieces(tri, grid, poly => {
        if (polyArea(poly) < 1e-4) return;
        const v = [];
        for (let k = 0; k < poly.length; k += 2) v.push(vertex(poly[k], poly[k + 1]));
        for (let k = 1; k < v.length - 1; k++) {
          if (under[v[0]] && under[v[k]] && under[v[k + 1]]) continue;       // wholly under the road: never seen
          mb.triUp(v[0], v[k], v[k + 1]);
        }
      });
    }
  }
  // Runoff is either part of the track or, by default, a surface of its own that counts as being off it.
  return [
    ...builders.tarmac.build(project.extras.runoffOffTrack ? '1RUNOFF_tarmac' : '1ROAD_runoff', 'runoff', { physical: true, maxTris: 4000 }),
    ...builders.gravel.build('1SAND_gravel', 'gravel', { physical: true, maxTris: 4000 }),
    // Roads that are not the track: they grip like it, but a lap that uses one does not count. A gravel road is firm, unlike a trap.
    ...builders.road.build('1RUNOFF_road', 'asphalt', { physical: true, maxTris: 4000 }),
    ...builders.concrete.build('1RUNOFF_concrete', 'concrete', { physical: true, maxTris: 4000 }),
    ...builders.dirt.build('1DIRT_road', 'gravel', { physical: true, maxTris: 4000 })
  ];
}
