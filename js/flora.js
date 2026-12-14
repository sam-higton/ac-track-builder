// Trees and shrubs of Western Australia: the bush round Perth and the south-west. They are painted
// into a picture of their own (eight kinds by four individuals each), which only goes into a track
// that plants one of them.
//
//   jarrah     a tall rough-barked eucalypt (jarrah, marri): a long bare trunk, leaves in clumps on the limb ends
//   whitegum   a pale smooth-barked gum (tuart, wandoo, lemon-scented gum): slimmer, taller, more open
//   paperbark  a stout cream trunk, often two or three stems, under a dense dark crown: swamps and lakesides
//   sheoak     wispy, drooping grey-green needles on a dark trunk
//   banksia    a low gnarled tree with stiff leaves and yellow flower cones: the sandplain's own
//   grasstree  a black trunk, a ball of grass-like leaves over a skirt of dead ones, often a flower spike
//   scrub      knee- to head-high bushes, some in yellow flower
//   christmas  the WA Christmas tree (Nuytsia): covered in orange blossom in December
//
// `top` is the share of a kind's square that is left empty above it (a bush is wider than it is tall);
// `solid` is half the height of what a car hits (0: nothing, it is brushed aside).

export const AU_SHAPES = {
  jarrah:    { atlas: 'treeAu', row: 0, width: 0.86, tall: 1.5 },
  whitegum:  { atlas: 'treeAu', row: 1, width: 0.72, tall: 1.7 },
  paperbark: { atlas: 'treeAu', row: 2, width: 0.84, tall: 0.8 },
  sheoak:    { atlas: 'treeAu', row: 3, width: 0.56, tall: 1.05 },
  banksia:   { atlas: 'treeAu', row: 4, width: 0.8,  tall: 0.6,  top: 0.25 },
  grasstree: { atlas: 'treeAu', row: 5, width: 0.56, tall: 0.28, top: 0.3,  solid: 0.6 },
  scrub:     { atlas: 'treeAu', row: 6, width: 1,    tall: 0.16, top: 0.5,  solid: 0 },
  christmas: { atlas: 'treeAu', row: 7, width: 0.86, tall: 0.7 }
};
export const AU_ROWS = 8;

const PAL = {
  jarrah:    { dark: [24, 38, 22], light: [124, 140, 82],  bark: [86, 72, 62] },
  whitegum:  { dark: [38, 52, 34], light: [152, 166, 112], bark: [220, 212, 196] },
  paperbark: { dark: [22, 40, 24], light: [104, 134, 80],  bark: [212, 202, 184] },
  sheoak:    { dark: [30, 42, 32], light: [116, 132, 100], bark: [66, 56, 50] },
  banksia:   { dark: [22, 38, 20], light: [118, 138, 72],  bark: [80, 72, 64] },
  grasstree: { dark: [44, 78, 36], light: [150, 176, 88],  bark: [38, 33, 30] },
  scrub:     { dark: [36, 46, 28], light: [138, 146, 92],  bark: [96, 80, 62] },
  christmas: { dark: [18, 40, 24], light: [84, 122, 70],   bark: [112, 104, 96] }
};
const CONE = { dark: [150, 96, 18], light: [240, 196, 64] };          // a banksia's flower
const BLOSSOM = { dark: [172, 86, 6], light: [252, 186, 44] };        // Nuytsia
const WATTLE = { dark: [176, 150, 20], light: [246, 226, 84] };       // scrub in flower
const TAU = Math.PI * 2;

/** Leaves in layers inside an oval: the back of the crown dark, the front lit. layers: [count, r0, r1, base, reach]. */
function crown(T, cx, cy, rx, ry, layers, squash = 0.86, contrast = 0.34) {
  const { r, K, C, leaf } = T;
  for (const [count, r0, r1, base, reach] of layers) {
    for (let j = 0; j < count; j++) {
      const a = r() * TAU, q = Math.sqrt(r()) * reach, rad = (r0 + r() * (r1 - r0)) * K;
      const x = cx + Math.cos(a) * q * Math.max(2, rx - rad * 0.7), y = cy + Math.sin(a) * q * Math.max(2, ry - rad * 0.7);
      leaf(x, y, rad, rad * squash, base + 0.26 * (1 - y / (C * 0.8)) + (r() - 0.5) * 0.12, contrast);
    }
  }
}

/** A loose bunch of leaves round a point, wider than deep, as they hang on the end of a gum's limb. */
function clump(T, x, y, size, base, count, leafSize, pal) {
  const { r, K, leaf } = T;
  for (let k = 0; k < count; k++) {
    const a = r() * TAU, q = Math.sqrt(r()) * size, rad = leafSize * (1 + r() * 0.8) * K;
    leaf(x + Math.cos(a) * q * 1.25, y + Math.sin(a) * q * 0.72, rad, rad * 0.78, base - 0.1 * Math.sin(a) + (r() - 0.5) * 0.14, 0.34, pal);
  }
}

/** A eucalypt: a bare trunk to a fork, a few long limbs with an elbow in each, leaves in clumps on their ends. */
function gum(T, o) {
  const { r, K, C, cxm, half, limb, pal } = T, lean = (r() - 0.5) * 14 * K;
  const forkY = (o.fork + r() * 14) * K, fx = cxm + lean * 0.5, n = o.limbs + Math.floor(r() * 2), ends = [], twigs = [];
  for (let j = 0; j < n; j++) {
    // long limbs and short ones, so the crown has leaves at every height above the fork
    const a = -Math.PI / 2 + (j - (n - 1) / 2) * o.spread + (r() - 0.5) * 0.22, L = o.reach * (0.55 + 0.55 * r()) * K;
    const reachX = half - (o.clump * 1.5 + 6) * K;
    const x = Math.max(cxm - reachX, Math.min(cxm + reachX, fx + Math.cos(a) * L)), y = Math.max((o.clump + 12) * K, forkY + Math.sin(a) * L);
    ends.push({ x, y });
  }
  // the tallest limb reaches the top of the picture (the tree is as tall as it is said to be); the others stretch with it
  const topY = (o.clump + 12) * K, high = Math.min(...ends.map(e => e.y)), stretch = (forkY - topY) / Math.max(1, forkY - high);
  for (const e of ends) {
    e.y = Math.max(topY, forkY - (forkY - e.y) * stretch);
    e.mx = fx + (e.x - fx) * 0.5 + (r() - 0.5) * 12 * K; e.my = forkY + (e.y - forkY) * 0.52 + (r() - 0.5) * 8 * K;
  }
  for (const e of ends) {
    const x = Math.max(cxm - half + 24 * K, Math.min(cxm + half - 24 * K, e.mx + (r() - 0.5) * 44 * K));
    twigs.push({ x, y: Math.max((o.clump + 10) * K, e.my - (12 + r() * 26) * K), from: e });
  }
  for (const e of ends) clump(T, e.x, e.y, o.clump * 1.1 * K, 0.2, o.count, o.leaf);                          // the far side of each bunch
  limb(cxm, C - 1, cxm, C - 1 - 12 * K, o.trunk * 1.55 * K, o.trunk * K, pal.bark, o.flecks);                // the flare at the foot
  limb(cxm, C - 1, fx, forkY, o.trunk * K, o.trunk * 0.74 * K, pal.bark, o.flecks);
  for (const e of ends) {
    limb(fx, forkY, e.mx, e.my, o.trunk * 0.62 * K, o.trunk * 0.4 * K, pal.bark, o.flecks);
    limb(e.mx, e.my, e.x, e.y, o.trunk * 0.4 * K, 0.9 * K, pal.bark, o.flecks);
  }
  for (const t of twigs) limb(t.from.mx, t.from.my, t.x, t.y, 1.5 * K, 0.65 * K, pal.bark, o.flecks);
  for (const e of ends) clump(T, e.x, e.y - 4 * K, o.clump * K, 0.46, Math.round(o.count * 0.8), o.leaf);
  for (const t of twigs) clump(T, t.x, t.y - 2 * K, o.clump * 0.66 * K, 0.44, Math.round(o.count * 0.5), o.leaf * 0.9);
  for (const e of ends) clump(T, e.x - 3 * K, e.y - o.clump * 0.4 * K, o.clump * 0.6 * K, 0.68, Math.round(o.count * 0.35), o.leaf * 0.8);   // where the sun catches it
}

const PAINT = {
  jarrah: T => gum(T, { fork: 156, limbs: 5, spread: 0.29, reach: 112, clump: 30, count: 22, leaf: 7.4, trunk: 5.6, flecks: 34 }),
  whitegum: T => gum(T, { fork: 132, limbs: 4, spread: 0.3, reach: 100, clump: 22, count: 13, leaf: 5.6, trunk: 4.5, flecks: 26 }),

  paperbark(T) {
    const { r, K, C, cxm, half, leaf, limb, pal } = T, lean = (r() - 0.5) * 12 * K;
    const cx = cxm + lean, cy = (106 + r() * 10) * K, rx = half - 8 * K, ry = (76 + r() * 10) * K;
    for (let j = 0, n = 2 + Math.floor(r() * 2); j < n; j++) {          // two or three stems, pale and flaky
      const off = (j - (n - 1) / 2) * 9 * K;
      limb(cxm + off * 0.6, C - 1, cx + off * 2.2 + (r() - 0.5) * 8 * K, cy + ry * 0.2, (5.2 + r()) * K, 2.8 * K, pal.bark, 46);
    }
    // a crown of two or three lumps rather than one ball
    const lumps = [[cx - rx * 0.3, cy + 10 * K, rx * 0.7, ry * 0.8], [cx + rx * 0.3, cy - 4 * K + (r() - 0.5) * 16 * K, rx * 0.7, ry * 0.86], [cx + (r() - 0.5) * rx * 0.4, cy - ry * 0.3, rx * 0.6, ry * 0.7]];
    for (const [base, r0, r1, count] of [[0.16, 15, 24, 20], [0.36, 10, 17, 30], [0.54, 6, 12, 28]]) for (const l of lumps) crown(T, l[0], l[1], l[2], l[3], [[count, r0, r1, base, 1]]);
    for (let j = 0; j < 14; j++) {                                          // its lower branches weep
      let x = cx + (r() - 0.5) * 2 * (rx - 8 * K), y = cy + ry * (0.45 + 0.35 * r());
      for (let k = 0, n = 3 + Math.floor(r() * 3); k < n; k++) { leaf(x, y, 3.6 * K, 4.8 * K, 0.46 - 0.05 * k + (r() - 0.5) * 0.1); x += (r() - 0.5) * 3 * K; y += 6.5 * K; }
    }
  },

  sheoak(T) {
    const { r, K, C, cxm, half, leaf, limb, pal } = T, lean = (r() - 0.5) * 10 * K;
    const top = (34 + r() * 10) * K, rx = half - 10 * K, boughs = [];
    // boughs up the trunk, alternating sides, longest a third of the way up the crown
    for (let j = 0, n = 9 + Math.floor(r() * 3); j < n; j++) {
      const f = 0.3 + 0.66 * (j + r() * 0.8) / n, bx = cxm + lean * f, by = C - 1 + (top - (C - 1)) * f, s = j % 2 ? -1 : 1;
      const L = rx * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, (f - 0.22) * 1.3))) * (0.7 + 0.3 * r());
      boughs.push({ bx, by, x: bx + s * L, y: by - L * 0.3, f });
    }
    boughs.push({ bx: cxm + lean, by: top + 14 * K, x: cxm + lean, y: top, f: 1 });
    // foliage: sprays of fine strands that hang from the boughs; the far ones dark, the near ones catching the light
    const sprays = (per, base) => {
      for (const b of boughs) for (let j = 0; j < per; j++) {
        const t = 0.25 + 0.8 * r();
        let x = b.bx + (b.x - b.bx) * t + (r() - 0.5) * 16 * K, y = b.by + (b.y - b.by) * t + (r() - 0.6) * 14 * K;
        for (let k = 0, n = 5 + Math.floor(r() * 5); k < n && y < 210 * K; k++) {
          leaf(x, y, 2.7 * K, 4.9 * K, base + 0.2 * b.f - 0.03 * k + (r() - 0.5) * 0.12, 0.3);
          x += (r() - 0.5) * 2.6 * K; y += 5.6 * K;
        }
      }
    };
    sprays(9, 0.2);
    limb(cxm, C - 1, cxm + lean, top, (4.4 + r()) * K, 1 * K);
    for (const b of boughs) limb(b.bx, b.by, b.x, b.y, 1.4 * K, 0.5 * K);
    sprays(13, 0.5);
  },

  banksia(T) {
    const { r, K, C, cxm, half, leaf, limb, pal } = T, lean = (r() - 0.5) * 18 * K;
    const p1 = [cxm + (r() - 0.5) * 16 * K, 224 * K], p2 = [cxm + lean + (r() - 0.5) * 12 * K, (192 + r() * 8) * K], ends = [];
    for (let j = 0, n = 3 + Math.floor(r() * 2); j < n; j++) {
      const a = -Math.PI / 2 + (j - (n - 1) / 2) * 0.62 + (r() - 0.5) * 0.3, L = (46 + r() * 26) * K, reachX = half - 22 * K;
      const x = Math.max(cxm - reachX, Math.min(cxm + reachX, p2[0] + Math.cos(a) * L)), y = Math.max(98 * K, p2[1] + Math.sin(a) * L);
      ends.push({ x, y });
    }
    // the highest bunch stands at the top of the picture
    const topY = 96 * K, high = Math.min(...ends.map(e => e.y)), stretch = (p2[1] - topY) / Math.max(1, p2[1] - high);
    for (const e of ends) {
      e.y = Math.max(topY, p2[1] - (p2[1] - e.y) * stretch);
      e.mx = p2[0] + (e.x - p2[0]) * 0.5 + (r() - 0.5) * 14 * K; e.my = p2[1] + (e.y - p2[1]) * 0.45 + (r() - 0.5) * 8 * K;
    }
    crown(T, cxm + lean, 134 * K, half - 12 * K, 42 * K, [[34, 9, 13, 0.16, 1]], 0.8, 0.46);     // the far side of a wide, low canopy
    limb(cxm, C - 1, p1[0], p1[1], 6.4 * K, 5.2 * K, pal.bark, 34);                                // a short crooked trunk
    limb(p1[0], p1[1], p2[0], p2[1], 5.2 * K, 4 * K, pal.bark, 34);
    for (const e of ends) { limb(p2[0], p2[1], e.mx, e.my, 3.4 * K, 2.2 * K, pal.bark, 34); limb(e.mx, e.my, e.x, e.y, 2.2 * K, 1 * K, pal.bark, 34); }
    for (const e of ends) {
      for (let k = 0; k < 30; k++) {                                                              // stiff leaves, in tight bunches
        const a = r() * TAU, q = Math.sqrt(r()) * 31 * K, rad = (5 + r() * 3.5) * K;
        leaf(e.x + Math.cos(a) * q * 1.2, e.y - 6 * K + Math.sin(a) * q * 0.7, rad, rad * 0.8, 0.44 - 0.12 * Math.sin(a) + (r() - 0.5) * 0.14, 0.46);
      }
    }
    for (const e of ends) for (let k = 0, n = 1 + Math.floor(r() * 3); k < n; k++) {             // flower cones, standing on the bunches
      leaf(e.x + (r() - 0.5) * 34 * K, e.y - (8 + r() * 18) * K, 2.7 * K, 6.4 * K, 0.5 + r() * 0.35, 0.3, CONE);
    }
  },

  grasstree(T) {
    // (the first of the four is the tallest there is: a long trunk and a full spike, to the top of the picture)
    const { r, K, C, cxm, limb, pal, col } = T, lean = (r() - 0.5) * 8 * K, trunkH = (col ? 44 + r() * 32 : 74) * K, top = C - 1 - trunkH;
    const forked = col > 0 && r() < 0.4, heads = forked ? [[cxm + lean - 17 * K, top - 4 * K], [cxm + lean + 18 * K, top + 3 * K]] : [[cxm + lean, top]];
    if (forked) {
      const fy = C - 1 - trunkH * 0.55;
      limb(cxm, C - 1, cxm + lean * 0.5, fy, 8.6 * K, 8 * K);
      for (const h of heads) limb(cxm + lean * 0.5, fy, h[0], h[1], 7 * K, 6.2 * K);
    } else limb(cxm, C - 1, cxm + lean, top, 8.6 * K, 7.4 * K);
    const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    // a leaf: straight out of the head, then bending over under its own weight
    const needle = (hx, hy, a, len, c) => {
      const ex = hx + Math.cos(a) * len * 0.62, ey = hy + Math.sin(a) * len * 0.62, droop = 0.2 + 0.45 * Math.abs(Math.cos(a)), b = a + (Math.cos(a) >= 0 ? droop : -droop);
      limb(hx, hy, ex, ey, 0.75 * K, 0.6 * K, c);
      limb(ex, ey, ex + Math.cos(b) * len * 0.42, ey + Math.sin(b) * len * 0.42, 0.6 * K, 0.5 * K, c);
    };
    for (const [hx, hy] of heads) {
      const reach = forked ? 0.8 : 1;
      for (let k = 0; k < 46; k++) {                                         // the skirt of dead leaves, hanging down the trunk
        const side = r() < 0.5 ? -1 : 1, down = 0.25 + r() * 1.05, a = side > 0 ? down : Math.PI - down;
        needle(hx, hy, a, (30 + r() * 16) * K * reach, mix([104, 82, 52], [160, 134, 84], r()));
      }
      for (let k = 0; k < 170; k++) {                                        // the live ones: a ball of them, the upper ones lit
        const a = -Math.PI * (0.02 + 0.96 * r()) + (r() < 0.2 ? 0.35 : 0), up = Math.max(0, -Math.sin(a));
        needle(hx, hy, a, (42 + r() * 18) * K * reach, mix(pal.dark, pal.light, Math.min(1, 0.15 + 0.5 * up + 0.5 * r())));
      }
      if (!col || r() < 0.62) {                                              // a flower spike, taller than the plant
        const tall = (col ? 64 + r() * 30 : 96) * K * reach, sx = hx + (r() - 0.5) * 6 * K;
        limb(hx, hy, sx, hy - tall, 1.4 * K, 1.2 * K, [116, 96, 58]);
        limb(hx + (sx - hx) * 0.45, hy - tall * 0.45, sx, hy - tall, 2.6 * K, 1.9 * K, [72, 54, 36]);
      }
    }
  },

  scrub(T) {
    const { r, K, C, cxm, half, leaf, limb, pal, col } = T, n = 2 + Math.floor(r() * 2), flower = r() < 0.5, domes = [], big = Math.floor(r() * n);
    for (let j = 0; j < n; j++) {
      // (a bush is half as tall again as ry; the biggest of the first picture fills its height)
      const rx = (32 + r() * 18) * K, ry = (j === big ? (col ? 58 + r() * 18 : 76) : 36 + r() * 30) * K, reachX = half - rx - 8 * K;
      const x = Math.max(cxm - reachX, Math.min(cxm + reachX, cxm + (j - (n - 1) / 2) * 50 * K + (r() - 0.5) * 16 * K));
      domes.push({ x, rx, ry, cy: C - 1 - ry * 0.5 });
    }
    for (const d of domes) for (let k = 0; k < 5; k++) limb(d.x + (r() - 0.5) * 10 * K, C - 1, d.x + (r() - 0.5) * d.rx * 1.4, C - 1 - d.ry * (0.5 + 0.5 * r()), 1.4 * K, 0.6 * K);
    const layer = (count, r0, r1, base, p) => {
      for (const d of domes) for (let k = 0; k < count; k++) {
        const a = r() * TAU, q = Math.sqrt(r()), rad = (r0 + r() * (r1 - r0)) * K;
        const x = d.x + Math.cos(a) * q * (d.rx - rad * 0.6), y = Math.min(C - 3 - rad * 0.5, d.cy + Math.sin(a) * q * (d.ry - rad * 0.6));
        leaf(x, y, rad, rad * 0.86, base + 0.3 * (1 - (y - (C - 1 - d.ry * 1.5)) / (d.ry * 1.5)) + (r() - 0.5) * 0.14, 0.36, p);
      }
    };
    layer(26, 7, 11, 0.12); layer(42, 5, 8, 0.3); layer(36, 3.5, 6, 0.46);
    if (flower) layer(30, 1.8, 3, 0.5, WATTLE);
  },

  christmas(T) {
    const { r, K, C, cxm, half, leaf, limb, pal } = T, lean = (r() - 0.5) * 12 * K;
    const cx = cxm + lean, cy = (104 + r() * 10) * K, rx = half - 8 * K, ry = (80 + r() * 8) * K, fork = cy + ry * (0.4 + 0.15 * r());
    limb(cxm, C - 1, cxm, C - 1 - 12 * K, 9.5 * K, 6 * K);
    limb(cxm, C - 1, cxm + lean * 0.5, fork, (6 + 2 * r()) * K, 4.4 * K);
    for (let j = 0, n = 3 + Math.floor(r() * 2); j < n; j++) {
      const a = -Math.PI / 2 + (j - (n - 1) / 2) * 0.55 + (r() - 0.5) * 0.3, L = ry * (0.7 + 0.4 * r());
      limb(cxm + lean * 0.5, fork, cxm + lean * 0.5 + Math.cos(a) * L, fork + Math.sin(a) * L, 3.4 * K, 1.1 * K);
    }
    crown(T, cx, cy, rx, ry, [[50, 17, 26, 0.16, 1], [66, 11, 18, 0.34, 1], [44, 7, 12, 0.5, 0.96]]);
    for (let k = 0; k < 120; k++) {                                          // blossom, thickest on top and towards the light
      const a = r() * TAU, q = Math.sqrt(r()) * 0.97, rad = (4 + r() * 5) * K;
      const x = cx + Math.cos(a) * q * (rx - rad), y = cy + Math.sin(a) * q * (ry - rad);
      if ((y - (cy - ry)) / (2 * ry) > 0.35 + 0.6 * r()) continue;
      leaf(x, y, rad, rad * 0.8, 0.45 + r() * 0.4, 0.3, BLOSSOM);
    }
  }
};

/**
 * The picture: AU_ROWS kinds (rows) by `variants` individuals (columns), each in a square of `cell`
 * pixels with its foot at the bottom middle. Alpha cuts the outline out; the colour under the clear
 * texels is leaf green too, so the edges do not go dark when the picture is shrunk.
 */
export function makeTreeAu({ mulberry32, tileNoise, cell: C, variants }) {
  const W = C * variants, H = C * AU_ROWS, K = C / 256, M = C - 1;      // K: the sizes above are for a 256-pixel tree
  const data = new Uint8ClampedArray(W * H * 4), r = mulberry32(733);
  const fine = tileNoise(r, C, C, 118), mid = tileNoise(r, C, C, 30);
  const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
  for (const [type, shape] of Object.entries(AU_SHAPES)) {
    for (let col = 0; col < variants; col++) {
      const X0 = col * C, Y0 = shape.row * C, half = C * shape.width / 2, pal = PAL[type];
      const tint = [0.92 + 0.16 * r(), 0.94 + 0.12 * r(), 0.86 + 0.28 * r()];
      const ox = Math.floor(r() * C), oy = Math.floor(r() * C);
      const noise = (arr, x, y) => arr[((y + oy) & M) * C + ((x + ox) & M)];
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
        const o = ((Y0 + y) * W + X0 + x) * 4;
        data[o] = (pal.dark[0] + pal.light[0]) / 2 * tint[0]; data[o + 1] = (pal.dark[1] + pal.light[1]) / 2 * tint[1]; data[o + 2] = (pal.dark[2] + pal.light[2]) / 2 * tint[2];
      }
      const xLo = Math.ceil(C / 2 - half + 2), xHi = Math.floor(C / 2 + half - 2), yLo = Math.round((shape.top || 0) * C) + 7;
      const put = (x, y, c0, c1, c2) => { const o = ((Y0 + y) * W + X0 + x) * 4; data[o] = c0; data[o + 1] = c1; data[o + 2] = c2; data[o + 3] = 255; };
      // A cluster of leaves (or petals, in another palette): ragged at the rim, lit from above, dark underneath.
      const leaf = (cx, cy, rx, ry, base, contrast = 0.34, p = pal) => {
        const x0 = Math.max(xLo, Math.floor(cx - rx * 1.35)), x1 = Math.min(xHi, Math.ceil(cx + rx * 1.35));
        const y0 = Math.max(yLo, Math.floor(cy - ry * 1.35)), y1 = Math.min(C - 1, Math.ceil(cy + ry * 1.35));
        const tn = p === pal ? tint : [1, 1, 1];
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) / rx, dy = (y - cy) / ry, f = noise(fine, x, y), m = noise(mid, x, y);
          const d = Math.hypot(dx, dy) + (f - 0.5) * 0.6 + (m - 0.5) * 0.4;
          if (d > 1 || (d > 0.6 && f > 0.72)) continue;                       // sky between the outermost leaves
          const t = clamp01(base - contrast * dy - 0.12 * dx + (f - 0.5) * 0.44 + (m - 0.5) * 0.2);
          put(x, y, (p.dark[0] + (p.light[0] - p.dark[0]) * t) * tn[0], (p.dark[1] + (p.light[1] - p.dark[1]) * t) * tn[1], (p.dark[2] + (p.light[2] - p.dark[2]) * t) * tn[2]);
        }
      };
      // A length of trunk, branch or grass-tree leaf, w0 wide (half width) at its start and w1 at its end:
      // round, lit from the left; `flecks` darkens patches of it by that much (flaking or mottled bark).
      const limb = (ax, ay, bx, by, w0, w1, c = pal.bark, flecks = 0) => {
        const pad = Math.max(w0, w1) + 1, dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
        const x0 = Math.max(xLo, Math.floor(Math.min(ax, bx) - pad)), x1 = Math.min(xHi, Math.ceil(Math.max(ax, bx) + pad));
        const y0 = Math.max(yLo, Math.floor(Math.min(ay, by) - pad)), y1 = Math.min(C - 1, Math.ceil(Math.max(ay, by) + pad));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)), px = ax + dx * f, py = ay + dy * f, w = w0 + (w1 - w0) * f;
          if (Math.hypot(x - px, y - py) > w) continue;
          const side = (x - px) / (w || 1);
          let v = -22 * side - 10 * Math.abs(side) + (noise(fine, x, y * 3) - 0.5) * 30;
          if (flecks && noise(mid, x * 3, y * 9) > 0.66) v -= flecks;
          put(x, y, c[0] + v, c[1] + v, c[2] + v);
        }
      };
      PAINT[type]({ r, K, C, cxm: C / 2, half, leaf, limb, pal, col });
    }
  }
  return { w: W, h: H, data };
}
