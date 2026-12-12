// Kerbs: what kinds there are, how each is shaped, and the ones a layout keeps by hand.
//
// A layout's kerbs are either automatic (layout.kerbs is null: found from the corners every time
// the track changes, see computeKerbs in road.js) or kept by hand (layout.kerbs is a list). A kerb
// kept by hand is { side: 'left' | 'right', type, width (m), a: { x, z }, b: { x, z } }: it runs
// along that edge of the track from the point nearest a to the point nearest b, the way the lap
// goes. The two ends are places in the world rather than distances round the lap, so a kerb stays
// at its corner when the track is reshaped somewhere else.

import { projectToPath, pathAt } from './spline.js';

export const KERB_TYPES = { painted: 'Painted (flat)', normal: 'Normal', raised: 'Raised', sausage: 'Sausage' };
export const KERB_KEYS = Object.keys(KERB_TYPES);
export const MAX_KERBS = 400;            // kept by hand, per layout
export const KERB_MIN_LENGTH = 3;        // metres
export const KERB_WIDTH = [0.4, 3];      // narrowest and widest (m)

/**
 * The cross-section of each kind at its full width, from the edge of the road outwards:
 * [share of the width, height above the road surface (m)].
 *   painted  paint on flat tarmac: nothing to feel
 *   normal   a low ramp, highest in the middle
 *   raised   climbs to 8.5 cm near the back and drops away behind: it unsettles a car that uses all of it
 *   sausage  a normal kerb with a yellow hump along its outer part, to keep cars off it altogether
 */
export const KERB_PROFILE = {
  painted: [[0, 0], [1, 0]],
  normal: [[0, 0], [0.5, 0.035], [1, 0.02]],
  raised: [[0, 0], [0.45, 0.05], [0.85, 0.085], [1, 0.03]],
  sausage: [[0, 0], [0.5, 0.035], [1, 0.02]]
};
/** The hump of a sausage kerb: how wide and tall it is, and how far its outer foot is in from the back of the kerb (m). */
export const SAUSAGE = { width: 0.42, height: 0.11, inset: 0.06 };

/** Height of a kerb's cross-section a share u (0..1) of the way across. */
export function profileHeight(type, u) {
  const p = KERB_PROFILE[type] || KERB_PROFILE.normal;
  for (let k = 1; k < p.length; k++) if (u <= p[k][0]) return p[k - 1][1] + (p[k][1] - p[k - 1][1]) * (u - p[k - 1][0]) / (p[k][0] - p[k - 1][0]);
  return p[p.length - 1][1];
}
/** The tallest point of a kind of kerb (m), hump included. */
export const kerbHeight = type => Math.max(...(KERB_PROFILE[type] || KERB_PROFILE.normal).map(q => q[1])) + (type === 'sausage' ? SAUSAGE.height : 0);

const wrap = (s, L) => ((s % L) + L) % L;

/** Where a kerb kept by hand lies on the track as it is now: { from, len } in metres round the lap. */
export function kerbRange(D, k) {
  const P = D.path, L = D.length;
  let sa = projectToPath(P, k.a.x, k.a.z).s, sb = projectToPath(P, k.b.x, k.b.z).s;
  if (!D.closed) { if (sb < sa) [sa, sb] = [sb, sa]; return { from: sa, len: Math.max(0, sb - sa) }; }
  return { from: sa, len: wrap(sb - sa, L) };
}

/** A kerb to keep by hand, from where it lies: side is 1 or 'left', -1 or 'right'. */
export function kerbFromRange(D, side, type, width, from, len) {
  const P = D.path, L = D.length;
  const most = D.closed ? L - P.ds : L, l = Math.max(Math.min(KERB_MIN_LENGTH, most), Math.min(most, len));
  let f = D.closed ? wrap(from, L) : Math.max(0, Math.min(L - l, from));
  const a = pathAt(P, f), b = pathAt(P, D.closed ? wrap(f + l, L) : f + l), r = v => Math.round(v * 100) / 100;
  return {
    side: side === 1 || side === 'left' ? 'left' : 'right',
    type: KERB_TYPES[type] ? type : 'normal',
    width: Math.max(KERB_WIDTH[0], Math.min(KERB_WIDTH[1], Math.round(width * 100) / 100)),
    a: { x: r(a.x), z: r(a.z) }, b: { x: r(b.x), z: r(b.z) }
  };
}

/** The shortest way from arc length s0 to s1 round a closed lap (signed), or simply s1 - s0 on an open track. */
export function alongLap(D, s0, s1) {
  if (!D.closed) return s1 - s0;
  const L = D.length, d = wrap(s1 - s0, L);
  return d > L / 2 ? d - L : d;
}

/** The kerbs of the other direction of travel: ends swapped, sides swapped. */
export const reverseKerbs = list => list.map(k => ({ ...k, side: k.side === 'left' ? 'right' : 'left', a: { ...k.b }, b: { ...k.a } }));
