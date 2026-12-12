// The height of whatever you would be standing on at a point: the road, the pit lane, or the grass
// (verge near the paving, terrain further out). Barriers, scenery and painted ground all sit on it.

import { smoothstep } from './spline.js';

/**
 * @param ctx       { field (road = ribbon 0, pit lane = ribbon 1), base, pitGeo }
 * @param heightAt  (x, z) -> height of the terrain mesh there, or null outside it; leave out when there is no terrain
 * @returns { probe(x, z) -> { y, e, paved }, at(x, z) -> y }
 *          e: metres outside the nearest paving (negative on it); paved: 0 grass, 1 road or kerb, 2 pit lane
 */
export function makeGround(project, D, ctx, heightAt = null) {
  const { field, base, pitGeo } = ctx;
  const V = project.terrain.verge, grass = project.terrain.enabled;
  const pitDs = D.pit ? D.pit.path.ds : 1;
  const lerp = (arr, q) => arr[q.i] + (arr[q.b] - arr[q.i]) * q.f;
  const probe = (px, pz) => {
    const q = field.query(px, pz);
    const pit = !!q && q.ribbon === 1 && !!pitGeo, pitS = pit ? (q.i + q.f) * pitDs : 0;
    if (q && q.e <= 0) {
      if (pit) return { y: pitGeo.surfAt(pitS, q.d)[1], e: q.e, paved: 2 };
      return { y: lerp(D.Y, q) + q.d * lerp(D.tanB, q), e: q.e, paved: 1 };
    }
    let y = heightAt ? heightAt(px, pz) : null;
    const e = q ? q.e : Infinity;
    if (q && (!grass || e < V || y == null)) {
      // the verge: from the height of the paved edge towards the lie of the land, as road.js builds it
      const sd = q.d >= 0 ? 1 : -1, inner = Math.max(0, Math.abs(q.d) - q.e);
      const edge = pit ? pitGeo.surfAt(pitS, sd * inner)[1] : lerp(D.Y, q) + sd * inner * lerp(D.tanB, q);
      const f = Math.min(1, e / V);
      const v = edge + (base.eval(px, pz) - edge) * f - (grass ? 0.3 * smoothstep(0.5, 1, f) : 0);
      y = y == null ? v : Math.max(y, v);
    }
    if (y == null) y = base.eval(px, pz);
    return { y, e, paved: 0 };
  };
  return { probe, at: (px, pz) => probe(px, pz).y };
}
