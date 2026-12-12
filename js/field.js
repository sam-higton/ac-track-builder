// Two spatial helpers the generators lean on:
//  - PavedField: how far a point is outside the nearest paved surface (road, kerb, pit lane).
//  - BaseHeight: a smooth ground height everywhere, blended from the road's cross-section planes.

const KEY = 4096;

export class PavedField {
  constructor(cell = 24) {
    this.cell = cell;
    this.map = new Map();
    this.ribbons = [];
  }

  /** path: resampled centreline; extL / extR: paved half-widths to the left / right, per sample (plan view). */
  addRibbon(path, extL, extR) {
    const id = this.ribbons.length;
    this.ribbons.push({ path, extL, extR });
    const c = this.cell;
    for (let i = 0; i < path.n; i++) {
      const key = Math.floor(path.x[i] / c) * KEY + Math.floor(path.z[i] / c);
      let list = this.map.get(key);
      if (!list) { list = []; this.map.set(key, list); }
      list.push(id, i);
    }
    return id;
  }

  /**
   * Nearest paved surface to (px,pz). Returns null when nothing is within about one cell.
   * e: distance outside the paved area (negative inside); d: signed lateral offset from that
   * ribbon's centreline (+ = left); i,f: segment and fraction along it.
   */
  query(px, pz) {
    const c = this.cell, gx = Math.floor(px / c), gz = Math.floor(pz / c);
    const nr = this.ribbons.length;
    const bestD = this._bd || (this._bd = []), bestI = this._bi || (this._bi = []);
    for (let r = 0; r < nr; r++) { bestD[r] = Infinity; bestI[r] = -1; }
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const list = this.map.get((gx + ox) * KEY + (gz + oz));
      if (!list) continue;
      for (let k = 0; k < list.length; k += 2) {
        const r = list[k], i = list[k + 1], P = this.ribbons[r].path;
        const dx = P.x[i] - px, dz = P.z[i] - pz, d2 = dx * dx + dz * dz;
        if (d2 < bestD[r]) { bestD[r] = d2; bestI[r] = i; }
      }
    }
    let out = null;
    for (let r = 0; r < nr; r++) {
      const i = bestI[r];
      if (i < 0) continue;
      const rb = this.ribbons[r], P = rb.path, n = P.n;
      let res = null;
      const prev = P.closed ? (i - 1 + n) % n : i - 1, next = P.closed ? (i + 1) % n : i + 1;
      if (prev >= 0) res = segEval(rb, prev, i, px, pz);
      if (next < n) { const b = segEval(rb, i, next, px, pz); if (!res || b.dist2 < res.dist2) res = b; }
      if (res && (!out || res.e < out.e)) { res.ribbon = r; out = res; }
    }
    return out;
  }

  dist(px, pz) {
    const q = this.query(px, pz);
    return q ? q.e : Infinity;
  }
}

function segEval(rb, a, b, px, pz) {
  const P = rb.path;
  const ax = P.x[a], az = P.z[a], dx = P.x[b] - ax, dz = P.z[b] - az;
  const len2 = dx * dx + dz * dz || 1e-12, len = Math.sqrt(len2);
  const fr = ((px - ax) * dx + (pz - az) * dz) / len2;
  const f = fr < 0 ? 0 : fr > 1 ? 1 : fr;
  const qx = ax + dx * f, qz = az + dz * f;
  const rx = px - qx, rz = pz - qz;
  const dist2 = rx * rx + rz * rz;
  const side = rx * dz - rz * dx;                 // > 0 : left of travel
  const dist = Math.sqrt(dist2);
  const d = side >= 0 ? dist : -dist;
  const ext = side >= 0 ? rb.extL[a] + (rb.extL[b] - rb.extL[a]) * f : rb.extR[a] + (rb.extR[b] - rb.extR[a]) * f;
  let e = dist - ext;
  if (!P.closed && ((a === 0 && fr < 0) || (b === P.n - 1 && fr > 1))) {
    // Past the end of an open ribbon: the paved area stops at its last cross-section.
    const along = Math.abs(fr - f) * len;
    const lat = Math.abs((px - ax) * dz - (pz - az) * dx) / len;
    e = lat <= ext ? along : Math.hypot(lat - ext, along);
  }
  return { e, d, i: a, b, f, dist2, x: qx, z: qz };
}

/**
 * Ground height blended from the road: every coarse centreline sample contributes its own
 * cross-section plane (held flat beyond the road edges), weighted by 1 / distance^4.
 * Near the road this reproduces the road surface; far away it fades smoothly between
 * whatever parts of the track are nearest.
 */
export class BaseHeight {
  constructor(D, spacing = 4) {
    const P = D.path, n = P.n;
    const stride = Math.max(1, Math.round(spacing / P.ds));
    const m = Math.ceil(n / stride);
    this.m = m;
    this.x = new Float64Array(m); this.z = new Float64Array(m); this.y = new Float64Array(m);
    this.nx = new Float64Array(m); this.nz = new Float64Array(m);
    this.half = new Float64Array(m); this.tan = new Float64Array(m);
    let sumHalf = 0;
    for (let k = 0; k < m; k++) {
      const i = Math.min(n - 1, k * stride);
      this.x[k] = P.x[i]; this.z[k] = P.z[i]; this.y[k] = D.Y[i];
      this.nx[k] = P.nx[i]; this.nz[k] = P.nz[i];
      this.half[k] = D.half[i]; this.tan[k] = D.tanB[i];
      sumHalf += D.half[i];
    }
    this.avgHalf = sumHalf / m;
    this.minDist = 0;       // set by every eval(): distance to the nearest coarse centreline sample
  }

  eval(px, pz) {
    const { m, x, z, y, nx, nz, half, tan } = this;
    let sw = 0, sh = 0, dmin = Infinity;
    for (let k = 0; k < m; k++) {
      const dx = px - x[k], dz = pz - z[k];
      const d2 = dx * dx + dz * dz;
      if (d2 < dmin) dmin = d2;
      let lat = dx * nx[k] + dz * nz[k];
      const h = half[k];
      if (lat > h) lat = h; else if (lat < -h) lat = -h;
      const w = 1 / ((d2 + 1) * (d2 + 1));
      sw += w; sh += w * (y[k] + lat * tan[k]);
    }
    this.minDist = Math.sqrt(dmin);
    return sh / sw;
  }
}

/** Seeded smooth noise in -1..1 (a few octaves of value noise) for optional background hills. */
export function makeNoise(seed) {
  const hash = (ix, iz) => {
    let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  };
  const value = (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  };
  return (x, z) => {
    let amp = 0.5, sum = 0, norm = 0, f = 1;
    for (let o = 0; o < 4; o++) { sum += amp * (value(x * f, z * f) * 2 - 1); norm += amp; amp *= 0.5; f *= 2.03; }
    return sum / norm;
  };
}
