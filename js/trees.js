// Tree areas: an outline filled with trees. Where each tree stands, what kind it is and how big
// come from the outline, the density and the tree's own spot in a fixed grid over the world, so
// the same area always grows the same trees and moving one corner leaves the rest where they were.

import { TREE_SHAPES, TREE_VARIANTS } from './textures.js';
import { pointInPoly } from './areas.js';

export const TREE_KINDS = Object.keys(TREE_SHAPES);
/** Mixtures: 'mixed' is a European wood, 'bush' the bushland round Perth. Any other name is one kind of tree. */
export const TREE_MIXES = ['mixed', 'bush'];
export const MAX_TREES = 30000;          // in the whole project

/** Metres between neighbouring trees for a density of 1 (parkland) to 100 (thick wood). */
export const treeSpacing = density => 30 / Math.sqrt(Math.max(1, Math.min(100, density)));

/** Repeatable 0..1 from whole numbers. */
function hash(i, j, k) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 0..1 noise over the plane, about one feature per unit. */
function patch(x, z, k) {
  const ix = Math.floor(x), iz = Math.floor(z), tx = x - ix, tz = z - iz, ux = tx * tx * (3 - 2 * tx), uz = tz * tz * (3 - 2 * tz);
  const a = hash(ix, iz, k), b = hash(ix + 1, iz, k), c = hash(ix, iz + 1, k), d = hash(ix + 1, iz + 1, k);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/** One tree's looks from its position: the kind (when the wood is mixed), which individual, its size and how it is turned. */
export function treeAt(x, z, kind, height, salt = 0) {
  const i = Math.round(x * 16), j = Math.round(z * 16), h = k => hash(i, j, k + salt * 16);
  let type = kind;
  if (type === 'bush') {
    // Perth bushland: stands of jarrah and marri with pale gums among them, banksia and sheoak woodland
    // on the sand between, and grass trees and scrub underneath it all
    const stand = patch(x / 60, z / 60, 93), tall = Math.max(0.06, Math.min(0.7, 0.3 + 1.7 * (stand - 0.5))), r = h(1);
    if (r < tall) type = r < tall * 0.68 ? 'jarrah' : 'whitegum';
    else {
      const q = (r - tall) / (1 - tall);
      type = q < 0.28 ? 'banksia' : q < 0.42 ? 'sheoak' : q < 0.64 ? 'grasstree' : q < 0.92 ? 'scrub' : q < 0.96 ? 'christmas' : 'paperbark';
    }
  } else if (!TREE_SHAPES[type]) {
    // mixed: stands of conifers here, broadleaves there, with birches and the odd poplar among them
    const stand = patch(x / 55, z / 55, 91), conifer = Math.max(0.04, Math.min(0.85, 0.3 + 1.7 * (stand - 0.5))), r = h(1);
    type = r < conifer ? 'conifer' : r < conifer + 0.17 ? 'birch' : r < conifer + 0.23 ? 'poplar' : 'broadleaf';
  }
  const young = h(2) < 0.12 ? 0.55 + 0.25 * h(3) : 1;                         // some never got tall
  return {
    x, z, type,
    h: height * TREE_SHAPES[type].tall * young * (0.72 + 0.28 * (h(4) + h(5))),
    wide: 0.84 + 0.36 * h(6),                                                  // stout or slender
    variant: Math.floor(h(7) * TREE_VARIANTS) % TREE_VARIANTS,
    flip: h(8) < 0.5,
    turn: h(9) * Math.PI
  };
}

// A wood is only ever seen from outside or from the track through it, so most of its trees can go
// where they show: full density for EDGE_BAND metres in from every edge (the outline, and the
// clearing round the track), thinning over the next EDGE_FADE metres to EDGE_CORE of it in the middle.
export const EDGE_BAND = 30, EDGE_FADE = 30, EDGE_CORE = 0.15;
/** The share of its full density a wood has `depth` metres in from its nearest edge. */
export const edgeShare = depth => {
  const t = Math.max(0, Math.min(1, (depth - EDGE_BAND) / EDGE_FADE));
  return 1 - (1 - EDGE_CORE) * t * t * (3 - 2 * t);
};
/** Is this area thick at its edges and thin inside (the usual), or the same all through (area.edge === false)? */
export const edgeThinned = area => area.edge !== false;

/** Metres from (x, z) to the nearest side of an outline. */
function outlineDistance(pts, x, z) {
  let best = Infinity;
  for (let k = 0, n = pts.length; k < n; k++) {
    const a = pts[k], b = pts[(k + 1) % n], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2)) : 0;
    const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    if (d < best) best = d;
  }
  return best;
}

/**
 * The trees of one area: [{ x, z, type, h (m), wide, variant, flip, turn }].
 * @param area   { points, density (1..100), tree ('mixed' or a kind), height (m), edge (false: as dense in the middle as at the edges) }
 * @param skip   (x, z) -> true where no tree may stand (the track, a building)
 * @param limit  stop after this many
 * @param keep   0..1: the share of the trees to plant, thinned evenly (for when there would be too many)
 * @param open   (x, z) -> metres to the nearest clearing inside the area (the track), which is an edge as much as the outline is
 */
export function scatterTrees(area, skip = null, limit = MAX_TREES, keep = 1, open = null) {
  const pts = area.points, s = treeSpacing(area.density), salt = Math.round(s * 100), out = [];
  if (pts.length < 3) return out;
  const thin = edgeThinned(area);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  for (let j = Math.floor(z0 / s); j <= Math.floor(z1 / s); j++) {
    for (let i = Math.floor(x0 / s); i <= Math.floor(x1 / s); i++) {
      const x = (i + 0.06 + 0.88 * hash(i, j, salt)) * s, z = (j + 0.06 + 0.88 * hash(i, j, salt + 1)) * s;
      if (keep < 1 && hash(i, j, salt + 7) >= keep) continue;
      if (!pointInPoly(pts, x, z) || (skip && skip(x, z))) continue;
      if (thin) {
        // which trees go is fixed by the tree's own spot, so the edge stays put as the area is reshaped
        const want = hash(i, j, salt + 11);
        if (want >= EDGE_CORE) {                                    // (the few that stay everywhere need no measuring)
          let depth = open ? open(x, z) : Infinity;
          if (depth > EDGE_BAND) depth = Math.min(depth, outlineDistance(pts, x, z));
          if (want >= edgeShare(depth)) continue;
        }
      }
      if (out.length >= limit) return out;
      out.push(treeAt(x, z, area.tree, area.height));
    }
  }
  return out;
}

/**
 * Roughly how many trees an area holds, without placing them. For an area that is thin inside this
 * goes by the outline alone: a track running through the wood makes more edge, and so more trees.
 */
export function treeEstimate(area) {
  let a = 0, per = 0; const p = area.points;
  for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; a += p[k].x * q.z - q.x * p[k].z; per += Math.hypot(q.x - p[k].x, q.z - p[k].z); }
  a = Math.abs(a) / 2;
  const s = treeSpacing(area.density);
  if (!edgeThinned(area)) return Math.round(a / (s * s));
  // the ground further in than d metres from the outline, as for a rounded shape of this area and perimeter
  const within = d => (d >= per / (2 * Math.PI) ? 0 : Math.max(0, Math.min(a, a - per * d + Math.PI * d * d)));
  let sum = 0;
  for (let d = 0, step = 5; d < EDGE_BAND + EDGE_FADE; d += step) sum += (within(d) - within(d + step)) * edgeShare(d + step / 2);
  return Math.round((sum + within(EDGE_BAND + EDGE_FADE) * EDGE_CORE) / (s * s));
}
