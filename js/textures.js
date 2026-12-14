// Procedural textures, generated once as plain RGBA pixel arrays. Seeded, so every export gets the
// same images. Pixels are kept as straight (un-premultiplied) RGBA: a canvas would throw away the
// colour of transparent texels, which the alpha decals (rubber, worn verge, grass tint) need.

import { mulberry32 } from './mesh.js';
import { AU_SHAPES, AU_ROWS, makeTreeAu } from './flora.js';

/**
 * Material table shared by the preview and both exporters.
 *   tex    texture name below (no tex = flat colour)
 *   alpha  alpha-blended decal: drawn after everything else, never writes depth
 *   blend  alpha-blended object you can see through (a catch fence), drawn with the decals
 *   cutout the texture's alpha cuts the shape out (a tree): each texel is either there or not
 *   shade  Assetto Corsa shader values that differ from the defaults (ambient, diffuse, specular, specExp)
 */
export const MATERIALS = {
  asphalt:   { tex: 'asphalt', color: [74, 74, 76] },
  pit:       { tex: 'pit', color: [104, 104, 106] },
  runoff:    { tex: 'runoff', color: [96, 98, 102] },
  gravel:    { tex: 'gravel', color: [176, 160, 128] },
  kerb:      { tex: 'kerb', color: [205, 70, 60] },
  sausage:   { tex: 'sausage', color: [226, 184, 44] },
  grass:     { tex: 'grass', color: [80, 104, 48] },
  line:      { tex: 'line', color: [236, 236, 230] },
  start:     { tex: 'start', color: [128, 128, 128] },
  wall:      { tex: 'wall', color: [172, 172, 166] },
  armco:     { tex: 'armco', color: [168, 172, 177], shade: { ambient: 0.45, diffuse: 0.42, specular: 0.15, specExp: 10 } },
  tyres:     { tex: 'tyres', color: [34, 34, 36], shade: { ambient: 0.3, diffuse: 0.35, specular: 0.1, specExp: 8 } },
  hay:       { tex: 'hay', color: [196, 170, 96] },
  clad:      { tex: 'clad', color: [198, 200, 204] },
  roof:      { tex: 'roof', color: [70, 74, 80] },
  dark:      { tex: 'dark', color: [36, 38, 42], shade: { ambient: 0.25, diffuse: 0.2, specular: 0, specExp: 10 } },
  seats:     { tex: 'seats', color: [60, 90, 170] },
  paint:     { tex: 'paint', color: [226, 110, 36] },
  office:    { tex: 'office', color: [204, 200, 190] },
  brick:     { tex: 'brick', color: [150, 86, 66] },
  glass:     { tex: 'glass', color: [96, 128, 150], shade: { ambient: 0.35, diffuse: 0.35, specular: 0.4, specExp: 40 } },
  signs:     { tex: 'signs', color: [40, 76, 150] },
  yellow:    { tex: 'yellow', color: [232, 180, 30], shade: { ambient: 0.4, diffuse: 0.42, specular: 0.12, specExp: 12 } },
  lattice:   { tex: 'lattice', color: [232, 180, 30], cutout: true, shade: { ambient: 0.45, diffuse: 0.4, specular: 0.1, specExp: 12 } },
  concrete:  { tex: 'concrete', color: [168, 166, 160] },
  tree:      { tex: 'tree', color: [60, 96, 44], cutout: true, shade: { ambient: 0.5, diffuse: 0.25, specular: 0, specExp: 10 } },
  treeAu:    { tex: 'treeAu', color: [78, 96, 56], cutout: true, shade: { ambient: 0.5, diffuse: 0.25, specular: 0, specExp: 10 } },
  fence:     { tex: 'fence', color: [150, 155, 160], blend: true, shade: { ambient: 0.25, diffuse: 0.25, specular: 0.1, specExp: 10 } },
  tint:      { tex: 'tint', color: [120, 120, 70], alpha: true },
  wear:      { tex: 'wear', color: [122, 108, 76], alpha: true },
  groove:    { tex: 'groove', color: [26, 26, 28], alpha: true, shade: { ambient: 0.3, diffuse: 0.3, specular: 0.08, specExp: 10 } },
  skid:      { tex: 'groove', color: [26, 26, 28], alpha: true, shade: { ambient: 0.3, diffuse: 0.3, specular: 0.08, specExp: 10 } },
  car_body:  { color: [214, 64, 46] },
  car_glass: { color: [32, 48, 60] },
  car_tyre:  { color: [24, 24, 26] }
};

/**
 * What the ground is: the grass texture, the large patches of colour laid over it (tint) and the worn
 * strip beside the track (wear) each come in these kinds. `bare`: no grass grows on it (no 3D grass in game).
 * The meshes and materials are the same whatever the ground is; only the pictures differ (see groundSkin).
 */
export const GROUND_STYLES = {
  lush:    { label: 'Green grass' },
  dry:     { label: 'Dry summer grass',
    grass: { seed: 41, dark: [104, 104, 54], mid: [146, 136, 74], dry: [182, 164, 100], blades: 110000, straw: 0.5, strawTo: [196, 178, 112] },
    tint: [[96, 106, 50], [190, 172, 106]], wear: [156, 138, 96] },
  sandy:   { label: 'Sandy grass',
    grass: { seed: 43, dark: [112, 112, 62], mid: [150, 140, 84], dry: [176, 160, 104], blades: 62000, straw: 0.45, strawTo: [190, 172, 116], sand: [202, 188, 150], cover: 0.5 },
    tint: [[128, 128, 74], [218, 204, 166]], wear: [204, 190, 154] },
  sand:    { label: 'Sand', bare: true,
    grass: { seed: 47, dark: [128, 122, 78], mid: [160, 148, 98], dry: [180, 164, 112], blades: 7000, straw: 0.7, strawTo: [176, 160, 112], sand: [212, 200, 166], cover: 0.12 },
    tint: [[184, 170, 136], [230, 220, 190]], wear: [214, 202, 170] },
  reddirt: { label: 'Red dirt', bare: true,
    grass: { seed: 53, dark: [120, 104, 60], mid: [160, 138, 82], dry: [186, 162, 100], blades: 12000, straw: 0.75, strawTo: [196, 172, 110], sand: [172, 96, 58], cover: 0.16, pebbles: true },
    tint: [[142, 72, 44], [200, 126, 82]], wear: [156, 90, 58] }
};
/** Which pictures stand in for 'grass', 'tint' and 'wear' on ground of this kind: { grass: 'grass_sandy', ... }, or {} for green grass. */
export const groundSkin = style => (GROUND_STYLES[style] && style !== 'lush' ? { grass: `grass_${style}`, tint: `tint_${style}`, wear: `wear_${style}` } : {});
/** The picture a scene uses where a material names texture `name`. */
export const texOf = (scene, name) => (scene && scene.skin && scene.skin[name]) || name;

/** How many metres one repeat of a world-mapped texture covers. */
export const GRASS_TILE = 8, TINT_TILE = 128, ROAD_TILE = 12, GRAVEL_TILE = 5, RUNOFF_TILE = 10, CONCRETE_TILE = 9;
/** A building's wall textures show one window bay by one storey: this wide and this high (m). */
export const BAY = 3, STOREY = 3;
/** Where the two pictures of the sign texture are: [u0, v0 (top), u1, v1 (bottom)]. */
export const SIGN_UV = { sign: [0, 0.01, 1, 0.49], lights: [0, 0.51, 1, 0.99] };

// The rubber texture's v axis is the amount of rubber: v = GROOVE_V0 is none, GROOVE_V0 + GROOVE_VSPAN the most.
// (It is mirrored about v = 0.5 and flat beyond both ends, so blurred distant copies do not bleed across the wrap.)
const GROOVE_V0 = 0.075, GROOVE_VSPAN = 0.35;
/** Texture v for an amount of rubber between 0 and 1. */
export const grooveV = amount => GROOVE_V0 + GROOVE_VSPAN * (amount < 0 ? 0 : amount > 1 ? 1 : amount);
// Its u axis: the left half is the broad band on the racing line, seen across the track; the right
// half holds GROOVE_MARKS different single tyre marks side by side, each with clear texels either side.
export const GROOVE_BAND_U = [0.012, 0.488], GROOVE_MARKS = 4;
/** The u range across single tyre mark k. */
export const grooveMarkU = k => [0.5 + (k + 0.1) / (2 * GROOVE_MARKS), 0.5 + (k + 0.9) / (2 * GROOVE_MARKS)];

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Smooth noise in 0..1 that repeats exactly over a w x h image, with cx x cy cells (cx != cy gives streaks). */
function tileNoise(rand, w, h, cx, cy = cx) {
  const g = new Float32Array(cx * cy);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / h * cy, iy = Math.floor(fy), ty = fy - iy, uy = ty * ty * (3 - 2 * ty);
    const r0 = (iy % cy) * cx, r1 = ((iy + 1) % cy) * cx;
    for (let x = 0; x < w; x++) {
      const fx = x / w * cx, ix = Math.floor(fx), tx = fx - ix, ux = tx * tx * (3 - 2 * tx);
      const c0 = ix % cx, c1 = (ix + 1) % cx;
      const a = g[r0 + c0], b = g[r0 + c1], c = g[r1 + c0], d = g[r1 + c1];
      out[y * w + x] = a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    }
  }
  return out;
}

/** fn(x, y, px) fills px = [r, g, b, a]; alpha starts at 255 for every pixel. */
function paint(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4), px = [0, 0, 0, 255];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    px[3] = 255;
    fn(x, y, px);
    const o = (y * w + x) * 4;
    data[o] = px[0]; data[o + 1] = px[1]; data[o + 2] = px[2]; data[o + 3] = px[3];
  }
  return { w, h, data };
}

const GENERATORS = {
  // Worn tarmac: fine aggregate, pale stones, soft mottling and faint streaks along the direction of travel (y).
  asphalt() {
    const S = 1024, r = mulberry32(11);
    const low = tileNoise(r, S, S, 4), mid = tileNoise(r, S, S, 26), fine = tileNoise(r, S, S, 170), streak = tileNoise(r, S, S, 72, 4);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      let v = 74 + (low[o] - 0.5) * 8 + (mid[o] - 0.5) * 11 + (fine[o] - 0.5) * 14 + (streak[o] - 0.5) * 9 + (r() - 0.5) * 13;
      const s = r();
      if (s > 0.974) v += 16 + r() * 30; else if (s < 0.035) v -= 14 + r() * 12;
      p[0] = v + 1; p[1] = v; p[2] = v + 2;
    });
  },
  // Pit lane: paler, smoother surface.
  pit() {
    const S = 512, r = mulberry32(23);
    const low = tileNoise(r, S, S, 5), mid = tileNoise(r, S, S, 40), streak = tileNoise(r, S, S, 4, 48);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      let v = 104 + (r() - 0.5) * 18 + (low[o] - 0.5) * 12 + (mid[o] - 0.5) * 10 + (streak[o] - 0.5) * 6;
      if (r() > 0.985) v += 16;
      p[0] = v + 1; p[1] = v; p[2] = v - 1;
    });
  },
  grass: makeGrass,
  kerb() {
    const r = mulberry32(41), wear = tileNoise(r, 64, 256, 6, 10);
    return paint(64, 256, (x, y, p) => {
      const n = (r() - 0.5) * 18 - (wear[y * 64 + x] - 0.3) * 22;
      if (y < 128) { p[0] = 196 + n; p[1] = 44 + n; p[2] = 38 + n; } else { p[0] = 232 + n; p[1] = 232 + n; p[2] = 226 + n; }
    });
  },
  // The hump of a sausage kerb: yellow paint, grubby at the foot and scuffed black along the top where tyres ride over it.
  // x runs across the hump, y along it.
  sausage() {
    const S = 64, r = mulberry32(59), wear = tileNoise(r, S, S, 5), scuff = tileNoise(r, S, S, 3, 14);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x, across = Math.abs((x + 0.5) / S - 0.5) * 2;                 // 0 on the crest, 1 at the feet
      const n = (r() - 0.5) * 14 + (wear[o] - 0.5) * 26;
      const dirt = 0.45 * sstep(0.62, 1, across);
      const black = 0.55 * sstep(0.56, 0.8, scuff[o]) * (1 - sstep(0.25, 0.7, across));
      const k = (1 - dirt) * (1 - black);
      p[0] = (232 + n) * k + 30 * black + 70 * dirt * (1 - black); p[1] = (188 + n) * k + 30 * black + 66 * dirt * (1 - black); p[2] = (36 + n * 0.5) * k + 30 * black + 58 * dirt * (1 - black);
    });
  },
  line() {
    const r = mulberry32(53);
    return paint(16, 16, (x, y, p) => { const v = 236 + (r() - 0.5) * 10; p[0] = v; p[1] = v; p[2] = v - 4; });
  },
  start() {
    const r = mulberry32(59);
    return paint(64, 64, (x, y, p) => {
      const on = (x < 32) !== (y < 32), v = (on ? 236 : 22) + (r() - 0.5) * 10;
      p[0] = v; p[1] = v; p[2] = v;
    });
  },
  // Cast concrete (pit wall).
  wall() {
    const r = mulberry32(67), low = tileNoise(r, 128, 128, 4), stain = tileNoise(r, 128, 128, 14, 3);
    return paint(128, 128, (x, y, p) => {
      let v = 174 + (r() - 0.5) * 18 + (low[y * 128 + x] - 0.5) * 20 - Math.max(0, stain[y * 128 + x] - 0.55) * 60 * (y / 128);
      if (x < 2) v -= 45;                 // joint every panel
      if (y > 100) v -= 22;               // weathered base
      p[0] = v; p[1] = v; p[2] = v - 4;
    });
  },
  // Guard rail steel. Rows 0-191: one 4 m galvanised W-beam panel (x along, y down the beam). Rows 196-255: post steel.
  armco() {
    const W = 512, H = 256, r = mulberry32(71);
    const spangle = tileNoise(r, W, H, 90, 40), run = tileNoise(r, W, H, 110, 3), blotch = tileNoise(r, W, H, 9, 5), rust = tileNoise(r, W, H, 24, 12);
    const bolts = [[13, 52], [13, 140], [33, 52], [33, 140]];
    return paint(W, H, (x, y, p) => {
      const o = y * W + x;
      if (y >= 194) {
        const v = 122 + (r() - 0.5) * 16 + (blotch[o] - 0.5) * 26, k = sstep(0.52, 0.8, rust[o]) * 0.7;
        p[0] = v + (150 - v) * k; p[1] = v + 2 + (96 - v) * k; p[2] = v + 5 + (62 - v) * k;
        return;
      }
      const t = y / 192;                                   // 0 = top edge of the beam, 1 = bottom edge
      let v = 172 + (spangle[o] - 0.5) * 12 + (blotch[o] - 0.5) * 12 + (r() - 0.5) * 6;
      v -= sstep(0.45, 0.95, run[o]) * 26 * (0.25 + 0.75 * t);          // rain streaks, stronger lower down
      v -= sstep(0.7, 1, t) * 14;                                       // road dirt along the bottom
      if (x < 3 || x >= W - 2) v -= 55;                                 // lap joint between panels
      else if (x < 44) v -= 7;                                          // the overlapping plate
      let rustK = 0;
      for (const [bx, by] of bolts) {
        const d = Math.hypot(x - bx, y - by);
        if (d < 4.2) v = d < 2.6 ? 96 + (r() - 0.5) * 14 : 132;
        else if (Math.abs(x - bx) < 2.5 && y > by && y < by + 46) rustK = Math.max(rustK, 0.32 * (1 - (y - by) / 46));
      }
      p[0] = v - 3 + rustK * 40; p[1] = v + 1 - rustK * 8; p[2] = v + 5 - rustK * 46;
    });
  },
  // Laid rubber. x runs across the racing line (two tyre tracks). y does NOT run along the track: it is
  // how much rubber there is, none at the top and bottom edges of the image and most across the
  // middle, so a mesh picks the amount with its v coordinate (grooveV) and can change it smoothly
  // along the lap. Light rubber is a few thin streaks in the tyre tracks; heavy rubber fills in to a
  // dark band. Alpha carries the pattern.
  //
  // Left half: the band on the racing line. Many thin streaks of different strengths rather than two
  // neat tyre tracks, thickest towards the middle and ragged at both edges.
  // Right half: single tyre marks, one per eighth of the width: a plain one, one showing the tread
  // ribs, a scuffed one that breaks up, and a thin hard one (a locked wheel).
  groove() {
    const W = 512, H = 256, B = 256, r = mulberry32(83);
    const hair = tileNoise(r, B, 1, 118, 1), fine = tileNoise(r, B, 1, 46, 1), broad = tileNoise(r, B, 1, 15, 1), wide = tileNoise(r, B, 1, 5, 1);
    const M = W - B, cell = M / GROOVE_MARKS, scuff = tileNoise(r, M, 1, 96, 1);
    return paint(W, H, (x, y, p) => {
      const t = (y + 0.5) / H;
      const amount = clamp01(((1 - Math.abs(2 * t - 1)) - GROOVE_V0 * 2) / (GROOVE_VSPAN * 2));
      const v = 22 + (r() - 0.5) * 8;
      p[0] = v; p[1] = v; p[2] = v + 2;
      if (x < B) {
        const u = (x + 0.5) / B;
        const edge = sstep(0, 0.1 + 0.1 * wide[x], u) * sstep(1, 0.9 - 0.1 * wide[(x + 97) % B], u);
        const middle = Math.exp(-(((u - 0.5) / 0.42) ** 2));
        const pat = 0.22 * middle + 0.3 * hair[x] + 0.3 * fine[x] + 0.2 * broad[x] + 0.14 * wide[x];
        // even the heaviest rubber stays streaky: the threshold never drops below the faintest streaks
        const thr = 1.0 - 0.72 * Math.pow(amount, 0.7);
        p[3] = 255 * clamp01(edge * sstep(thr - 0.13, thr + 0.13, pat) * (0.3 + 0.56 * amount) * (0.92 + 0.16 * r()));
        return;
      }
      const k = Math.floor((x - B) / cell), m = ((x - B) - k * cell + 0.5) / cell;        // which mark, and 0..1 across its cell
      const q = (m - 0.1) / 0.8;                                                          // 0..1 across the mark itself
      if (q <= 0 || q >= 1) { p[3] = 0; return; }
      let shape = sstep(0, 0.22, q) * sstep(1, 0.78, q);
      if (k === 1) shape *= 0.45 + 0.55 * Math.abs(Math.sin(q * Math.PI * 4));            // tread ribs
      else if (k === 2) shape *= sstep(0.25, 0.6, scuff[x - B] + 0.25 * shape);           // scuffed, broken up
      else if (k === 3) shape = sstep(0, 0.3, q) * sstep(1, 0.7, q) * (0.75 + 0.25 * scuff[x - B]);
      else shape *= 0.8 + 0.2 * scuff[x - B];
      p[3] = 255 * clamp01(shape * Math.pow(amount, 0.8) * 0.9 * (0.9 + 0.2 * r()));
    });
  },
  // Tarmac runoff: a newer, paler, more even surface than the track.
  runoff() {
    const S = 512, r = mulberry32(131);
    const low = tileNoise(r, S, S, 5), mid = tileNoise(r, S, S, 30), fine = tileNoise(r, S, S, 180);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      let v = 97 + (low[o] - 0.5) * 9 + (mid[o] - 0.5) * 8 + (fine[o] - 0.5) * 12 + (r() - 0.5) * 12;
      const s = r();
      if (s > 0.98) v += 14 + r() * 22; else if (s < 0.03) v -= 12 + r() * 10;
      p[0] = v; p[1] = v + 1; p[2] = v + 4;
    });
  },
  // Gravel: pale stones of every size, raked into faint furrows.
  gravel() {
    const S = 512, r = mulberry32(137);
    const low = tileNoise(r, S, S, 4), mid = tileNoise(r, S, S, 22), stone = tileNoise(r, S, S, 96), grit = tileNoise(r, S, S, 230), rake = tileNoise(r, S, S, 3, 34);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      let v = 0.5 + (low[o] - 0.5) * 0.14 + (mid[o] - 0.5) * 0.16 + (stone[o] - 0.5) * 0.5 + (grit[o] - 0.5) * 0.42 + (rake[o] - 0.5) * 0.12 + (r() - 0.5) * 0.12;
      const s = r();
      if (s > 0.985) v += 0.25; else if (s < 0.03) v -= 0.3;
      v = clamp01(v);
      const warm = 0.5 + (mid[o] - 0.5) * 0.8;
      p[0] = 118 + 96 * v + 8 * warm; p[1] = 108 + 90 * v + 2 * warm; p[2] = 88 + 82 * v - 10 * warm;
    });
  },
  // Stacked tyres. Rows 0-191: the side of a stack of four, wrapped round it (x) - sidewall bulges with dark
  // gaps between the tyres. Rows 192-255, columns 0-63: one tyre from above, with its hole. The rest is rubber.
  tyres() {
    const W = 128, H = 256, r = mulberry32(149), dust = tileNoise(r, W, H, 7, 12), scuff = tileNoise(r, W, H, 40, 6);
    return paint(W, H, (x, y, p) => {
      const o = y * W + x;
      let v = 30 + (r() - 0.5) * 7 + (dust[o] - 0.5) * 16;
      if (y < 192) {
        const t = (y % 48) / 48;                                   // down one tyre
        v += 15 * Math.sin(t * Math.PI) ** 2 - 4;                  // the tread face catches the light
        if (t < 0.08 || t > 0.92) v -= 17;                         // gap between two tyres
        else if (t > 0.3 && t < 0.7) v += ((x + (y > 96 ? 5 : 0)) % 8 < 2 ? -9 : 0) + (scuff[o] - 0.5) * 8;      // tread blocks
      } else if (x < 64) {
        const d = Math.hypot(x - 31.5, y - 223.5) / 32;
        if (d < 0.5) v = 12 + (r() - 0.5) * 4;                     // the hole
        else if (d < 0.6) v += 12;                                 // bead
        else if (d > 0.93) v -= 8;
      }
      p[0] = v; p[1] = v; p[2] = v + 2;
    });
  },
  // A straw bale: stalks lying along x, two twine bands, cut ends at both sides.
  hay() {
    const S = 128, r = mulberry32(151), lay = tileNoise(r, S, S, 6, 44), mid = tileNoise(r, S, S, 9), fine = tileNoise(r, S, S, 30, 90);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      let v = 0.55 + (lay[o] - 0.5) * 0.55 + (mid[o] - 0.5) * 0.25 + (fine[o] - 0.5) * 0.35 + (r() - 0.5) * 0.15;
      if (r() < 0.02) v -= 0.35;
      v = clamp01(v);
      p[0] = 150 + 78 * v; p[1] = 124 + 70 * v; p[2] = 56 + 50 * v;
      if (Math.abs(y - 40) < 1.5 || Math.abs(y - 88) < 1.5) { p[0] = 70; p[1] = 96; p[2] = 150; }        // baler twine
    });
  },
  // Chain-link mesh for catch fences: thin wires on a clear ground, eight diamonds across a tile.
  fence() {
    const S = 128, C = 16, r = mulberry32(157);
    return paint(S, S, (x, y, p) => {
      const a = ((x + y) % C + C) % C, b = ((x - y) % C + C) % C;
      const da = Math.min(a, C - a), db = Math.min(b, C - b), d = Math.min(da, db);
      const v = 150 + (r() - 0.5) * 20 - (da < db ? 14 : 0);
      p[0] = v; p[1] = v + 3; p[2] = v + 6;
      p[3] = 255 * clamp01(1.25 - d * 0.62);
    });
  },
  // Building walls: pale profiled steel sheet, the ribs running up and down.
  clad() {
    const S = 128, r = mulberry32(163), stain = tileNoise(r, S, S, 20, 3), low = tileNoise(r, S, S, 4);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x, rib = (x % 16) / 16;
      let v = 198 + (rib < 0.12 ? -26 : rib < 0.5 ? 6 : -4) + (low[o] - 0.5) * 10 + (r() - 0.5) * 6;
      v -= Math.max(0, stain[o] - 0.6) * 50 * (y / S);
      if (y > S - 4) v -= 30;
      p[0] = v; p[1] = v + 1; p[2] = v + 4;
    });
  },
  roof() {
    const S = 64, r = mulberry32(167), low = tileNoise(r, S, S, 5);
    return paint(S, S, (x, y, p) => {
      const v = 70 + (low[y * S + x] - 0.5) * 16 + (r() - 0.5) * 8 - (x % 16 === 0 ? 14 : 0);
      p[0] = v; p[1] = v + 3; p[2] = v + 8;
    });
  },
  // Inside garages and huts: unlit concrete.
  dark() {
    const S = 32, r = mulberry32(173);
    return paint(S, S, (x, y, p) => { const v = 40 + (r() - 0.5) * 8 - (y / S) * 10; p[0] = v; p[1] = v + 1; p[2] = v + 3; });
  },
  // Grandstand seating seen from the front: rows of seat backs in blocks of colour, a concrete step under each row.
  seats() {
    const S = 128, r = mulberry32(179), block = tileNoise(r, S, S, 3, 2);
    return paint(S, S, (x, y, p) => {
      const sx = x % 8, sy = y % 32;
      if (sy > 21) { const v = 150 + (r() - 0.5) * 14; p[0] = v; p[1] = v; p[2] = v - 4; return; }       // the step
      const gap = sx === 0 || sy < 2, k = block[y * S + x] > 0.5 ? 1 : 0, n = (r() - 0.5) * 16;
      const c = k ? [48, 84, 168] : [200, 60, 50];
      const shade = gap ? 0.45 : 0.8 + 0.2 * (1 - sy / 21);
      p[0] = c[0] * shade + n; p[1] = c[1] * shade + n; p[2] = c[2] * shade + n;
    });
  },
  // Marshal post paint: orange boards with a white band along the top.
  paint() {
    const S = 64, r = mulberry32(181), low = tileNoise(r, S, S, 5);
    return paint(S, S, (x, y, p) => {
      const n = (low[y * S + x] - 0.5) * 18 + (r() - 0.5) * 8, seam = x % 16 === 0 ? -22 : 0;
      if (y < 10) { p[0] = 232 + n; p[1] = 232 + n; p[2] = 226 + n; } else { p[0] = 228 + n + seam; p[1] = 112 + n + seam; p[2] = 34 + n + seam; }
    });
  },
  // The next three are building walls: one window bay (x) by one storey (y), repeated along and up the wall.
  // Office block: pale rendered panels, a wide window with a dark frame, a shadow line at each floor.
  office() {
    const S = 256, r = mulberry32(211), low = tileNoise(r, S, S, 5), streak = tileNoise(r, S, S, 30, 3);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x, n = (low[o] - 0.5) * 12 + (r() - 0.5) * 6;
      const inWin = x > 34 && x < 222 && y > 58 && y < 190;
      if (inWin) {
        const frame = x < 40 || x > 216 || y < 64 || y > 184 || Math.abs(x - 128) < 3;
        if (frame) { const v = 52 + (r() - 0.5) * 8; p[0] = v; p[1] = v + 2; p[2] = v + 6; return; }
        // glass: sky above, darker below, a blind half way down some of it
        const t = (y - 64) / 120, sky = 1 - t, blind = x > 128 && y < 104;
        p[0] = 58 + 70 * sky + (blind ? 70 : 0) + n * 0.4; p[1] = 84 + 78 * sky + (blind ? 56 : 0) + n * 0.4; p[2] = 110 + 86 * sky + (blind ? 30 : 0) + n * 0.4;
        return;
      }
      let v = 206 + n - Math.max(0, streak[o] - 0.6) * 40 * (y > 190 ? 1 : 0.2);
      if (y > 190 && y < 196) v -= 34;                       // the sill and its shadow
      if (y < 5 || y > 250) v -= 22;                         // the joint at each floor
      if (x < 2 || x > 253) v -= 12;                         // and between panels
      p[0] = v; p[1] = v - 3; p[2] = v - 12;
    });
  },
  // Brick: stretcher bond, a white-framed window with a stone lintel.
  brick() {
    const S = 256, r = mulberry32(223), low = tileNoise(r, S, S, 6), tone = [];
    const BW = 16, BH = 8;                                   // 16 bricks along, 32 courses up
    for (let i = 0; i < 16 * 32; i++) tone.push((r() - 0.5) * 38);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x, n = (low[o] - 0.5) * 16 + (r() - 0.5) * 10;
      if (x > 62 && x < 194 && y > 56 && y < 184) {
        const frame = x < 70 || x > 186 || y < 64 || y > 176 || Math.abs(x - 128) < 4 || Math.abs(y - 120) < 3;
        if (frame) { const v = 226 + (r() - 0.5) * 8; p[0] = v; p[1] = v; p[2] = v - 6; return; }
        const sky = 1 - (y - 64) / 112;
        p[0] = 40 + 56 * sky + n * 0.3; p[1] = 54 + 64 * sky + n * 0.3; p[2] = 70 + 74 * sky + n * 0.3;
        return;
      }
      if (x > 54 && x < 202 && ((y > 40 && y <= 56) || (y >= 184 && y < 192))) {      // lintel above, sill below
        const v = 190 + n; p[0] = v; p[1] = v - 4; p[2] = v - 14; return;
      }
      const row = Math.floor(y / BH), bx = (x + (row & 1) * BW / 2) % S, col = Math.floor(bx / BW);
      if (y % BH === 0 || bx % BW === 0) { const v = 178 + n; p[0] = v; p[1] = v - 6; p[2] = v - 16; return; }      // mortar
      const t = tone[(row % 32) * 16 + col];
      p[0] = 156 + t + n; p[1] = 84 + t * 0.6 + n; p[2] = 64 + t * 0.4 + n;
    });
  },
  // Glass pavilion: two tall panes per bay in slim dark frames, the sky in them, a solid band at each floor.
  glass() {
    const S = 256, r = mulberry32(227), cloud = tileNoise(r, S, S, 3, 2), low = tileNoise(r, S, S, 8);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      if (y > 222) { const v = 60 + (low[o] - 0.5) * 10 + (r() - 0.5) * 5; p[0] = v; p[1] = v + 3; p[2] = v + 8; return; }      // floor band
      const mx = x % 128;
      if (mx < 3 || mx > 124 || y < 3 || (y > 218)) { const v = 44 + (r() - 0.5) * 6; p[0] = v; p[1] = v + 2; p[2] = v + 5; return; }
      const t = y / 222, c = sstep(0.45, 0.8, cloud[o]) * (1 - t) * 0.8, tilt = (mx / 128 - 0.5) * 10;
      p[0] = 70 + 60 * (1 - t) + 90 * c + tilt; p[1] = 104 + 62 * (1 - t) + 70 * c + tilt; p[2] = 136 + 60 * (1 - t) + 50 * c + tilt;
    });
  },
  // Gantry boards. Top half: a plain blue sign with white chevrons and a white edge. Bottom half: five pairs of start lights.
  signs() {
    const W = 256, H = 128, r = mulberry32(229);
    return paint(W, H, (x, y, p) => {
      const n = (r() - 0.5) * 8;
      if (y < 64) {
        const edge = x < 4 || x > W - 5 || y < 4 || y > 59, k = ((x + Math.abs(y - 32)) % 64 + 64) % 64;
        if (edge || (k < 14 && y > 12 && y < 52)) { p[0] = 234 + n; p[1] = 234 + n; p[2] = 228 + n; }
        else { p[0] = 28 + n; p[1] = 70 + n; p[2] = 152 + n; }
        return;
      }
      const ly = y - 64, cell = x % 51, col = Math.floor(x / 51);
      let v = 26 + n;
      if (x < 3 || x > W - 4 || ly < 3 || ly > 60) v = 62 + n;
      p[0] = v; p[1] = v; p[2] = v + 2;
      if (col < 5) for (const cy of [20, 44]) {
        const d = Math.hypot(cell - 25.5, ly - cy);
        if (d < 9) { p[0] = 230 - d * 6; p[1] = 34; p[2] = 26; } else if (d < 11) { p[0] = 12; p[1] = 12; p[2] = 14; }
      }
    });
  },
  // Painted steel: crane yellow, a little chalky.
  yellow() {
    const S = 64, r = mulberry32(233), low = tileNoise(r, S, S, 5), run = tileNoise(r, S, S, 16, 2);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x, n = (low[o] - 0.5) * 16 + (r() - 0.5) * 6 - Math.max(0, run[o] - 0.62) * 70;
      p[0] = 232 + n; p[1] = 178 + n; p[2] = 30 + n * 0.6;
    });
  },
  // A length of lattice mast or jib seen from one side: chords along both edges, a zigzag of braces
  // between. x runs along the mast (one repeat = one bay), y across it. Alpha cuts out the gaps.
  lattice() {
    const S = 128, r = mulberry32(239);
    const seg = (x, y, ax, ay, bx, by) => {
      const dx = bx - ax, dy = by - ay, f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - ax - dx * f, y - ay - dy * f);
    };
    return paint(S, S, (x, y, p) => {
      const n = (r() - 0.5) * 14, shade = y < 64 ? 6 : -10;
      p[0] = 232 + n + shade; p[1] = 178 + n + shade; p[2] = 30 + n * 0.5; p[3] = 0;
      const chord = y < 12 || y >= S - 12;
      const brace = Math.min(seg(x, y, 0, 8, 64, 120), seg(x, y, 64, 120, 128, 8)) < 5.5;
      const post = x < 4 || x >= S - 4;
      if (chord || brace || post) p[3] = 255;
    });
  },
  // Service-road concrete: brushed, stained, no joints (it is laid over the ground whichever way the road runs).
  concrete() {
    const S = 512, r = mulberry32(241);
    const low = tileNoise(r, S, S, 4), mid = tileNoise(r, S, S, 22), brush = tileNoise(r, S, S, 3, 120), stain = tileNoise(r, S, S, 9);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x;
      let v = 170 + (low[o] - 0.5) * 16 + (mid[o] - 0.5) * 10 + (brush[o] - 0.5) * 9 + (r() - 0.5) * 12 - sstep(0.6, 0.9, stain[o]) * 26;
      if (r() > 0.99) v -= 20;
      p[0] = v; p[1] = v - 2; p[2] = v - 7;
    });
  },
  tree: makeTree,
  treeAu: () => makeTreeAu({ mulberry32, tileNoise, cell: TREE_CELL, variants: TREE_VARIANTS }),
  wear: () => makeWear([132, 118, 80]),
  tint: () => makeTint([44, 70, 30], [142, 136, 80])
};
for (const [key, g] of Object.entries(GROUND_STYLES)) {
  if (!g.grass) continue;
  GENERATORS[`grass_${key}`] = () => makeGround(g.grass);
  GENERATORS[`tint_${key}`] = () => makeTint(g.tint[0], g.tint[1]);
  GENERATORS[`wear_${key}`] = () => makeWear(g.wear);
}

// Worn, dry strip where grass meets the track, in the colour of the soil. x = 0 at the track edge, 1 at the outer side; y runs along.
function makeWear(soilColour) {
  {
    const W = 128, H = 512, r = mulberry32(97);
    const wander = tileNoise(r, W, H, 2, 14), patch = tileNoise(r, W, H, 9, 30), grit = tileNoise(r, W, H, 40, 120);
    return paint(W, H, (x, y, p) => {
      const o = y * W + x, u = (x + 0.5) / W;
      const reach = 0.35 + wander[o] * 0.6;
      const a = (1 - sstep(reach * 0.3, reach, u)) * clamp01(0.5 + (patch[o] - 0.5) * 1.1 + (grit[o] - 0.5) * 0.5) * sstep(1, 0.86, u);
      const soil = sstep(0.22, 0, u) * 0.6, n = (grit[o] - 0.5) * 30 + (r() - 0.5) * 14;
      p[0] = soilColour[0] - 34 * soil + n; p[1] = soilColour[1] - 30 * soil + n; p[2] = soilColour[2] - 18 * soil + n * 0.7;
      p[3] = 255 * clamp01(a * 0.82);
    });
  }
}

// Large-scale colour variation laid over all the ground: drier, paler patches (dry) and darker, lusher ones (lush).
// Where the patches are is the same for every kind of ground; only their colours differ.
function makeTint(lush, dry) {
  {
    const S = 256, r = mulberry32(109);
    const a = tileNoise(r, S, S, 4), b = tileNoise(r, S, S, 9), c = tileNoise(r, S, S, 22);
    return paint(S, S, (x, y, p) => {
      const o = y * S + x, t = clamp01(0.5 + (a[o] - 0.5) * 1.25 + (b[o] - 0.5) * 0.7 + (c[o] - 0.5) * 0.3);
      const k = sstep(0.44, 0.56, t);                                   // 0 = lush side, 1 = dry side
      p[0] = lush[0] + (dry[0] - lush[0]) * k; p[1] = lush[1] + (dry[1] - lush[1]) * k; p[2] = lush[2] + (dry[2] - lush[2]) * k;
      p[3] = 255 * (t > 0.5 ? sstep(0.56, 0.9, t) * 0.3 : sstep(0.44, 0.12, t) * 0.26);
    });
  }
}

/** Grass from above: a patchy base colour with tens of thousands of short blade strokes drawn over it. */
function makeGrass() {
  const S = 1024, r = mulberry32(37);
  const g1 = tileNoise(r, S, S, 5), g2 = tileNoise(r, S, S, 17), g3 = tileNoise(r, S, S, 64), g4 = tileNoise(r, S, S, 9);
  const DARK = [50, 78, 34], MID = [80, 106, 46], DRY = [118, 118, 60];
  const baseAt = (o, out) => {
    // keep the tile's own large patches faint: it repeats every few metres, and the tint layer does the big variation
    const t = clamp01(0.5 + (g1[o] - 0.5) * 0.18 + (g2[o] - 0.5) * 0.75), dry = sstep(0.66, 0.92, g4[o] * 0.35 + g3[o] * 0.65 + (t - 0.5) * 0.5);
    for (let k = 0; k < 3; k++) {
      const green = DARK[k] + (MID[k] - DARK[k]) * sstep(0.1, 0.75, t);
      out[k] = (green + (DRY[k] - green) * dry) * (0.86 + (g3[o] - 0.5) * 0.4);
    }
    return out;
  };
  const tmp = [0, 0, 0];
  const base = paint(S, S, (x, y, p) => {
    baseAt(y * S + x, tmp);
    const n = 0.9 + r() * 0.2;
    p[0] = tmp[0] * n; p[1] = tmp[1] * n; p[2] = tmp[2] * n;
  });
  if (typeof document === 'undefined') return base;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.putImageData(new ImageData(base.data, S, S), 0, 0);
  ctx.lineCap = 'round';
  const lean = r() * Math.PI;                               // blades mostly lie one way, like wind-combed grass
  for (let k = 0; k < 110000; k++) {
    const x = r() * S, y = r() * S, len = 4 + r() * 9;
    const ang = lean + (r() - 0.5) * (r() < 0.3 ? Math.PI * 2 : 1.5);
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
    baseAt((Math.floor(y) % S) * S + (Math.floor(x) % S), tmp);
    const light = 0.62 + r() * 0.8, straw = r() < 0.12 ? 0.5 + r() * 0.5 : 0;
    const cr = tmp[0] * light + (150 - tmp[0]) * straw * 0.6, cg = tmp[1] * light + (140 - tmp[1]) * straw * 0.5, cb = tmp[2] * light * (1 - straw * 0.3);
    ctx.strokeStyle = `rgba(${Math.round(Math.min(255, cr))},${Math.round(Math.min(255, cg))},${Math.round(Math.min(255, cb))},${(0.5 + r() * 0.45).toFixed(2)})`;
    ctx.lineWidth = 0.9 + r() * 1.1;
    // repeat strokes that cross an edge on the opposite side, so the tile stays seamless
    const xs = [0], ys = [0];
    if (x < 16) xs.push(S); else if (x > S - 16) xs.push(-S);
    if (y < 16) ys.push(S); else if (y > S - 16) ys.push(-S);
    for (const ox of xs) for (const oy of ys) {
      ctx.beginPath(); ctx.moveTo(x + ox, y + oy); ctx.lineTo(x + ox + dx, y + oy + dy); ctx.stroke();
    }
  }
  const data = ctx.getImageData(0, 0, S, S).data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (r() - 0.5) * 12, soil = r() < 0.004 ? 0.6 : 1;
    data[i] = (data[i] + n) * soil; data[i + 1] = (data[i + 1] + n) * soil; data[i + 2] = (data[i + 2] + n * 0.6) * soil; data[i + 3] = 255;
  }
  return { w: S, h: S, data };
}

/**
 * Ground of another kind than green grass: dry grass, or sand or dirt (cfg.sand) on which grass
 * grows only in tufts, over cfg.cover of it. Made the way the grass is: a base colour, then blades.
 */
function makeGround(cfg) {
  const S = 1024, r = mulberry32(cfg.seed), { dark: DARK, mid: MID, dry: DRY, sand } = cfg;
  const g1 = tileNoise(r, S, S, 5), g2 = tileNoise(r, S, S, 17), g3 = tileNoise(r, S, S, 64), g4 = tileNoise(r, S, S, 9);
  const grain = tileNoise(r, S, S, 190), ripple = tileNoise(r, S, S, 7, 80), g5 = tileNoise(r, S, S, 36);
  // how much grass there is at a texel: all of it without sand, otherwise tussocks a hand to a stride across
  // adding up to cfg.cover (small ones, so that the picture can repeat every few metres without showing it)
  const coverAt = o => (sand ? sstep(1 - cfg.cover - 0.2, 1 - cfg.cover + 0.2, clamp01(0.5 + (g5[o] - 0.5) * 1.25 + (g2[o] - 0.5) * 0.45 + (g3[o] - 0.5) * 0.55)) : 1);
  const grassAt = (o, out) => {
    const t = clamp01(0.5 + (g1[o] - 0.5) * 0.18 + (g2[o] - 0.5) * 0.75), dry = sstep(0.5, 0.9, g4[o] * 0.35 + g3[o] * 0.65 + (t - 0.5) * 0.5);
    for (let k = 0; k < 3; k++) {
      const green = DARK[k] + (MID[k] - DARK[k]) * sstep(0.1, 0.75, t);
      out[k] = (green + (DRY[k] - green) * dry) * (0.88 + (g3[o] - 0.5) * 0.36);
    }
    return out;
  };
  const tmp = [0, 0, 0];
  const baseAt = (o, out) => {
    grassAt(o, out);
    if (!sand) return out;
    // sand: fine grain, faint wind ripples, a little darker where plants hold it together
    const c = coverAt(o), v = 0.94 + (grain[o] - 0.5) * 0.2 + (ripple[o] - 0.5) * 0.07 + (g1[o] - 0.5) * 0.06 - c * 0.07;
    for (let k = 0; k < 3; k++) out[k] = sand[k] * v + (out[k] - sand[k] * v) * c * 0.4;
    return out;
  };
  const base = paint(S, S, (x, y, p) => {
    baseAt(y * S + x, tmp);
    const n = 0.92 + r() * 0.16;
    p[0] = tmp[0] * n; p[1] = tmp[1] * n; p[2] = tmp[2] * n;
  });
  if (typeof document === 'undefined') return base;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.putImageData(new ImageData(base.data, S, S), 0, 0);
  ctx.lineCap = 'round';
  const lean = r() * Math.PI, to = cfg.strawTo;
  const blade = (x, y, ang, len, o) => {
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
    grassAt(o, tmp);
    const light = 0.66 + r() * 0.7, straw = r() < cfg.straw ? 0.4 + r() * 0.6 : 0;
    const cr = tmp[0] * light + (to[0] - tmp[0]) * straw, cg = tmp[1] * light + (to[1] - tmp[1]) * straw, cb = tmp[2] * light + (to[2] - tmp[2]) * straw;
    ctx.strokeStyle = `rgba(${Math.round(Math.min(255, cr))},${Math.round(Math.min(255, cg))},${Math.round(Math.min(255, cb))},${(0.5 + r() * 0.45).toFixed(2)})`;
    ctx.lineWidth = 0.9 + r() * 1.1;
    // repeat strokes that cross an edge on the opposite side, so the tile stays seamless
    const xs = [0], ys = [0];
    if (x < 16) xs.push(S); else if (x > S - 16) xs.push(-S);
    if (y < 16) ys.push(S); else if (y > S - 16) ys.push(-S);
    for (const ox of xs) for (const oy of ys) { ctx.beginPath(); ctx.moveTo(x + ox, y + oy); ctx.lineTo(x + ox + dx, y + oy + dy); ctx.stroke(); }
  };
  if (!sand) {
    for (let k = 0; k < cfg.blades; k++) {
      const x = r() * S, y = r() * S;
      blade(x, y, lean + (r() - 0.5) * (r() < 0.3 ? Math.PI * 2 : 1.5), 4 + r() * 9, (Math.floor(y) % S) * S + (Math.floor(x) % S));
    }
  } else {
    // on sand the grass stands in tufts: a handful of blades spreading from one root
    for (let k = 0, tufts = Math.round(cfg.blades / 7 / Math.max(0.05, cfg.cover)); k < tufts; k++) {
      const x = r() * S, y = r() * S, o = (Math.floor(y) % S) * S + (Math.floor(x) % S);
      if (r() > coverAt(o)) continue;
      for (let j = 0, n = 4 + Math.floor(r() * 7); j < n; j++) blade(x + (r() - 0.5) * 3, y + (r() - 0.5) * 3, r() * Math.PI * 2, 3 + r() * 6, o);
    }
  }
  const data = ctx.getImageData(0, 0, S, S).data;
  for (let i = 0; i < data.length; i += 4) {
    const q = r(), n = (r() - 0.5) * 12;
    // odd grains: dark ones (and small stones on dirt), bright ones
    const speck = sand ? (q < (cfg.pebbles ? 0.012 : 0.006) ? 0.74 : q > 0.994 ? 1.1 : 1) : (q < 0.004 ? 0.6 : 1);
    data[i] = (data[i] + n) * speck; data[i + 1] = (data[i + 1] + n) * speck; data[i + 2] = (data[i + 2] + n * 0.6) * speck; data[i + 3] = 255;
  }
  return { w: S, h: S, data };
}

/**
 * Trees: pictures ("atlases") of several kinds (rows) by TREE_VARIANTS individuals (columns), each
 * in a square cell with its trunk at the bottom middle. `width` is how much of the cell's width a
 * kind fills; `top` how much of its height is left empty above it (so width / (1 - top) is its width
 * against its height); `tall` scales the height asked for; `atlas` names the picture (and material)
 * it is in: 'tree', or 'treeAu' for the Western Australian ones (flora.js).
 */
export const TREE_SHAPES = {
  broadleaf: { row: 0, width: 0.92, tall: 1 },
  conifer:   { row: 1, width: 0.5,  tall: 1.25 },
  birch:     { row: 2, width: 0.6,  tall: 1.05 },
  poplar:    { row: 3, width: 0.32, tall: 1.45 },
  ...AU_SHAPES
};
export const TREE_ATLASES = { tree: 4, treeAu: AU_ROWS };      // rows in each
export const TREE_VARIANTS = 4;
export const TREE_CELL = 512;          // pixels per tree: about 2 cm of a ten-metre tree each

/** Where one tree is: { atlas, u0, u1, v0 (top), v1 (bottom), aspect (width / height) }. */
export function treeCell(type, variant) {
  const t = TREE_SHAPES[type] || TREE_SHAPES.broadleaf, c = ((variant % TREE_VARIANTS) + TREE_VARIANTS) % TREE_VARIANTS;
  const atlas = t.atlas || 'tree', top = t.top || 0;
  const mid = (c + 0.5) / TREE_VARIANTS, half = t.width / 2 / TREE_VARIANTS, H = TREE_CELL * TREE_ATLASES[atlas];
  return { atlas, u0: mid - half, u1: mid + half, v0: ((t.row + top) * TREE_CELL + 5) / H, v1: ((t.row + 1) * TREE_CELL - 3) / H, aspect: t.width / (1 - top) };
}

/**
 * Each tree is painted the way a tree is built: a trunk and limbs first, then leaves in clusters,
 * the ones at the back of the crown dark, those in front lighter, every cluster lit from above and
 * shaded underneath, with sky showing between the outermost leaves and through a few gaps where the
 * limbs can be seen. Conifers are tiers of drooping boughs, each overhanging the one below. Every
 * individual comes from its own random numbers and has its own slight tint. Alpha cuts the outline
 * out; the colour under the clear texels is leaf green too, so edges do not go dark when the image is shrunk.
 */
function makeTree() {
  const C = TREE_CELL, W = C * TREE_VARIANTS, H = C * 4, K = C / 256, M = C - 1;      // K: sizes below are for a 256-pixel tree
  const data = new Uint8ClampedArray(W * H * 4), r = mulberry32(191);
  const fine = tileNoise(r, C, C, 118), mid = tileNoise(r, C, C, 30);
  const PAL = {
    broadleaf: { dark: [18, 40, 14], light: [120, 154, 62], bark: [88, 70, 52] },
    conifer:   { dark: [8, 27, 21],  light: [68, 108, 66],  bark: [72, 54, 42] },
    birch:     { dark: [44, 70, 20], light: [166, 192, 90], bark: [224, 220, 208] },
    poplar:    { dark: [26, 52, 20], light: [126, 164, 78], bark: [94, 82, 64] }
  };
  for (const [type, shape] of Object.entries(TREE_SHAPES)) {
    if (shape.atlas) continue;                 // painted in a picture of its own
    for (let col = 0; col < TREE_VARIANTS; col++) {
      const X0 = col * C, Y0 = shape.row * C, half = C * shape.width / 2, { dark, light, bark } = PAL[type];
      const tint = [0.9 + 0.2 * r(), 0.93 + 0.14 * r(), 0.85 + 0.3 * r()];
      const ox = Math.floor(r() * C), oy = Math.floor(r() * C);
      const noise = (arr, x, y) => arr[((y + oy) & M) * C + ((x + ox) & M)];
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
        const o = ((Y0 + y) * W + X0 + x) * 4;
        data[o] = (dark[0] + light[0]) / 2 * tint[0]; data[o + 1] = (dark[1] + light[1]) / 2 * tint[1]; data[o + 2] = (dark[2] + light[2]) / 2 * tint[2];
      }
      const xLo = Math.ceil(C / 2 - half + 2), xHi = Math.floor(C / 2 + half - 2);
      const put = (x, y, c0, c1, c2) => { const o = ((Y0 + y) * W + X0 + x) * 4; data[o] = c0; data[o + 1] = c1; data[o + 2] = c2; data[o + 3] = 255; };
      // A cluster of leaves: ragged at the rim, lit from above (and a little from the left), dark underneath.
      const leaf = (cx, cy, rx, ry, base, contrast = 0.34) => {
        const x0 = Math.max(xLo, Math.floor(cx - rx * 1.35)), x1 = Math.min(xHi, Math.ceil(cx + rx * 1.35));
        const y0 = Math.max(6, Math.floor(cy - ry * 1.35)), y1 = Math.min(C - 1, Math.ceil(cy + ry * 1.35));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) / rx, dy = (y - cy) / ry, f = noise(fine, x, y), m = noise(mid, x, y);
          const d = Math.hypot(dx, dy) + (f - 0.5) * 0.6 + (m - 0.5) * 0.4;
          if (d > 1 || (d > 0.6 && f > 0.72)) continue;                       // sky between the outermost leaves
          const t = clamp01(base - contrast * dy - 0.12 * dx + (f - 0.5) * 0.44 + (m - 0.5) * 0.2);
          put(x, y, (dark[0] + (light[0] - dark[0]) * t) * tint[0], (dark[1] + (light[1] - dark[1]) * t) * tint[1], (dark[2] + (light[2] - dark[2]) * t) * tint[2]);
        }
      };
      // A length of trunk or branch, w0 wide (half width) at its start and w1 at its end: round, lit from the left.
      const limb = (ax, ay, bx, by, w0, w1, c = bark, flecks = false) => {
        const pad = Math.max(w0, w1) + 1, dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
        const x0 = Math.max(xLo, Math.floor(Math.min(ax, bx) - pad)), x1 = Math.min(xHi, Math.ceil(Math.max(ax, bx) + pad));
        const y0 = Math.max(6, Math.floor(Math.min(ay, by) - pad)), y1 = Math.min(C - 1, Math.ceil(Math.max(ay, by) + pad));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)), px = ax + dx * f, py = ay + dy * f, w = w0 + (w1 - w0) * f;
          const dist = Math.hypot(x - px, y - py);
          if (dist > w) continue;
          const side = (x - px) / (w || 1);
          let v = -22 * side - 10 * Math.abs(side) + (noise(fine, x, y * 3) - 0.5) * 30;
          if (flecks && noise(mid, x * 3, y * 9) > 0.68) v -= 130;           // a birch's dark marks
          put(x, y, c[0] + v, c[1] + v, c[2] + v);
        }
      };
      const lean = (r() - 0.5) * (type === 'broadleaf' ? 16 : type === 'birch' ? 14 : 7) * K, cxm = C / 2;

      if (type === 'broadleaf' || type === 'birch') {
        const wood = type === 'broadleaf';
        const cx = cxm + lean, cy = (wood ? 104 + r() * 10 : 100 + r() * 10) * K, rx = half - (wood ? 8 : 6) * K, ry = (wood ? 86 + r() * 8 : 84 + r() * 8) * K;
        // gaps in the crown, where the limbs show
        const holes = [];
        for (let j = 0, n = wood ? 2 + Math.floor(r() * 2) : 3 + Math.floor(r() * 3); j < n; j++) holes.push([cx + (r() - 0.5) * rx * 1.2, cy + ry * (0.05 + 0.65 * r()), (wood ? 8 + 8 * r() : 7 + 7 * r()) * K]);
        const free = (x, y, rad) => holes.every(h => Math.hypot(x - h[0], y - h[1]) > h[2] + rad * 0.55);
        if (wood) {
          const fork = cy + ry * (0.3 + 0.2 * r()), fx = cxm + lean * 0.45;
          limb(cxm, C - 1, cxm, C - 1 - 13 * K, 10 * K, 6 * K);                                    // the flare at the foot
          limb(cxm, C - 1, fx, fork, (6 + 2.5 * r()) * K, 4.4 * K);
          for (let j = 0, n = 3 + Math.floor(r() * 3); j < n; j++) {
            const a = -Math.PI / 2 + (j - (n - 1) / 2) * 0.52 + (r() - 0.5) * 0.3, L = ry * (0.75 + 0.5 * r());
            limb(fx, fork, fx + Math.cos(a) * L, fork + Math.sin(a) * L, 3.6 * K, 1.1 * K);
          }
        } else {
          // a slender white trunk with a bend in it, right up into the crown, and a few dark, rising branches
          const x1 = cxm + lean * 0.5 + (r() - 0.5) * 6 * K, y1 = C * 0.56, x2 = cx + (r() - 0.5) * 6 * K, y2 = cy - ry * 0.55;
          limb(cxm, C - 1, x1, y1, (3.3 + r()) * K, 2.3 * K, bark, true);
          limb(x1, y1, x2, y2, 2.3 * K, 0.9 * K, bark, true);
          for (let j = 0, n = 5 + Math.floor(r() * 3); j < n; j++) {
            const f = 0.1 + 0.75 * r(), bx = x1 + (x2 - x1) * f, by = y1 + (y2 - y1) * f, s = r() < 0.5 ? -1 : 1, L = rx * (0.5 + 0.5 * r());
            limb(bx, by, bx + s * L * 0.85, by - L * 0.5, 1.1 * K, 0.45 * K, [62, 54, 46]);
          }
        }
        // leaves: the back of the crown first, dark; then the middle; then the lit clusters in front
        const scatter = (count, r0, r1, base, reach, squash = 0.86) => {
          for (let j = 0; j < count; j++) {
            const a = r() * Math.PI * 2, q = Math.sqrt(r()) * reach, rad = (r0 + r() * (r1 - r0)) * K;
            const x = cx + Math.cos(a) * q * Math.max(2, rx - rad * 0.7), y = cy + Math.sin(a) * q * Math.max(2, ry - rad * 0.7);
            if (free(x, y, rad)) leaf(x, y, rad, rad * squash, base + 0.26 * (1 - y / (C * 0.8)) + (r() - 0.5) * 0.12);
          }
        };
        if (wood) {
          scatter(56, 19, 29, 0.16, 1); scatter(76, 13, 21, 0.36, 1); scatter(72, 8, 15, 0.54, 0.96);
          // a heavier side, low down: no two alike
          const sx = cx + (r() - 0.5) * rx * 1.1, sy = cy + ry * (0.45 + 0.25 * r());
          for (let j = 0; j < 9; j++) leaf(sx + (r() - 0.5) * 44 * K, sy + (r() - 0.5) * 30 * K, (9 + 8 * r()) * K, (8 + 6 * r()) * K, 0.4 + (r() - 0.5) * 0.12);
        } else {
          scatter(52, 8, 13, 0.2, 1); scatter(92, 5.5, 9.5, 0.42, 1); scatter(76, 3.5, 7, 0.6, 0.97);
          // strands of small leaves hanging from the lower crown
          for (let j = 0; j < 16; j++) {
            let x = cx + (r() - 0.5) * 2 * (rx - 8 * K), y = cy + ry * (0.25 + 0.5 * r());
            for (let k = 0, n = 3 + Math.floor(r() * 4); k < n; k++) { leaf(x, y, 3.4 * K, 4.6 * K, 0.5 - 0.05 * k + (r() - 0.5) * 0.1); x += (r() - 0.5) * 3 * K; y += 6.5 * K; }
          }
        }
      } else if (type === 'conifer') {
        const top = (6 + r() * 10) * K, bottom = (212 + r() * 14) * K, tiers = 11 + Math.floor(r() * 5), baseW = half - (7 + r() * 8) * K, pw = 0.85 + r() * 0.3;
        limb(cxm, C - 1, cxm + lean, top + 20 * K, (4.2 + 1.5 * r()) * K, 1 * K);
        const th = (bottom - top) / tiers;
        for (let k = tiers - 1; k >= 0; k--) {                 // from the lowest boughs up: each tier overhangs the one below
          const t = (k + 1) / tiers, y = top + (bottom - top) * Math.pow(t, 1.06), xc = cxm + lean * (1 - t);
          const w = Math.max(3 * K, baseW * Math.pow(t, pw) * (0.84 + 0.3 * r()));
          for (const side of [-1, 1]) {
            const n = Math.max(2, Math.round(w / (th * 0.7))), droop = th * (0.45 + 0.6 * r()), wide = w * (0.88 + 0.24 * r());
            for (let j = n - 1; j >= 0; j--) {                  // the tip first, so the bough's inner part lies over it
              const f = (j + 0.5) / n;
              leaf(xc + side * wide * f, y + droop * Math.pow(f, 1.6) - th * 0.3, th * (0.98 - 0.4 * f), th * (0.74 - 0.28 * f), 0.3 + 0.2 * (1 - t) + 0.16 * f + (r() - 0.5) * 0.1, 0.5);
            }
          }
          leaf(xc, y - th * 0.38, th * 0.85, th * 0.7, 0.3 + 0.2 * (1 - t) + (r() - 0.5) * 0.08, 0.5);
        }
        leaf(cxm + lean, top + 7 * K, 4.5 * K, 12 * K, 0.6, 0.3);        // the leader
      } else {
        // poplar: a narrow column of upswept clusters
        const top = (8 + r() * 8) * K, bottom = (208 + r() * 10) * K;
        limb(cxm, C - 1, cxm + lean, top + 30 * K, (3.4 + 1.2 * r()) * K, 1 * K);
        const layer = (count, r0, r1, base) => {
          for (let j = 0; j < count; j++) {
            const t = Math.pow(r(), 0.9), y = top + (bottom - top) * t, rad = (r0 + r() * (r1 - r0)) * K;
            const wide = (half - 5 * K) * Math.pow(Math.sin(Math.PI * Math.min(1, 0.07 + 0.93 * t)), 0.55);
            leaf(cxm + lean * (1 - t) + (r() * 2 - 1) * Math.max(1, wide - rad * 0.6), y, rad, rad * 1.6, base + 0.22 * (1 - t) + (r() - 0.5) * 0.1);
          }
        };
        layer(52, 8.5, 12.5, 0.2); layer(84, 5.5, 9.5, 0.42); layer(74, 3.5, 6.5, 0.58);
      }
    }
  }
  return { w: W, h: H, data };
}

const cache = {};
/** { w, h, data: Uint8ClampedArray of straight RGBA } */
export function getTexture(name) {
  if (!cache[name]) cache[name] = GENERATORS[name]();
  return cache[name];
}
export const textureNames = () => Object.keys(GENERATORS);

/** Alpha (0..1) of a texture at wrapped coordinates u, v: nearest texel. */
export function alphaAt(tex, u, v) {
  const x = Math.floor((u - Math.floor(u)) * tex.w) % tex.w, y = Math.floor((v - Math.floor(v)) * tex.h) % tex.h;
  return tex.data[(y * tex.w + x) * 4 + 3] / 255;
}

/**
 * PNG bytes of a texture or a canvas. Uses toDataURL (immediate) rather than toBlob, which the browser
 * puts off for seconds per image while the window is hidden or covered. Still returns a promise, as callers expect.
 */
export function canvasToPng(src) {
  let c = src;
  if (!(src instanceof HTMLCanvasElement)) {
    c = document.createElement('canvas');
    c.width = src.w; c.height = src.h;
    c.getContext('2d').putImageData(new ImageData(src.data, src.w, src.h), 0, 0);
  }
  const url = c.toDataURL('image/png'), at = url.indexOf(',');
  if (!url.startsWith('data:image/png') || at < 0) return Promise.reject(new Error('Could not encode an image.'));
  const bin = atob(url.slice(at + 1)), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return Promise.resolve(out);
}
