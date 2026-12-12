// Basic terrain: a grid heightfield around the track. Its height comes from BaseHeight (a smooth
// blend of the road's own cross-sections), so it follows elevation and banking; it is sunk a little
// under the road and inner verge so the paved surfaces always sit on top.

import { smoothstep } from './spline.js';
import { makeNoise } from './field.js';
import { MeshBuilder } from './mesh.js';
import { wallRun, tintOverlay } from './road.js';
import { GRASS_TILE } from './textures.js';
import { itemFootprint } from './model.js';
import { otherLayouts } from './roads.js';

const TILE = 48;       // cells per tile side
const SINK = 0.5;

export function terrainBounds(project, D) {
  const P = D.path, m = project.terrain.margin;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const add = (x, z, r) => { minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r); minZ = Math.min(minZ, z - r); maxZ = Math.max(maxZ, z + r); };
  for (let i = 0; i < P.n; i++) add(P.x[i], P.z[i], D.half[i]);
  if (D.pit) { const pp = D.pit.path; for (let i = 0; i < pp.n; i++) add(pp.x[i], pp.z[i], D.pit.width + 6 + D.pit.floor[i]); }
  // everything placed by hand has ground under it too
  for (const a of project.areas) for (const p of a.points) add(p.x, p.z, 4);
  for (const q of project.barriers) for (const p of q.points) add(p.x, p.z, 3);
  for (const q of project.roads) for (const p of q.points) add(p.x, p.z, q.width / 2 + 3);
  // and so have the roads of the other layouts
  for (const o of otherLayouts(project)) { const op = o.D.path; for (let i = 0; i < op.n; i += 4) add(op.x[i], op.z[i], o.D.half[i] + 3); }
  for (const it of project.items) add(it.x, it.z, Math.max(itemFootprint(it).w, itemFootprint(it).d) / 2 + 2);
  return { minX: minX - m, maxX: maxX + m, minZ: minZ - m, maxZ: maxZ + m };
}

export function buildTerrain(project, D, ctx, opts = {}) {
  const tp = project.terrain, V = tp.verge;
  const { field, base, sink } = ctx;
  const b = terrainBounds(project, D);
  let cell = tp.cell;
  const width = b.maxX - b.minX, depth = b.maxZ - b.minZ;
  if (opts.maxVerts) {
    const need = Math.sqrt(width * depth / opts.maxVerts);
    if (need > cell) cell = need;
  }
  const nx = Math.max(2, Math.ceil(width / cell) + 1), nz = Math.max(2, Math.ceil(depth / cell) + 1);
  const cx = width / (nx - 1), cz = depth / (nz - 1);
  const H = new Float32Array(nx * nz), E = new Float32Array(nx * nz);
  const noise = tp.hills > 0 ? makeNoise(tp.seed) : null;
  let minH = Infinity, maxH = -Infinity;
  // The pit lane can wander a long way from the track, so it needs its own rough distance too.
  const pitPts = [];
  let pitHalf = 0;
  if (D.pit) {
    const pp = D.pit.path, stride = Math.max(1, Math.round(4 / pp.ds));
    for (let i = 0; i < pp.n; i += stride) pitPts.push(pp.x[i], pp.z[i]);
    pitHalf = D.pit.width / 2;
  }

  for (let j = 0; j < nz; j++) {
    const pz = b.minZ + j * cz;
    for (let i = 0; i < nx; i++) {
      const px = b.minX + i * cx;
      let h = base.eval(px, pz);
      // e: how far outside the nearest paved surface. A rough figure first, the exact one when close.
      let e = base.minDist - base.avgHalf;
      if (pitPts.length) {
        let d2 = Infinity;
        for (let k = 0; k < pitPts.length; k += 2) { const dx = px - pitPts[k], dz = pz - pitPts[k + 1], q = dx * dx + dz * dz; if (q < d2) d2 = q; }
        e = Math.min(e, Math.sqrt(d2) - pitHalf);
      }
      if (e < 50) { const q = field.dist(px, pz); if (q !== Infinity) e = q; }
      if (noise) h += tp.hills * noise(px / tp.hillScale, pz / tp.hillScale) * smoothstep(30, 150, e);
      h -= SINK * (1 - smoothstep(0.3 * V, 0.8 * V, e));
      const o = j * nx + i;
      H[o] = h; E[o] = e;
      if (h < minH) minH = h; if (h > maxH) maxH = h;
    }
  }

  // Normals from the whole grid, so tile seams shade smoothly.
  const N = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(nx - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(nz - 1, j + 1);
    const dx = (H[j * nx + i1] - H[j * nx + i0]) / ((i1 - i0) * cx), dz = (H[j1 * nx + i] - H[j0 * nx + i]) / ((j1 - j0) * cz);
    const l = Math.hypot(dx, 1, dz), o = (j * nx + i) * 3;
    N[o] = -dx / l; N[o + 1] = 1 / l; N[o + 2] = -dz / l;
  }

  // Grid points well inside painted ground (runoff, gravel): a cell with all four corners that deep is covered completely.
  const covered = sink ? new Uint8Array(nx * nz) : null;
  if (covered) {
    const reach = Math.hypot(cx, cz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (sink.depth(b.minX + i * cx, b.minZ + j * cz) > reach) covered[j * nx + i] = 1;
  }

  const meshes = [], tints = [];
  const tilesX = Math.ceil((nx - 1) / TILE), tilesZ = Math.ceil((nz - 1) / TILE);
  for (let tj = 0; tj < tilesZ; tj++) for (let ti = 0; ti < tilesX; ti++) {
    const i0 = ti * TILE, j0 = tj * TILE, i1 = Math.min(nx - 1, i0 + TILE), j1 = Math.min(nz - 1, j0 + TILE);
    const w = i1 - i0 + 1, d = j1 - j0 + 1;
    const pos = new Float32Array(w * d * 3), nrm = new Float32Array(w * d * 3), uv = new Float32Array(w * d * 2);
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const g = (j0 + j) * nx + (i0 + i), o = j * w + i;
      const px = b.minX + (i0 + i) * cx, pz = b.minZ + (j0 + j) * cz;
      pos[o * 3] = px; pos[o * 3 + 1] = H[g]; pos[o * 3 + 2] = pz;
      nrm[o * 3] = N[g * 3]; nrm[o * 3 + 1] = N[g * 3 + 1]; nrm[o * 3 + 2] = N[g * 3 + 2];
      uv[o * 2] = px / GRASS_TILE; uv[o * 2 + 1] = pz / GRASS_TILE;
    }
    const idx = [];
    for (let j = 0; j < d - 1; j++) for (let i = 0; i < w - 1; i++) {
      const g = (j0 + j) * nx + (i0 + i);
      // cells wholly under the road are never seen or touched
      if (E[g] < -1 && E[g + 1] < -1 && E[g + nx] < -1 && E[g + nx + 1] < -1) continue;
      if (covered && covered[g] && covered[g + 1] && covered[g + nx] && covered[g + nx + 1]) continue;       // and so are cells under paint
      const a = j * w + i, c = a + 1, e = a + w, f = e + 1;
      // a = (x,z), c = (x+1,z), e = (x,z+1), f = (x+1,z+1); wound to face up (+Y)
      if ((i + j) & 1) idx.push(a, e, c, c, e, f); else idx.push(a, e, f, a, f, c);
    }
    if (!idx.length) continue;
    const tile = { name: `1GRASS_terrain_${ti}_${tj}`, mat: 'grass', physical: true, shadows: false, decal: false, ref: false,
      alpha: false, collision: false, pos, nrm, uv, idx: new Uint32Array(idx) };
    meshes.push(tile);
    const tint = tintOverlay(`grass_tint_${ti}_${tj}`, tile, sink);
    if (tint) tints.push(tint);
  }

  // An unseen wall round the outside so nothing can drive off the edge of the world.
  if (project.extras.barriers || project.barriers.length) {
    const pts = [];
    const at = (i, j) => { const h = H[j * nx + i]; pts.push({ x: b.minX + i * cx, z: b.minZ + j * cz, base: h - 1.5, top: h + 3 }); };
    for (let i = 0; i < nx - 1; i++) at(i, 0);
    for (let j = 0; j < nz - 1; j++) at(nx - 1, j);
    for (let i = nx - 1; i > 0; i--) at(i, nz - 1);
    for (let j = nz - 1; j > 0; j--) at(0, j);
    const mb = new MeshBuilder();
    wallRun(mb, pts, 0.5, true);
    meshes.push(...mb.build('1WALL_boundary', 'wall', { physical: true, collision: true, maxTris: 4000 }));
  }
  // Height of the terrain mesh itself at any point (null outside it): the same triangles as above.
  const heightAt = (px, pz) => {
    const gx = (px - b.minX) / cx, gz = (pz - b.minZ) / cz;
    if (!(gx >= 0 && gz >= 0 && gx <= nx - 1 && gz <= nz - 1)) return null;
    const i = Math.min(nx - 2, Math.floor(gx)), j = Math.min(nz - 2, Math.floor(gz)), u = gx - i, v = gz - j;
    const g = j * nx + i, a = H[g], c = H[g + 1], e = H[g + nx], f = H[g + nx + 1];
    if ((i + j) & 1) return u + v <= 1 ? a + (c - a) * u + (e - a) * v : f + (e - f) * (1 - u) + (c - f) * (1 - v);
    return u >= v ? a + (c - a) * u + (f - c) * v : a + (e - a) * v + (f - e) * u;
  };
  return { meshes, tints, bounds: b, cell: Math.max(cx, cz), minH, maxH, heightAt, grid: { minX: b.minX, minZ: b.minZ, cx, cz } };
}
