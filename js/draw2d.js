// Shared top-down drawing helpers (editor, track map, preview images).

/**
 * Add a ribbon (a path with paved half-widths to the left and right) to the current canvas path.
 * Closed ribbons become two rings - fill them with the 'evenodd' rule.
 * map(x, z) -> [px, py]
 */
export function traceRibbon(ctx, path, extL, extR, map) {
  const n = path.n;
  const L = i => typeof extL === 'number' ? extL : extL[i];
  const R = i => typeof extR === 'number' ? extR : extR[i];
  const left = i => map(path.x[i] + path.nx[i] * L(i), path.z[i] + path.nz[i] * L(i));
  const right = i => map(path.x[i] - path.nx[i] * R(i), path.z[i] - path.nz[i] * R(i));
  if (path.closed) {
    for (const edge of [left, right]) {
      for (let i = 0; i < n; i++) { const p = edge(i); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
      ctx.closePath();
    }
  } else {
    for (let i = 0; i < n; i++) { const p = left(i); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
    for (let i = n - 1; i >= 0; i--) { const p = right(i); ctx.lineTo(p[0], p[1]); }
    ctx.closePath();
  }
}

export function traceCentre(ctx, path, map) {
  for (let i = 0; i < path.n; i++) { const p = map(path.x[i], path.z[i]); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
  if (path.closed) ctx.closePath();
}

/** Bounds of everything paved, in world metres. */
export function pavedBounds(D) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const add = (path, r) => {
    for (let i = 0; i < path.n; i++) {
      const h = typeof r === 'number' ? r : r[i];
      if (path.x[i] - h < minX) minX = path.x[i] - h; if (path.x[i] + h > maxX) maxX = path.x[i] + h;
      if (path.z[i] - h < minZ) minZ = path.z[i] - h; if (path.z[i] + h > maxZ) maxZ = path.z[i] + h;
    }
  };
  if (D.ok) add(D.path, D.half);
  if (D.pit) add(D.pit.path, D.pit.width);
  if (minX === Infinity) return { minX: -50, maxX: 50, minZ: -50, maxZ: 50 };
  return { minX, maxX, minZ, maxZ };
}

/** A map() that fits the given world bounds inside a w x h image with padding, keeping the aspect ratio. */
export function fitMap(b, w, h, pad) {
  const sw = b.maxX - b.minX || 1, sh = b.maxZ - b.minZ || 1;
  const scale = Math.min((w - 2 * pad) / sw, (h - 2 * pad) / sh);
  const ox = (w - sw * scale) / 2, oy = (h - sh * scale) / 2;
  const map = (x, z) => [ox + (x - b.minX) * scale, oy + (z - b.minZ) * scale];
  map.scale = scale;
  return map;
}
