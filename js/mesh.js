// Small triangle-mesh builder shared by every generator.
// Meshes are right-handed, Y up, counter-clockwise front faces (what both kn5 and glTF want).

export const MAX_VERTS = 60000;   // kn5 indices are 16-bit

export class MeshBuilder {
  constructor() {
    this.p = [];      // x,y,z
    this.t = [];      // u,v
    this.i = [];      // triangle indices
    this.nrm = null;  // optional explicit normals
  }
  get count() { return this.p.length / 3; }

  v(x, y, z, u = 0, w = 0) {
    this.p.push(x, y, z);
    this.t.push(u, w);
    return this.p.length / 3 - 1;
  }

  tri(a, b, c) { this.i.push(a, b, c); }

  /** Add a triangle wound so that its face normal points along (dx,dy,dz). */
  triFacing(a, b, c, dx, dy, dz) {
    const p = this.p;
    const ax = p[b * 3] - p[a * 3], ay = p[b * 3 + 1] - p[a * 3 + 1], az = p[b * 3 + 2] - p[a * 3 + 2];
    const bx = p[c * 3] - p[a * 3], by = p[c * 3 + 1] - p[a * 3 + 1], bz = p[c * 3 + 2] - p[a * 3 + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    if (nx * nx + ny * ny + nz * nz < 1e-14) return false;        // degenerate: skip
    if (nx * dx + ny * dy + nz * dz >= 0) this.i.push(a, b, c); else this.i.push(a, c, b);
    return true;
  }
  triUp(a, b, c) { return this.triFacing(a, b, c, 0, 1, 0); }
  quadUp(a, b, c, d) { this.triUp(a, b, c); this.triUp(a, c, d); }
  quadFacing(a, b, c, d, dx, dy, dz) { this.triFacing(a, b, c, dx, dy, dz); this.triFacing(a, c, d, dx, dy, dz); }

  /** Axis-aligned-in-its-own-frame box: centre c, half sizes along unit axes ax (right), ay (up), az (forward). */
  box(c, hx, hy, hz, ax, ay, az) {
    const corner = (sx, sy, sz) => [
      c[0] + ax[0] * hx * sx + ay[0] * hy * sy + az[0] * hz * sz,
      c[1] + ax[1] * hx * sx + ay[1] * hy * sy + az[1] * hz * sz,
      c[2] + ax[2] * hx * sx + ay[2] * hy * sy + az[2] * hz * sz];
    const face = (pts, n) => {
      const ids = pts.map((q, k) => this.v(q[0], q[1], q[2], k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0));
      this.quadFacing(ids[0], ids[1], ids[2], ids[3], n[0], n[1], n[2]);
    };
    const neg = v => [-v[0], -v[1], -v[2]];
    face([corner(1, -1, -1), corner(1, -1, 1), corner(1, 1, 1), corner(1, 1, -1)], ax);
    face([corner(-1, -1, -1), corner(-1, -1, 1), corner(-1, 1, 1), corner(-1, 1, -1)], neg(ax));
    face([corner(-1, 1, -1), corner(1, 1, -1), corner(1, 1, 1), corner(-1, 1, 1)], ay);
    face([corner(-1, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1)], neg(ay));
    face([corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1)], az);
    face([corner(-1, -1, -1), corner(1, -1, -1), corner(1, 1, -1), corner(-1, 1, -1)], neg(az));
  }

  /** Turn the accumulated geometry into one or more meshes (split so none exceeds the vertex limit). */
  build(name, mat, opts = {}) {
    const vcount = this.count;
    if (!vcount || !this.i.length) return [];
    const pos = new Float32Array(this.p), uv = new Float32Array(this.t), idx = this.i;
    const nrm = this.nrm ? new Float32Array(this.nrm) : computeNormals(pos, idx);
    const maxVerts = opts.maxVerts || MAX_VERTS;
    const maxTris = opts.maxTris || Infinity;
    // physical: the game collides with it (its name starts with a surface key); collision: physical only, never drawn;
    // decal: painted on top of another surface; alpha: an alpha-blended decal; ref: reference object, not part of the track.
    const base = { mat, physical: !!opts.physical, shadows: !!opts.shadows, decal: !!opts.decal, ref: !!opts.ref,
      alpha: !!opts.alpha, collision: !!opts.collision };
    const out = [];
    const triCount = idx.length / 3;
    if (vcount <= maxVerts && triCount <= maxTris) {
      out.push({ name, ...base, pos, nrm, uv, idx: new Uint32Array(idx) });
      return out;
    }
    let map = new Map(), cp = [], cn = [], ct = [], ci = [];
    const flush = () => {
      if (!ci.length) return;
      out.push({ name: `${name}_${String(out.length).padStart(2, '0')}`, ...base,
        pos: new Float32Array(cp), nrm: new Float32Array(cn), uv: new Float32Array(ct), idx: new Uint32Array(ci) });
      map = new Map(); cp = []; cn = []; ct = []; ci = [];
    };
    for (let t = 0; t < triCount; t++) {
      if (cp.length / 3 + 3 > maxVerts || ci.length / 3 >= maxTris) flush();
      for (let k = 0; k < 3; k++) {
        const o = idx[t * 3 + k];
        let q = map.get(o);
        if (q === undefined) {
          q = cp.length / 3; map.set(o, q);
          cp.push(pos[o * 3], pos[o * 3 + 1], pos[o * 3 + 2]);
          cn.push(nrm[o * 3], nrm[o * 3 + 1], nrm[o * 3 + 2]);
          ct.push(uv[o * 2], uv[o * 2 + 1]);
        }
        ci.push(q);
      }
    }
    flush();
    if (out.length === 1) out[0].name = name;
    return out;
  }
}

export function computeNormals(pos, idx) {
  const nrm = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ax = pos[b] - pos[a], ay = pos[b + 1] - pos[a + 1], az = pos[b + 2] - pos[a + 2];
    const bx = pos[c] - pos[a], by = pos[c + 1] - pos[a + 1], bz = pos[c + 2] - pos[a + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;   // area-weighted
    nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz;
    nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz;
    nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz;
  }
  for (let v = 0; v < nrm.length; v += 3) {
    const l = Math.hypot(nrm[v], nrm[v + 1], nrm[v + 2]);
    if (l > 1e-12) { nrm[v] /= l; nrm[v + 1] /= l; nrm[v + 2] /= l; } else { nrm[v] = 0; nrm[v + 1] = 1; nrm[v + 2] = 0; }
  }
  return nrm;
}

export function meshBounds(meshes) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) {
    const p = m.pos;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
    }
  }
  if (min[0] === Infinity) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

/** Seeded PRNG, so textures and hills come out the same on every run. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
