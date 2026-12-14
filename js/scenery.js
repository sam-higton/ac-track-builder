// Scenery: trees, grandstands, garages, marshal posts, loose tyre walls and hay bales, and the
// garages that stand behind the pit boxes. All low-polygon and built from flat faces; what cars can
// hit is either the walls themselves (their meshes are named as walls) or an unseen box.

import { MeshBuilder } from './mesh.js';
import { GARAGE } from './track.js';
import { ITEM_KINDS, itemFootprint } from './model.js';
import { tyreStack, hayBale, TYRE_R, BALE } from './barriers.js';
import { treeCell, TREE_SHAPES, TREE_ATLASES, BAY, STOREY, SIGN_UV } from './textures.js';
import { treeAt, scatterTrees, MAX_TREES } from './trees.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = v => Math.hypot(v[0], v[1], v[2]);
const unit = v => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const neg = v => [-v[0], -v[1], -v[2]];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const UP = [0, 1, 0], DOWN = [0, -1, 0];

/**
 * A flat four-sided face seen from the side its normal `n` points to. Corners: bottom left, bottom
 * right, top right, top left. The texture is laid at `tile` metres per repeat, or over the
 * rectangle uv = [u0, v0 (top), u1, v1 (bottom)] when one is given.
 */
function face(mb, p0, p1, p2, p3, n, tile = 2, uv = null) {
  const r = uv || [0, 0, len(sub(p1, p0)) / tile, len(sub(p2, p1)) / tile];
  const a = mb.v(p0[0], p0[1], p0[2], r[0], r[3]), b = mb.v(p1[0], p1[1], p1[2], r[2], r[3]);
  const c = mb.v(p2[0], p2[1], p2[2], r[2], r[1]), d = mb.v(p3[0], p3[1], p3[2], r[0], r[1]);
  mb.quadFacing(a, b, c, d, n[0], n[1], n[2]);
}

/** The builders scenery is collected in, one per material. */
function newSet() {
  const set = {};
  for (const k of ['wall', 'clad', 'dark', 'roof', 'seats', 'paint', 'floor', 'tyres', 'hay', 'tree', 'hit',
    'office', 'brick', 'glass', 'signs', 'yellow', 'lattice']) set[k] = new MeshBuilder();
  // one builder per picture of trees; trees are lit as if every leaf faced the sky
  for (const k of Object.keys(TREE_ATLASES)) { set[k] = new MeshBuilder(); set[k].nrm = []; }
  return set;
}

function finish(set) {
  return [
    ...set.wall.build('1WALL_scenery', 'wall', { physical: true, shadows: true, maxTris: 3000 }),
    ...set.clad.build('1WALL_buildings', 'clad', { physical: true, shadows: true, maxTris: 3000 }),
    ...set.office.build('1WALL_office', 'office', { physical: true, shadows: true, maxTris: 3000 }),
    ...set.brick.build('1WALL_brick', 'brick', { physical: true, shadows: true, maxTris: 3000 }),
    ...set.glass.build('1WALL_glass', 'glass', { physical: true, shadows: true, maxTris: 3000 }),
    ...set.signs.build('sign_boards', 'signs', { maxTris: 3000 }),
    ...set.yellow.build('crane_steel', 'yellow', { shadows: true, maxTris: 3000 }),
    ...set.lattice.build('crane_lattice', 'lattice', { shadows: true, maxTris: 6000 }),
    ...set.dark.build('1WALL_inside', 'dark', { physical: true, maxTris: 3000 }),
    ...set.floor.build('1ROAD_floor', 'pit', { physical: true, maxTris: 3000 }),
    ...set.roof.build('roofs', 'roof', { shadows: true, maxTris: 3000 }),
    ...set.seats.build('seating', 'seats', { maxTris: 3000 }),
    ...set.paint.build('paintwork', 'paint', { shadows: true, maxTris: 3000 }),
    ...set.tyres.build('tyre_stacks', 'tyres', { shadows: true, maxTris: 6000 }),
    ...set.hay.build('hay_stacks', 'hay', { shadows: true, maxTris: 6000 }),
    ...Object.keys(TREE_ATLASES).flatMap(k => set[k].build(k === 'tree' ? 'trees' : `trees_${k}`, k, { shadows: true, maxTris: 6000 })),
    ...set.hit.build('1WALL_scenery_hit', 'wall', { physical: true, collision: true, maxTris: 3000 })
  ];
}

/** Repeatable 0..1 from a position, so a row of bales keeps its shape when something else changes. */
function hash(x, z, k = 0) {
  let h = (Math.round(x * 13) * 374761393 + Math.round(z * 13) * 668265263 + k * 1442695041) | 0;
  h = (h ^ (h >>> 13)) * 1274126177 | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------------------------- garages

/**
 * A row of garages with open fronts. frames[j] is the j-th boundary between bays:
 * { f: front foot, b: back foot } as [x, y, z]; the roof is level across each frame.
 */
function garageRow(set, frames) {
  const N = frames.length - 1;
  if (N < 1) return;
  const top = frames.map(q => Math.max(q.f[1], q.b[1]) + GARAGE.height);
  // a point t (0..1) along bay j, d (0 front .. 1 back) across it, h above the floor there
  const at = (j, t, d, h) => { const p = mix(mix(frames[j].f, frames[j + 1].f, t), mix(frames[j].b, frames[j + 1].b, t), d); return [p[0], p[1] + h, p[2]]; };
  const roofAt = (j, t, d, dh = 0) => { const p = at(j, t, d, 0); return [p[0], top[j] + (top[j + 1] - top[j]) * t + dh, p[2]]; };
  const doorH = 3.1;
  let along = [1, 0, 0], out = [0, 0, 1];
  for (let j = 0; j < N; j++) {
    const F0 = frames[j].f, F1 = frames[j + 1].f, B0 = frames[j].b;
    const w = Math.hypot(F1[0] - F0[0], F1[2] - F0[2]) || 1, depth = Math.hypot(B0[0] - F0[0], B0[2] - F0[2]) || 1;
    out = unit([F0[0] - B0[0], 0, F0[2] - B0[2]]); along = unit([F1[0] - F0[0], 0, F1[2] - F0[2]]);
    const pil = Math.min(0.45, w * 0.1) / w, inD = (depth - 0.3) / depth, over = -1.3 / depth;
    // front: a pillar each side of the opening and the wall above it
    face(set.clad, at(j, 0, 0, -1), at(j, pil, 0, -1), roofAt(j, pil, 0), roofAt(j, 0, 0), out);
    face(set.clad, at(j, 1 - pil, 0, -1), at(j, 1, 0, -1), roofAt(j, 1, 0), roofAt(j, 1 - pil, 0), out);
    face(set.clad, at(j, pil, 0, doorH), at(j, 1 - pil, 0, doorH), roofAt(j, 1 - pil, 0), roofAt(j, pil, 0), out);
    // inside: both side walls, the back wall and the ceiling
    face(set.dark, at(j, pil, 0, -0.2), at(j, pil, inD, -0.2), at(j, pil, inD, doorH), at(j, pil, 0, doorH), along);
    face(set.dark, at(j, 1 - pil, inD, -0.2), at(j, 1 - pil, 0, -0.2), at(j, 1 - pil, 0, doorH), at(j, 1 - pil, inD, doorH), neg(along));
    face(set.dark, at(j, pil, inD, -0.2), at(j, 1 - pil, inD, -0.2), at(j, 1 - pil, inD, doorH), at(j, pil, inD, doorH), out);
    face(set.dark, at(j, pil, 0, doorH), at(j, 1 - pil, 0, doorH), at(j, 1 - pil, inD, doorH), at(j, pil, inD, doorH), DOWN);
    // back wall, roof with a canopy over the doors, and the canopy's front edge and underside
    face(set.clad, at(j, 1, 1, -1), at(j, 0, 1, -1), roofAt(j, 0, 1), roofAt(j, 1, 1), neg(out));
    face(set.roof, roofAt(j, 0, over, 0.15), roofAt(j, 1, over, 0.15), roofAt(j, 1, 1.02, 0.15), roofAt(j, 0, 1.02, 0.15), UP);
    face(set.roof, roofAt(j, 0, over, -0.2), roofAt(j, 1, over, -0.2), roofAt(j, 1, over, 0.15), roofAt(j, 0, over, 0.15), out);
    face(set.roof, roofAt(j, 0, over, -0.2), roofAt(j, 1, over, -0.2), roofAt(j, 1, 0, -0.2), roofAt(j, 0, 0, -0.2), DOWN);
    if (j === 0) {
      face(set.clad, at(0, 0, 1, -1), at(0, 0, 0, -1), roofAt(0, 0, 0), roofAt(0, 0, 1), neg(along));
      face(set.roof, roofAt(0, 0, 1.02, -0.2), roofAt(0, 0, over, -0.2), roofAt(0, 0, over, 0.15), roofAt(0, 0, 1.02, 0.15), neg(along));
    }
  }
  const j = N - 1;
  face(set.clad, at(j, 1, 0, -1), at(j, 1, 1, -1), roofAt(j, 1, 1), roofAt(j, 1, 0), along);
  const c = canopy(frames, j);
  face(set.roof, roofAt(j, 1, c, -0.2), roofAt(j, 1, 1.02, -0.2), roofAt(j, 1, 1.02, 0.15), roofAt(j, 1, c, 0.15), along);
}
/** How far the canopy over the doors reaches, as a (negative) fraction of the depth of bay j. */
const canopy = (frames, j) => -1.3 / (Math.hypot(frames[j].b[0] - frames[j].f[0], frames[j].b[2] - frames[j].f[2]) || 1);

/**
 * The pit building: one bay per pit box, standing on the strip of floor the pit lane leaves for it.
 * `pitGeo` is what buildPit returned (surfAt gives the paved height at any point of the lane).
 */
export function buildPitGarages(D, pitGeo, fieldMain) {
  const pit = D.pit, g = pit.garage;
  if (!g || g.bays < 1) return { meshes: [], outline: null, warning: null };
  const sg = pit.sign, pp = pit.path, set = newSet(), frames = [];
  let onTrack = false;
  for (let j = 0; j <= g.bays; j++) {
    const s = g.s0 + (g.s1 - g.s0) * j / g.bays, i = Math.max(0, Math.min(pit.n - 1, Math.round(s / pp.ds)));
    const front = sg * (pit.width / 2 + pit.apron[i] + GARAGE.setback), back = front + sg * GARAGE.depth;
    const f = pitGeo.surfAt(s, front), b = pitGeo.surfAt(s, back);
    if (fieldMain.dist(b[0], b[2]) < 0.5) onTrack = true;
    frames.push({ f, b });
  }
  garageRow(set, frames);
  const outline = [];
  for (const q of frames) outline.push(q.f[0], q.f[2]);
  for (let j = frames.length - 1; j >= 0; j--) outline.push(frames[j].b[0], frames[j].b[2]);
  return { meshes: finish(set), outline, warning: onTrack ? 'The pit garages reach onto the track. Move the pit lane away from it, or switch the garages off in the Pit lane panel.' : null };
}

// ---------------------------------------------------------------------------------------------- items

/** Frame of an item: centre on the ground, `a` across its front (to the right when you face it), `f` the way it faces. */
function frameOf(item, ground) {
  const r = item.rot * Math.PI / 180, f = [Math.cos(r), 0, Math.sin(r)], a = [-f[2], 0, f[0]];
  const { w, d } = itemFootprint(item);
  // level floor: the highest ground under the footprint, so nothing pokes up through it
  let y = -Infinity;
  for (const u of [-0.5, 0, 0.5]) for (const v of [-0.5, 0, 0.5]) y = Math.max(y, ground.at(item.x + a[0] * u * w + f[0] * v * d, item.z + a[2] * u * w + f[2] * v * d));
  // P(u, v, h): u metres across, v metres towards the front, h above the floor
  const P = (u, v, h) => [item.x + a[0] * u + f[0] * v, y + h, item.z + a[2] * u + f[2] * v];
  return { a, f, y, w, d, P };
}

function garageItem(set, item, ground) {
  const { a, f, w, d, P } = frameOf(item, ground);
  const bays = Math.max(1, Math.round(w / 6)), frames = [];
  for (let j = 0; j <= bays; j++) { const u = -w / 2 + w * j / bays; frames.push({ f: P(u, d / 2, 0.03), b: P(u, -d / 2, 0.03) }); }
  garageRow(set, frames);
  face(set.floor, P(-w / 2, d / 2 + 1.5, 0.03), P(w / 2, d / 2 + 1.5, 0.03), P(w / 2, -d / 2, 0.03), P(-w / 2, -d / 2, 0.03), UP, 4);
  // the apron's edges, so it does not hang in the air on a slope
  face(set.wall, P(-w / 2, d / 2 + 1.5, -1.2), P(w / 2, d / 2 + 1.5, -1.2), P(w / 2, d / 2 + 1.5, 0.03), P(-w / 2, d / 2 + 1.5, 0.03), f);
  face(set.wall, P(-w / 2, d / 2, -1.2), P(-w / 2, d / 2 + 1.5, -1.2), P(-w / 2, d / 2 + 1.5, 0.03), P(-w / 2, d / 2, 0.03), neg(a));
  face(set.wall, P(w / 2, d / 2 + 1.5, -1.2), P(w / 2, d / 2, -1.2), P(w / 2, d / 2, 0.03), P(w / 2, d / 2 + 1.5, 0.03), a);
}

function grandstand(set, item, ground) {
  const { a, f, w, d, P } = frameOf(item, ground);
  const L = -w / 2, R = w / 2, front = d / 2, back = -d / 2;
  const ROWS = 8, RISE = 0.45, TREAD = (d - 1.2) / ROWS, FOOT = 1.2, topH = FOOT + ROWS * RISE, roofBack = topH + 3.4, roofFront = topH + 2.4;
  // front wall and the walkway behind it
  face(set.wall, P(L, front, -1.2), P(R, front, -1.2), P(R, front, FOOT), P(L, front, FOOT), f);
  // tiers: a riser showing the seat backs, then the step they stand on
  for (let k = 0; k < ROWS; k++) {
    const v0 = front - 0.05 - k * TREAD, v1 = v0 - TREAD, h = FOOT + k * RISE, band = (k % 4) / 4, uw = w / 8;
    face(set.seats, P(L, v0, h), P(R, v0, h), P(R, v0, h + RISE), P(L, v0, h + RISE), f, 1, [0, band, uw, band + 0.17]);
    face(set.seats, P(L, v0, h + RISE), P(R, v0, h + RISE), P(R, v1, h + RISE), P(L, v1, h + RISE), UP, 1, [0, band + 0.17, uw, band + 0.25]);
  }
  face(set.wall, P(L, front, FOOT), P(R, front, FOOT), P(R, front - 0.05, FOOT), P(L, front - 0.05, FOOT), UP);
  // back wall (both faces), the two ends, and the roof on its posts
  face(set.clad, P(R, back, -1.2), P(L, back, -1.2), P(L, back, roofBack), P(R, back, roofBack), neg(f));
  face(set.clad, P(L, back + 0.02, topH), P(R, back + 0.02, topH), P(R, back + 0.02, roofBack), P(L, back + 0.02, roofBack), f);
  for (const [u, n] of [[L, neg(a)], [R, a]]) {
    face(set.clad, P(u, back, -1.2), P(u, front, -1.2), P(u, front, FOOT), P(u, back, topH), n);
    face(set.clad, P(u, back, topH), P(u, back + 0.4, topH), P(u, back + 0.4, roofBack), P(u, back, roofBack), n);
  }
  face(set.roof, P(L, front + 0.8, roofFront), P(R, front + 0.8, roofFront), P(R, back - 0.2, roofBack), P(L, back - 0.2, roofBack), UP);
  face(set.roof, P(L, front + 0.8, roofFront - 0.02), P(R, front + 0.8, roofFront - 0.02), P(R, back - 0.2, roofBack - 0.02), P(L, back - 0.2, roofBack - 0.02), DOWN);
  face(set.roof, P(L, front + 0.8, roofFront - 0.3), P(R, front + 0.8, roofFront - 0.3), P(R, front + 0.8, roofFront), P(L, front + 0.8, roofFront), f);
  const posts = Math.max(2, Math.round(w / 10) + 1);
  for (let k = 0; k < posts; k++) {
    const u = L + 0.3 + (w - 0.6) * k / (posts - 1), c = P(u, front - 0.3, (FOOT + roofFront) / 2);
    set.roof.box(c, 0.09, (roofFront - FOOT) / 2, 0.09, a, UP, f);
  }
}

function marshalPost(set, item, ground) {
  const { a, f, P } = frameOf(item, ground);
  const W = 1.2, D = 0.9, base = 0.3, sill = base + 1.0, head = base + 2.1, top = base + 2.3;
  const orange = [0, 0.22, 1.2, 0.95], white = [0, 0.02, 1, 0.12];
  set.wall.box(P(0, 0, base / 2 - 0.4), 1.5, base / 2 + 0.4, 1.1, a, UP, f);                    // plinth
  // boards up to the sill all round, then the back and the two sides up to the roof; the front is open above the sill
  face(set.paint, P(-W, D, base), P(W, D, base), P(W, D, sill), P(-W, D, sill), f, 1, orange);
  face(set.paint, P(W, -D, base), P(-W, -D, base), P(-W, -D, top), P(W, -D, top), neg(f), 1, orange);
  face(set.paint, P(-W, -D, base), P(-W, D, base), P(-W, D, top), P(-W, -D, top), neg(a), 1, orange);
  face(set.paint, P(W, D, base), P(W, -D, base), P(W, -D, top), P(W, D, top), a, 1, orange);
  face(set.paint, P(-W, D, head), P(W, D, head), P(W, D, top), P(-W, D, top), f, 1, white);
  // what you see through the opening
  face(set.dark, P(-W, -D + 0.02, base), P(W, -D + 0.02, base), P(W, -D + 0.02, top), P(-W, -D + 0.02, top), f);
  face(set.dark, P(-W + 0.02, D, base), P(-W + 0.02, -D, base), P(-W + 0.02, -D, top), P(-W + 0.02, D, top), a);
  face(set.dark, P(W - 0.02, -D, base), P(W - 0.02, D, base), P(W - 0.02, D, top), P(W - 0.02, -D, top), neg(a));
  face(set.dark, P(-W, D, base + 0.02), P(W, D, base + 0.02), P(W, -D, base + 0.02), P(-W, -D, base + 0.02), UP);
  // roof
  const o = 0.3;
  face(set.paint, P(-W - o, D + o, top + 0.1), P(W + o, D + o, top + 0.1), P(W + o, -D - o, top + 0.1), P(-W - o, -D - o, top + 0.1), UP, 1, white);
  face(set.roof, P(-W - o, D + o, top), P(W + o, D + o, top), P(W + o, -D - o, top), P(-W - o, -D - o, top), DOWN);
  face(set.paint, P(-W - o, D + o, top), P(W + o, D + o, top), P(W + o, D + o, top + 0.1), P(-W - o, D + o, top + 0.1), f, 1, white);
  face(set.paint, P(W + o, -D - o, top), P(-W - o, -D - o, top), P(-W - o, -D - o, top + 0.1), P(W + o, -D - o, top + 0.1), neg(f), 1, white);
  face(set.paint, P(-W - o, -D - o, top), P(-W - o, D + o, top), P(-W - o, D + o, top + 0.1), P(-W - o, -D - o, top + 0.1), neg(a), 1, white);
  face(set.paint, P(W + o, D + o, top), P(W + o, -D - o, top), P(W + o, -D - o, top + 0.1), P(W + o, D + o, top + 0.1), a, 1, white);
  set.hit.box(P(0, 0, 1.2), W, 1.4, D, a, UP, f);
}

/**
 * One tree: pictures of it crossed through its trunk, each seen from both sides. `t` is what trees.js
 * says about it ({ x, z, type, h, wide, variant, flip, turn }). A `full` one (not far from the track) gets
 * three pictures instead of two, so it keeps its bulk from every side; a `solid` one a trunk that can be hit
 * (a grass tree a short one; a bush none: it is driven through).
 * Its light comes as it would on a round crown: each edge is lit as if it faced outwards and up, so
 * the side of the tree towards the sun is the bright one.
 */
const TREE_LEAN = 0.75, TREE_NL = Math.hypot(TREE_LEAN, 1);
function plantTree(set, t, ground, solid, full = solid) {
  const c = treeCell(t.type, t.variant), mb = set[c.atlas], y = ground.at(t.x, t.z) - 0.2;
  const half = t.h * c.aspect * t.wide / 2, u0 = t.flip ? c.u1 : c.u0, u1 = t.flip ? c.u0 : c.u1, planes = full ? 3 : 2;
  for (let q = 0; q < planes; q++) {
    const ang = t.turn + q * Math.PI / planes, dx = Math.cos(ang), dz = Math.sin(ang), cx = dx * half, cz = dz * half;
    const a = mb.v(t.x - cx, y, t.z - cz, u0, c.v1); mb.v(t.x + cx, y, t.z + cz, u1, c.v1);
    mb.v(t.x + cx, y + t.h, t.z + cz, u1, c.v0); mb.v(t.x - cx, y + t.h, t.z - cz, u0, c.v0);
    const nx = dx * TREE_LEAN / TREE_NL, nz = dz * TREE_LEAN / TREE_NL, ny = 1 / TREE_NL;
    mb.nrm.push(-nx, ny, -nz, nx, ny, nz, nx, ny, nz, -nx, ny, -nz);
    mb.tri(a, a + 1, a + 2); mb.tri(a, a + 2, a + 3); mb.tri(a, a + 2, a + 1); mb.tri(a, a + 3, a + 2);        // seen from both sides
  }
  const trunk = TREE_SHAPES[t.type] && TREE_SHAPES[t.type].solid;              // half the height of what a car hits
  if (solid && trunk !== 0) set.hit.box([t.x, y + (trunk ? trunk - 0.1 : 1.4), t.z], 0.22, trunk || 1.6, 0.22, [1, 0, 0], UP, [0, 0, 1]);
}

/** A single tree placed by hand (projects from before there were areas of trees). */
function tree(set, item, ground) {
  const t = treeAt(item.x, item.z, 'broadleaf', item.size, 1);
  plantTree(set, t, ground, true);
}

function tyreItem(set, item, ground) {
  const { a, f, w } = frameOf(item, ground);
  const count = Math.max(1, Math.round(w / (2 * TYRE_R)));
  for (let k = 0; k < count; k++) for (const row of [-1, 1]) {
    const u = (k - (count - 1) / 2) * 2 * TYRE_R, v = row * TYRE_R;
    const x = item.x + a[0] * u + f[0] * v, z = item.z + a[2] * u + f[2] * v;
    tyreStack(set.tyres, x, ground.at(x, z), z, hash(x, z, 4) * 6.283);
  }
  const y = ground.at(item.x, item.z);
  set.hit.box([item.x, y + 0.3, item.z], count * TYRE_R, 0.85, 2 * TYRE_R, a, UP, f);
}

function hayItem(set, item, ground) {
  const { a, f, w } = frameOf(item, ground);
  const count = Math.max(1, Math.round(w / (BALE.len + 0.03)));
  for (let k = 0; k < count; k++) {
    const u = (k - (count - 1) / 2) * (BALE.len + 0.03), x = item.x + a[0] * u, z = item.z + a[2] * u;
    const yaw = (hash(x, z, 5) - 0.5) * 0.14, cs = Math.cos(yaw), sn = Math.sin(yaw);
    hayBale(set.hay, x, ground.at(x, z), z, a[0] * cs - a[2] * sn, a[0] * sn + a[2] * cs);
  }
  const y = ground.at(item.x, item.z);
  set.hit.box([item.x, y + 0.3, item.z], count * (BALE.len + 0.03) / 2, 0.85, BALE.d / 2, a, UP, f);
}

// ---------------------------------------------------------------------------------------------- buildings, gantries, cranes

/** A flat triangle seen from the side `n` points to, in one plain texture laid at `tile` metres per repeat. */
function gable(mb, p0, p1, p2, n, tile = 2) {
  const w = len(sub(p1, p0)), h = p2[1] - p0[1];
  const a = mb.v(p0[0], p0[1], p0[2], 0, h / tile), b = mb.v(p1[0], p1[1], p1[2], w / tile, h / tile), c = mb.v(p2[0], p2[1], p2[2], w / 2 / tile, 0);
  mb.triFacing(a, b, c, n[0], n[1], n[2]);
}

/**
 * A plain rectangular building: four walls, a roof, and a door or two. `style` picks what it is
 * built of. The walls are solid (their meshes are named as walls) and go down into the ground, so
 * nothing shows under them on a slope.
 */
function building(set, item, ground) {
  const { a, f, w, d, P } = frameOf(item, ground);
  const h = item.height, style = item.style, L = -w / 2, R = w / 2, F = d / 2, B = -d / 2, FOOT = -1.5;
  // [bottom left, bottom right] of each wall as seen from outside, with the way it faces
  const sides = [[[L, F], [R, F], f, w], [[R, B], [L, B], neg(f), w], [[L, B], [L, F], neg(a), d], [[R, F], [R, B], a, d]];
  const shed = style === 'warehouse', mb = shed ? set.clad : set[style] || set.office;
  const floors = Math.max(1, Math.round(h / STOREY)), bays = Math.max(1, Math.round(w / BAY));
  // the front door stands in the bay nearest the middle, wide and tall enough to cover that bay's window
  const bayW = w / bays, doorU = bays % 2 ? 0 : bayW / 2, doorH = Math.min(2.6, h / floors * 0.8);
  for (const [p, q, n, run] of sides) {
    const bays = Math.max(1, Math.round(run / BAY));
    face(mb, P(p[0], p[1], 0), P(q[0], q[1], 0), P(q[0], q[1], h), P(p[0], p[1], h), n, 2, shed ? null : [0, 0, bays, floors]);
    face(set.wall, P(p[0], p[1], FOOT), P(q[0], q[1], FOOT), P(q[0], q[1], 0), P(p[0], p[1], 0), n);
  }
  const door = (u, wide, high, proud = 0.04) => face(set.dark, P(u - wide / 2, F + proud, 0), P(u + wide / 2, F + proud, 0), P(u + wide / 2, F + proud, high), P(u - wide / 2, F + proud, high), f);
  if (style === 'office' || style === 'glass') {
    // flat roof with a deep edge, and the plant that stands on it
    set.roof.box(P(0, 0, h + 0.2), w / 2 + 0.25, 0.2, d / 2 + 0.25, a, UP, f);
    if (w > 10 && d > 6) set.clad.box(P(w * 0.2, -d * 0.15, h + 1.1), Math.min(2.5, w * 0.12), 0.7, Math.min(1.6, d * 0.2), a, UP, f);
    if (style === 'office') door(doorU, bayW * 0.78, doorH);
  } else {
    // a pitched roof, its ridge along the length; the two end walls run up to it
    const rise = shed ? Math.min(3, d * 0.16) : Math.min(4.5, d * 0.32), over = shed ? 0.3 : 0.45, drop = over * rise / (d / 2);
    const top = h + rise + 0.06;
    face(set.roof, P(L - over, F + over, h - drop), P(R + over, F + over, h - drop), P(R + over, 0, top), P(L - over, 0, top), [f[0], 1, f[2]], 2);
    face(set.roof, P(R + over, B - over, h - drop), P(L - over, B - over, h - drop), P(L - over, 0, top), P(R + over, 0, top), [-f[0], 1, -f[2]], 2);
    // the underside of the eaves, which shows from the ground
    face(set.dark, P(L - over, F + over, h - drop - 0.02), P(R + over, F + over, h - drop - 0.02), P(R + over, F, h - 0.02), P(L - over, F, h - 0.02), DOWN);
    face(set.dark, P(R + over, B - over, h - drop - 0.02), P(L - over, B - over, h - drop - 0.02), P(L - over, B, h - 0.02), P(R + over, B, h - 0.02), DOWN);
    const end = shed ? set.clad : set.wall;
    gable(end, P(L, B, h), P(L, F, h), P(L, 0, h + rise), neg(a));
    gable(end, P(R, F, h), P(R, B, h), P(R, 0, h + rise), a);
    if (shed) {
      // roller doors along the front
      const doors = Math.max(1, Math.floor(w / 9)), high = Math.max(2, Math.min(4.4, h - 0.8));
      for (let k = 0; k < doors; k++) door(L + w * (k + 0.5) / doors, Math.min(4, w / doors - 1.2), high);
    } else door(doorU, bayW * 0.56, doorH);
  }
}

/**
 * A gantry over the road: a post each side and a beam between them, with a board on both faces.
 * It faces along the road it spans; `size` is the gap between the posts, `height` the room under the beam.
 */
function gantry(set, item, ground) {
  const { a, f, w, P } = frameOf(item, ground);
  const H = item.height, BEAM = 1.1, POST = 0.28, lights = item.style === 'lights';
  for (const u of [-w / 2, w / 2]) {
    const gy = ground.at(item.x + a[0] * u, item.z + a[2] * u), base = P(u, 0, 0);
    const foot = Math.min(gy, base[1]) - 1, top = base[1] + H + BEAM;
    set.clad.box([base[0], (foot + top) / 2, base[2]], POST, (top - foot) / 2, POST, a, UP, f);
  }
  set.clad.box(P(0, 0, H + BEAM / 2), w / 2 + POST, BEAM / 2, 0.3, a, UP, f);
  // the board: start lights hang in the middle; a sign fills the span
  const bh = lights ? 1.3 : 1.5, bw = lights ? Math.min(5.2, w - 1) : w - 1.2, mid = H + BEAM / 2, r = lights ? SIGN_UV.lights : SIGN_UV.sign;
  const reps = lights ? 1 : Math.max(1, Math.round(bw / (bh * 4))), uv = [r[0], r[1], r[2] * reps, r[3]];
  face(set.signs, P(-bw / 2, 0.33, mid - bh / 2), P(bw / 2, 0.33, mid - bh / 2), P(bw / 2, 0.33, mid + bh / 2), P(-bw / 2, 0.33, mid + bh / 2), f, 1, uv);
  face(set.signs, P(bw / 2, -0.33, mid - bh / 2), P(-bw / 2, -0.33, mid - bh / 2), P(-bw / 2, -0.33, mid + bh / 2), P(bw / 2, -0.33, mid + bh / 2), neg(f), 1, uv);
}

const cross3 = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const along = (p, v, t) => [p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t];

/** A lattice mast or jib from p0 to p1, `half` its half width: four sides of braces, each seen from outside and through from inside. */
function latticeBeam(mb, p0, p1, half, side, top) {
  const reps = Math.max(1, Math.round(len(sub(p1, p0)) / (2 * half)));
  const at = (p, s, t) => along(along(p, side, s * half), top, t * half);
  for (const [s0, t0, s1, t1, n] of [[-1, -1, 1, -1, neg(top)], [1, -1, 1, 1, side], [1, 1, -1, 1, top], [-1, 1, -1, -1, neg(side)]]) {
    const q0 = at(p0, s0, t0), q1 = at(p1, s0, t0), q2 = at(p1, s1, t1), q3 = at(p0, s1, t1);
    face(mb, q0, q1, q2, q3, n, 1, [0, 0, reps, 1]);
    face(mb, q0, q1, q2, q3, neg(n), 1, [0, 0, reps, 1]);
  }
}
/** A straight bar of square section from p0 to p1. */
function bar(mb, p0, p1, half, side) {
  const dir = unit(sub(p1, p0)), up = unit(cross3(dir, side));
  mb.box(mix(p0, p1, 0.5), half, half, len(sub(p1, p0)) / 2, side, up, dir);
}

/**
 * A crane. Mobile: a truck with its boom raised to `height` at `size` metres out, the way it faces.
 * Tower: a lattice mast `height` tall with a jib `size` long. Cars can hit the truck or the mast's foot.
 */
function crane(set, item, ground) {
  const { a, f, P } = frameOf(item, ground);
  const reach = item.size, H = item.height;
  if (item.style === 'tower') {
    const M = 0.9;
    set.wall.box(P(0, 0, -0.3), 2.2, 0.8, 2.2, a, UP, f);                                 // footing
    latticeBeam(set.lattice, P(0, 0, 0.5), P(0, 0, H), M, a, f);
    set.yellow.box(P(0, 0, H + 0.5), 1.2, 0.5, 1.2, a, UP, f);                            // slewing ring
    set.yellow.box(P(1.5, 0.4, H + 1.6), 0.7, 0.8, 0.9, a, UP, f);                        // the driver's cab, hung to one side
    set.dark.box(P(1.5, 1.32, H + 1.8), 0.6, 0.4, 0.02, a, UP, f);
    const jibY = H + 1.6, back = Math.max(4, reach * 0.3), peak = P(0, 0, H + 1 + Math.max(4, reach * 0.22));
    latticeBeam(set.lattice, P(0, -back, jibY), P(0, reach, jibY), 0.7, a, UP);
    latticeBeam(set.lattice, P(0, 0, H + 1), peak, 0.6, a, f);
    set.wall.box(P(0, -back + 1.2, jibY - 1.3), 1, 0.9, 1.2, a, UP, f);                   // counterweight
    bar(set.dark, peak, P(0, reach * 0.72, jibY + 0.7), 0.05, a);                         // ties
    bar(set.dark, peak, P(0, -back + 0.5, jibY + 0.7), 0.05, a);
    const hookAt = reach * 0.7, drop = Math.min(H * 0.45, 14);
    set.yellow.box(P(0, hookAt, jibY - 1), 0.5, 0.3, 0.6, a, UP, f);                      // trolley
    set.dark.box(P(0, hookAt, jibY - 1.3 - drop / 2), 0.04, drop / 2, 0.04, a, UP, f);
    set.yellow.box(P(0, hookAt, jibY - 1.6 - drop), 0.3, 0.35, 0.2, a, UP, f);            // hook block
    set.hit.box(P(0, 0, 2), M, 2.6, M, a, UP, f);
    return;
  }
  // the truck: chassis, wheels, cab at the front, slewing deck and counterweight behind the boom's foot
  set.yellow.box(P(0, 0, 1.15), 1.3, 0.35, 4, a, UP, f);
  for (const v of [-2.9, -1.6, 1.4, 2.8]) for (const u of [-1.15, 1.15]) set.dark.box(P(u, v, 0.55), 0.2, 0.55, 0.55, a, UP, f);
  for (const v of [-3.6, 3.3]) { set.dark.box(P(0, v, 0.75), 2.4, 0.1, 0.12, a, UP, f); for (const u of [-2.4, 2.4]) set.dark.box(P(u, v, 0.33), 0.3, 0.33, 0.3, a, UP, f); }   // outriggers down
  set.yellow.box(P(0, 3.1, 2.2), 1.25, 0.7, 0.9, a, UP, f);
  set.dark.box(P(0, 4.02, 2.4), 1.1, 0.4, 0.02, a, UP, f);                                 // windscreen
  set.yellow.box(P(0, -1.4, 2.1), 1.2, 0.6, 1.9, a, UP, f);
  set.wall.box(P(0, -3.3, 2.1), 1.25, 0.55, 0.5, a, UP, f);
  const pivot = P(0, -1.6, 2.9), tip = P(0, Math.max(2, reach), Math.max(4, H));
  bar(set.yellow, pivot, tip, 0.42, a);
  bar(set.dark, P(0, 0.4, 2.2), mix(pivot, tip, 0.35), 0.14, a);                           // the ram that raises it
  const drop = Math.max(1, Math.min((tip[1] - pivot[1]) * 0.55, tip[1] - P(0, 0, 3)[1]));
  set.dark.box([tip[0], tip[1] - drop / 2, tip[2]], 0.04, drop / 2, 0.04, a, UP, f);
  set.yellow.box([tip[0], tip[1] - drop - 0.3, tip[2]], 0.28, 0.32, 0.2, a, UP, f);
  set.hit.box(P(0, 0, 1.4), 1.4, 1.6, 4.1, a, UP, f);
}

const BUILDERS = { tree, grandstand, garage: garageItem, marshal: marshalPost, tyres: tyreItem, hay: hayItem, building, gantry, crane };

/** Is (x, z) under a building or other scenery item? (trees do not count) */
function footprints(project) {
  const boxes = project.items.filter(q => q.kind !== 'tree').map(q => {
    const f = itemFootprint(q), r = q.rot * Math.PI / 180;
    return { x: q.x, z: q.z, c: Math.cos(r), s: Math.sin(r), hw: f.w / 2 + 2, hd: f.d / 2 + 2 };
  });
  return (x, z) => boxes.some(b => {
    const dx = x - b.x, dz = z - b.z;
    return Math.abs(dx * b.c + dz * b.s) < b.hd && Math.abs(-dx * b.s + dz * b.c) < b.hw;
  });
}

export const TREE_SOLID_WITHIN = 40;     // trees this close to the paving get a trunk that can be hit (m)
export const TREE_FULL_WITHIN = 120;     // and ones this close are made of three crossed pictures rather than two

/**
 * Meshes for every scenery item and every area of trees in the project.
 * @param ground  { at(x, z) -> height, probe(x, z) -> { e: metres outside the paving } }
 * @param opts    { painted: (x, z) -> on runoff or gravel?, warn: (text) -> void, counts: [] filled with the trees planted per area,
 *                  paving: (x, z) -> metres outside the track and pit lane, for woods that are thin away from them }
 */
export function buildItems(project, ground, opts = {}) {
  const set = newSet();
  for (const item of project.items) if (ITEM_KINDS[item.kind]) BUILDERS[item.kind](set, item, ground);

  const woods = project.areas.filter(a => a.kind === 'trees');
  if (woods.length) {
    // Trees keep off the paving, off painted ground, out of buildings, and behind the barriers round the track.
    const ex = project.extras, clear = ex.barriers ? Math.max(6, ex.barrierDist + 2.5) : 6;
    const built = footprints(project), painted = opts.painted || null;
    const skip = (x, z) => (ground.probe ? ground.probe(x, z).e : Infinity) < clear || (painted && painted(x, z)) || built(x, z);
    // the clearing round the track is an edge of the wood too: trees stand thick along it
    // (opts.paving sees further than the ground does: metres outside the track or pit lane)
    const open = (x, z) => Math.max(0, (opts.paving ? opts.paving(x, z) : ground.probe ? ground.probe(x, z).e : Infinity) - clear);
    // more asked for than can be planted: every area is thinned by the same share, so none is left bare
    let lists = woods.map(a => scatterTrees(a, skip, MAX_TREES * 8, 1, open));
    const wanted = lists.reduce((s, l) => s + l.length, 0), keep = wanted > MAX_TREES ? MAX_TREES / wanted : 1;
    if (keep < 1) lists = woods.map(a => scatterTrees(a, skip, MAX_TREES, keep, open));
    let left = MAX_TREES;
    lists.forEach((list, w) => {
      let n = 0;
      for (const t of list) {
        if (left <= 0) break;
        const e = ground.probe ? ground.probe(t.x, t.z).e : Infinity;
        plantTree(set, t, ground, e < TREE_SOLID_WITHIN, e < TREE_FULL_WITHIN);
        if (opts.planted) (opts.planted[t.type] || (opts.planted[t.type] = [])).push(t.x, t.z, t.h * treeCell(t.type, 0).aspect * t.wide * 0.42);
        left--; n++;
      }
      if (opts.counts) opts.counts[project.areas.indexOf(woods[w])] = n;
    });
    if (keep < 1 && opts.warn) opts.warn(`The areas of trees ask for about ${wanted.toLocaleString('en')} trees; they were thinned to ${MAX_TREES.toLocaleString('en')}, the most a track gets. Lower a density or make an area smaller.`);
  }
  return finish(set);
}
