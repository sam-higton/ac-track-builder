// The project: what gets saved in a .actrack file (plain JSON).

import { KERB_KEYS, KERB_WIDTH, MAX_KERBS } from './kerbs.js';

export const FORMAT = 'ac-track-builder';
export const VERSION = 7;      // 2: extras.barrierHeight is the height of the rail you see (it was twice that in version 1)
                               // 3: runoff and gravel areas, hand-drawn barriers, scenery, pit garages and speed-limit lines
                               // 4: areas of trees, and the racing line (points moved by hand, AI line on export)
                               // 5: several layouts (track, start, pit lane and racing line each), service roads,
                               //    buildings, gantries and cranes
                               // 6: kerbs of four kinds that can be kept by hand (per layout), how much rubber, woods thick at their edges
                               // 7: Western Australian trees, and ground other than green grass (terrain.ground)

export const CAR_PRESETS = {
  gt:      { label: 'GT car',     length: 4.60, width: 2.00, height: 1.25, wheelbase: 2.70, wheel: 0.34, open: false },
  formula: { label: 'Formula',    length: 5.50, width: 2.00, height: 0.97, wheelbase: 3.60, wheel: 0.36, open: true },
  hatch:   { label: 'Hatchback',  length: 4.05, width: 1.76, height: 1.46, wheelbase: 2.56, wheel: 0.31, open: false },
  kart:    { label: 'Kart',       length: 1.85, width: 1.40, height: 0.62, wheelbase: 1.05, wheel: 0.13, open: true }
};

/** What an outline can be filled with: ground that is painted, or trees. */
export const AREA_KINDS = { tarmac: 'Tarmac runoff', gravel: 'Gravel trap', trees: 'Trees' };
/** What grows in an area of trees. */
export const TREE_TYPES = {
  mixed: 'Mixed woodland', broadleaf: 'Broadleaf', conifer: 'Conifer', birch: 'Birch', poplar: 'Poplar',
  // Western Australia (flora.js)
  bush: 'Perth bushland (mixed)', jarrah: 'Jarrah / marri', whitegum: 'White gum (tuart, wandoo)', paperbark: 'Paperbark', sheoak: 'Sheoak',
  banksia: 'Banksia', grasstree: 'Grass tree', scrub: 'Low scrub', christmas: 'WA Christmas tree'
};
/** What the ground is made of (GROUND_STYLES in textures.js paints them). */
export const GROUND_TYPES = { lush: 'Green grass', dry: 'Dry summer grass', sandy: 'Sandy grass', sand: 'Sand', reddirt: 'Red dirt' };
export const TREE_DEFAULTS = { density: 30, tree: 'mixed', height: 10, edge: true };
/** The areas that are painted ground (runoff, gravel), which barriers go round and grass keeps off. */
export const paintedAreas = project => project.areas.filter(a => a.kind !== 'trees');

/** What a service road is surfaced with. */
export const ROAD_SURFACES = { tarmac: 'Tarmac', concrete: 'Concrete', gravel: 'Gravel' };
export const ROAD_DEFAULTS = { surface: 'tarmac', width: 5 };

/** What a barrier can be made of. */
export const BARRIER_TYPES = { armco: 'Armco', concrete: 'Concrete wall', fence: 'Catch fence', tyres: 'Tyre wall', hay: 'Hay bales' };

/**
 * Scenery. `size` is the main measurement (what it means is in sizeLabel); `depth` is front to back.
 * A marshal post has no size to set. Some kinds come in several `styles`, and some have a depth
 * (`deep`: least and most) or a height (`high`, named by heightLabel) of their own to set as well.
 */
export const ITEM_KINDS = {
  tree:       { label: 'Tree',         size: 9,  min: 4,   max: 25,  sizeLabel: 'Height (m)', depth: 0 },
  grandstand: { label: 'Grandstand',   size: 40, min: 10,  max: 200, sizeLabel: 'Length (m)', depth: 10 },
  garage:     { label: 'Garages',      size: 18, min: 5,   max: 200, sizeLabel: 'Length (m)', depth: 8 },
  marshal:    { label: 'Marshal post', size: 3,  min: 3,   max: 3,   sizeLabel: '',           depth: 2.2 },
  tyres:      { label: 'Tyre wall',    size: 4,  min: 0.6, max: 80,  sizeLabel: 'Length (m)', depth: 1.25 },
  hay:        { label: 'Hay bales',    size: 3,  min: 1,   max: 80,  sizeLabel: 'Length (m)', depth: 0.5 },
  building:   { label: 'Building',     size: 24, min: 4,   max: 200, sizeLabel: 'Length (m)', depth: 12, deep: [3, 120],
    height: 7, high: [2.5, 60], heightLabel: 'Height (m)',
    styles: { office: 'Office block', warehouse: 'Warehouse', brick: 'Brick building', glass: 'Glass pavilion' } },
  // a gantry faces along the road it spans; a crane faces the way its jib points
  gantry:     { label: 'Gantry',       size: 16, min: 6,   max: 45,  sizeLabel: 'Span (m)',   depth: 1.2,
    height: 6, high: [4.5, 12], heightLabel: 'Clearance (m)', styles: { sign: 'Sign board', lights: 'Start lights' } },
  crane:      { label: 'Crane',        size: 14, min: 6,   max: 60,  sizeLabel: 'Reach (m)',  depth: 8,
    height: 16, high: [6, 70], heightLabel: 'Height (m)', styles: { mobile: 'Mobile crane', tower: 'Tower crane' } }
};

/** Plan size of a scenery item: w across its front, d front to back (metres). For a crane: what stands on the ground. */
export function itemFootprint(item) {
  const k = ITEM_KINDS[item.kind] || ITEM_KINDS.tree;
  if (item.kind === 'tree') return { w: item.size * 0.55, d: item.size * 0.55 };
  if (item.kind === 'crane') return item.style === 'tower' ? { w: 4, d: 4 } : { w: 2.8, d: k.depth };
  return { w: item.size, d: k.deep && Number.isFinite(item.depth) ? item.depth : k.depth };
}

export function makeItem(kind, x, z, rot = 0) {
  const k = ITEM_KINDS[kind] || ITEM_KINDS.tree;
  const item = { kind: ITEM_KINDS[kind] ? kind : 'tree', x, z, rot, size: k.size };
  if (k.styles) item.style = Object.keys(k.styles)[0];
  if (k.deep) item.depth = k.depth;
  if (k.high) item.height = k.height;
  return item;
}

/** How many layouts a project can hold. */
export const MAX_LAYOUTS = 8;

/** One layout: a way round the circuit, with its own start line, pit lane and racing line. */
function newLayout(name = 'Main') {
  return {
    name,
    // heightScale: how far the heights have been exaggerated (1 = as measured or as typed in)
    track: { closed: false, defaultWidth: 10, heightScale: 1, nodes: [] },   // node: { x, z, width, camber (deg, + = left edge up), elevation (m), kerb }
    start: { x: null, z: null, slots: 16, spacing: 8, pole: 'left' },
    // garages: a building behind the boxes; wall: what the walls round the pit lane are made of (auto = same as the track);
    // limitIn / limitOut: where the speed limit starts (metres from the start of the lane) and ends (metres before its end), null = automatic
    pit: { enabled: false, side: 'right', width: 5, apron: 4, gap: 4, boxes: 12, nodes: [], garages: true, wall: 'auto', limitIn: null, limitOut: null },
    // the racing line: pins = points it has been dragged through by hand; clear = how far it keeps from the road edges (m);
    // ai = write it as the AI line on export; show = draw it in the editor all the time
    line: { pins: [], clear: 1.3, ai: true, show: false },
    // null: kerbs are found from the corners. A list: the kerbs are these and no others (see kerbs.js)
    kerbs: null
  };
}

const LAYOUT_PARTS = ['track', 'start', 'pit', 'line', 'kerbs'];
/**
 * project.track, .start, .pit and .line are those of the layout being worked on (project.layout), so
 * everything that reads or changes them works on whichever layout is current. They are not saved
 * twice: the file holds `layouts` only.
 */
function bindLayout(project) {
  for (const key of LAYOUT_PARTS) {
    Object.defineProperty(project, key, {
      configurable: true, enumerable: false,
      get() { return this.layouts[this.layout][key]; },
      set(v) { this.layouts[this.layout][key] = v; }
    });
  }
  return project;
}

/** The project as it is with layout i the current one: for building or exporting a layout without switching to it. */
export const layoutView = (project, i) => Object.create(project, { layout: { value: i, enumerable: true, writable: true } });

/** A copy of layout i to add to the project as a new one. */
export function copyLayout(project, i, name) {
  const copy = JSON.parse(JSON.stringify(project.layouts[i]));
  copy.name = name;
  return copy;
}

const RESERVED = new Set(['ui', 'ai', 'data', 'extension', 'skins', 'content', 'cache']);
/** The folder name of every layout in an exported track: lowercase letters, digits and underscores, no two alike. */
export function layoutSlugs(project) {
  const used = new Set();
  return project.layouts.map((l, i) => {
    let base = String(l.name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 16).replace(/_+$/g, '');
    if (!base || RESERVED.has(base)) base = `layout_${i + 1}`;
    let s = base, k = 2;
    while (used.has(s)) s = `${base}_${k++}`;
    used.add(s);
    return s;
  });
}

export function newProject() {
  return bindLayout({
    format: FORMAT,
    version: VERSION,
    meta: { name: 'New Track', slug: '', description: '', country: '', city: '', author: '', tags: 'circuit' },
    reference: null,           // { name, dataUrl, x, z (centre, m), mpp (metres per pixel), rotation (deg), opacity, visible, locked, width, height (px), geo: null | { lat, lng, mpp } }
    // the ways round the circuit, and which one is being worked on; everything below is shared by them all
    layouts: [newLayout()],
    layout: 0,
    extras: { lines: true, kerbs: true, kerbRadius: 90, kerbWidth: 1.2, kerbType: 'normal', groove: true, grooveAmount: 60, barriers: true, barrierType: 'armco', barrierDist: 10, barrierHeight: 0.55, runoffOffTrack: true },
    // a closed outline: painted ground, or trees: { kind: 'trees', points, density (1..100), tree (a TREE_TYPES key), height (m) }
    areas: [],                 // { kind: 'tarmac' | 'gravel', points: [{ x, z }] }
    roads: [],                 // { surface, width (m), smooth, points: [{ x, z }] }      service roads
    barriers: [],              // { type, closed, smooth, points: [{ x, z }] }      hand-drawn barriers
    // scenery: { kind, x, z, rot (deg, the way its front faces), size (m) } and, for the kinds that have them, style, depth and height
    items: [],
    terrain: { enabled: true, margin: 120, cell: 4, verge: 6, hills: 0, hillScale: 160, seed: 1, grassFx: true, ground: 'lush' },
    car: { preset: 'gt', x: 0, z: 0, heading: 0, visible: true },
    detail: { step: 1.5 }
  });
}

const num = (v, d, lo = -Infinity, hi = Infinity) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const pick = (v, allowed, d) => (allowed.includes(v) ? v : d);

/** One layout from whatever was saved: track, start line, pit lane and racing line. `out` starts as a new layout. */
function normLayout(out, src, points) {
  const t = src.track || {};
  out.track.defaultWidth = num(t.defaultWidth, 10, 2, 60);
  out.track.heightScale = num(t.heightScale, 1, 0.05, 20);
  out.track.nodes = Array.isArray(t.nodes) ? t.nodes.filter(nd => nd && Number.isFinite(+nd.x) && Number.isFinite(+nd.z)).map(nd => ({
    x: +nd.x, z: +nd.z,
    width: num(nd.width, out.track.defaultWidth, 2, 60),
    camber: num(nd.camber, 0, -45, 45),
    elevation: num(nd.elevation, 0, -2000, 9000),
    kerb: pick(nd.kerb, ['auto', 'off', 'left', 'right', 'both'], 'auto')
  })) : [];
  out.track.closed = !!t.closed && out.track.nodes.length >= 3;
  const at = q => q && Number.isFinite(+q.x) && Number.isFinite(+q.z);
  out.kerbs = !Array.isArray(src.kerbs) ? null : src.kerbs.filter(k => k && at(k.a) && at(k.b)).slice(0, MAX_KERBS).map(k => ({
    side: pick(k.side, ['left', 'right'], 'left'),
    type: pick(k.type, KERB_KEYS, 'normal'),
    width: num(k.width, 1.2, KERB_WIDTH[0], KERB_WIDTH[1]),
    a: { x: +k.a.x, z: +k.a.z }, b: { x: +k.b.x, z: +k.b.z }
  }));

  const s = src.start || {};
  out.start.x = Number.isFinite(s.x) ? s.x : null;
  out.start.z = Number.isFinite(s.z) ? s.z : null;
  out.start.slots = Math.round(num(s.slots, 16, 1, 40));
  out.start.spacing = num(s.spacing, 8, 4, 20);
  out.start.pole = pick(s.pole, ['left', 'right'], 'left');

  const pit = src.pit || {};
  out.pit.side = pick(pit.side, ['left', 'right'], 'right');
  out.pit.width = num(pit.width, 5, 3, 12);
  out.pit.apron = num(pit.apron, 4, 0, 12);
  out.pit.gap = num(pit.gap, 4, 0.5, 30);
  out.pit.boxes = Math.round(num(pit.boxes, 12, 1, 40));
  out.pit.nodes = Array.isArray(pit.nodes) ? pit.nodes.filter(nd => nd && Number.isFinite(+nd.x) && Number.isFinite(+nd.z)).map(nd => ({ x: +nd.x, z: +nd.z })) : [];
  out.pit.enabled = !!pit.enabled && out.pit.nodes.length >= 2;
  out.pit.garages = pit.garages !== false;
  out.pit.wall = pick(pit.wall, ['auto', ...Object.keys(BARRIER_TYPES)], 'auto');
  out.pit.limitIn = pit.limitIn == null ? null : num(pit.limitIn, null, 0, 5000);
  out.pit.limitOut = pit.limitOut == null ? null : num(pit.limitOut, null, 0, 5000);
  const ln = src.line || {};
  out.line = { pins: points(ln.pins, 400), clear: num(ln.clear, 1.3, 0.5, 5), ai: ln.ai !== false, show: !!ln.show };
}

/** Fill in anything missing and clamp everything to sane ranges. Never throws on odd input. */
export function normalize(input) {
  const base = newProject();
  const p = (input && typeof input === 'object') ? input : {};
  const out = base;
  const saved = Number.isFinite(p.version) ? p.version : VERSION;      // which version of the format the input is in

  const meta = p.meta || {};
  for (const key of Object.keys(base.meta)) out.meta[key] = typeof meta[key] === 'string' ? meta[key] : base.meta[key];

  const r = p.reference;
  if (r && typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:image/')) {
    out.reference = {
      name: typeof r.name === 'string' ? r.name : 'reference',
      dataUrl: r.dataUrl,
      x: num(r.x, 0), z: num(r.z, 0),
      mpp: num(r.mpp, 1, 1e-4, 1e4),
      rotation: num(r.rotation, 0, -360, 360),
      opacity: num(r.opacity, 0.6, 0, 1),
      visible: r.visible !== false,
      locked: !!r.locked,
      width: num(r.width, 0, 0), height: num(r.height, 0, 0),
      geo: null
    };
    // A satellite map knows where it is: the middle of the picture, and the real metres one pixel covers.
    const g = r.geo;
    if (g && Number.isFinite(+g.lat) && Number.isFinite(+g.lng) && +g.mpp > 0) {
      out.reference.geo = { lat: num(g.lat, 0, -85, 85), lng: num(g.lng, 0, -180, 180), mpp: num(g.mpp, 1, 1e-4, 1e4) };
    }
  }

  const points = (list, max) => (Array.isArray(list) ? list : []).filter(q => q && Number.isFinite(+q.x) && Number.isFinite(+q.z)).slice(0, max).map(q => ({ x: +q.x, z: +q.z }));

  // A project from before there were layouts is one layout: its track, start, pit lane and racing line.
  const given = Array.isArray(p.layouts) && p.layouts.length ? p.layouts.filter(l => l && typeof l === 'object').slice(0, MAX_LAYOUTS) : [];
  const sources = given.length ? given : [{ name: 'Main', track: p.track, start: p.start, pit: p.pit, line: p.line }];
  out.layouts = sources.map((src, i) => {
    const lay = newLayout(typeof src.name === 'string' && src.name.trim() ? src.name.trim().slice(0, 40) : `Layout ${i + 1}`);
    normLayout(lay, src, points);
    return lay;
  });
  out.layout = Math.round(num(p.layout, 0, 0, out.layouts.length - 1));
  const e = p.extras || {};
  out.extras.lines = e.lines !== false;
  out.extras.kerbs = e.kerbs !== false;
  out.extras.kerbRadius = num(e.kerbRadius, 90, 10, 500);
  out.extras.kerbWidth = num(e.kerbWidth, 1.2, 0.4, 3);
  out.extras.kerbType = pick(e.kerbType, KERB_KEYS, 'normal');
  out.extras.groove = e.groove !== false;
  out.extras.grooveAmount = num(e.grooveAmount, 60, 10, 150);
  out.extras.barriers = e.barriers !== false;
  out.extras.barrierDist = num(e.barrierDist, 10, 1, 60);
  // version 1 drew its barriers twice as tall as they are now for the same look
  const bh = num(e.barrierHeight, NaN);
  out.extras.barrierHeight = num(saved < 2 ? Math.round(bh * 50) / 100 : bh, 0.55, 0.4, 2);
  out.extras.barrierType = pick(e.barrierType, Object.keys(BARRIER_TYPES), 'armco');
  out.extras.runoffOffTrack = e.runoffOffTrack !== false;

  out.areas = (Array.isArray(p.areas) ? p.areas : []).slice(0, 300)
    .map(a => {
      const area = { kind: pick(a && a.kind, Object.keys(AREA_KINDS), 'tarmac'), points: points(a && a.points, 400) };
      if (area.kind === 'trees') {
        area.density = Math.round(num(a.density, TREE_DEFAULTS.density, 1, 100));
        area.tree = pick(a.tree, Object.keys(TREE_TYPES), TREE_DEFAULTS.tree);
        area.height = num(a.height, TREE_DEFAULTS.height, 3, 30);
        area.edge = a.edge !== false;          // thick at the edges and thin inside, unless switched off
      }
      return area;
    })
    .filter(a => a.points.length >= 3);
  out.barriers = (Array.isArray(p.barriers) ? p.barriers : []).slice(0, 600)
    .map(b => ({ type: pick(b && b.type, Object.keys(BARRIER_TYPES), 'armco'), closed: !!(b && b.closed), smooth: !b || b.smooth !== false, points: points(b && b.points, 3000) }))
    .filter(b => b.points.length >= 2);
  for (const b of out.barriers) if (b.points.length < 3) b.closed = false;
  out.items = (Array.isArray(p.items) ? p.items : []).filter(q => q && ITEM_KINDS[q.kind] && Number.isFinite(+q.x) && Number.isFinite(+q.z)).slice(0, 8000).map(q => {
    const k = ITEM_KINDS[q.kind];
    const item = { kind: q.kind, x: +q.x, z: +q.z, rot: ((num(q.rot, 0) % 360) + 360) % 360, size: num(q.size, k.size, k.min, k.max) };
    if (k.styles) item.style = pick(q.style, Object.keys(k.styles), Object.keys(k.styles)[0]);
    if (k.deep) item.depth = num(q.depth, k.depth, k.deep[0], k.deep[1]);
    if (k.high) item.height = num(q.height, k.height, k.high[0], k.high[1]);
    return item;
  });
  out.roads = (Array.isArray(p.roads) ? p.roads : []).slice(0, 300)
    .map(q => ({ surface: pick(q && q.surface, Object.keys(ROAD_SURFACES), ROAD_DEFAULTS.surface), width: num(q && q.width, ROAD_DEFAULTS.width, 2, 30),
      smooth: !q || q.smooth !== false, points: points(q && q.points, 2000) }))
    .filter(q => q.points.length >= 2);

  const tr = p.terrain || {};
  out.terrain.enabled = tr.enabled !== false;
  out.terrain.margin = num(tr.margin, 120, 20, 1000);
  out.terrain.cell = num(tr.cell, 4, 1, 25);
  out.terrain.verge = num(tr.verge, 6, 1, 30);
  out.terrain.hills = num(tr.hills, 0, 0, 200);
  out.terrain.hillScale = num(tr.hillScale, 160, 20, 2000);
  out.terrain.seed = Math.round(num(tr.seed, 1, 0, 999999));
  out.terrain.grassFx = tr.grassFx !== false;
  out.terrain.ground = pick(tr.ground, Object.keys(GROUND_TYPES), 'lush');

  const c = p.car || {};
  out.car.preset = pick(c.preset, Object.keys(CAR_PRESETS), 'gt');
  out.car.x = num(c.x, 0); out.car.z = num(c.z, 0);
  out.car.heading = num(c.heading, 0);
  out.car.visible = c.visible !== false;

  out.detail.step = num((p.detail || {}).step, 1.5, 0.75, 5);
  return out;
}

const FINE = new Set(['lat', 'lng', 'mpp']);      // a tenth of a millimetre is plenty for metres, not for degrees or a map's scale
export function serialize(project) {
  return JSON.stringify(project, (key, value) => {
    if (typeof value !== 'number' || Number.isInteger(value)) return value;
    const k = FINE.has(key) ? 1e9 : 1e4;
    return Math.round(value * k) / k;
  });
}

/**
 * Make the whole layout bigger or smaller about a point: where things are, and how high. Road and pit lane
 * widths, kerbs and barrier distances stay as they are (cars do not change size), and so does camber.
 * Heights scale with the plan so every slope stays as steep as it was.
 */
export function scaleLayout(project, f, cx, cz) {
  if (!(f > 0) || f === 1) return;
  const move = o => { o.x = cx + (o.x - cx) * f; o.z = cz + (o.z - cz) * f; };
  for (const l of project.layouts) {
    for (const n of l.track.nodes) { move(n); n.elevation *= f; }
    for (const n of l.pit.nodes) move(n);
    if (Number.isFinite(l.start.x) && Number.isFinite(l.start.z)) move(l.start);
    l.line.pins.forEach(move);
  }
  move(project.car);
  for (const a of project.areas) a.points.forEach(move);
  for (const b of project.barriers) b.points.forEach(move);
  for (const r of project.roads) r.points.forEach(move);
  project.items.forEach(move);
  const ref = project.reference;
  if (ref) { move(ref); ref.mpp *= f; }
}

/**
 * Exaggerate (f > 1) or flatten (f < 1) the heights: every node moves away from, or towards, the lowest
 * one, which stays where it is. track.heightScale remembers the total, so it can be taken back out.
 * Every layout is scaled alike, about the lowest node of them all, so the parts they share stay together.
 */
export function scaleHeights(project, f) {
  if (!(f > 0) || f === 1) return;
  let lo = Infinity;
  for (const l of project.layouts) for (const n of l.track.nodes) lo = Math.min(lo, n.elevation);
  for (const l of project.layouts) {
    for (const n of l.track.nodes) n.elevation = lo + (n.elevation - lo) * f;
    l.track.heightScale *= f;
  }
}

/**
 * The nodes from a to b, both included, for a Shift-click. On a closed track (`wrap`) it goes the
 * shorter way round, through the start if need be; otherwise simply the numbers in between.
 */
export function nodeRange(a, b, n, wrap = false) {
  const out = [];
  if (!(n > 0) || a < 0 || b < 0 || a >= n || b >= n) return out;
  if (!wrap) { for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i); return out; }
  const forward = (b - a + n) % n;
  if (forward <= n - forward) for (let k = 0; k <= forward; k++) out.push((a + k) % n);
  else for (let k = 0; k <= n - forward; k++) out.push((b + k) % n);
  return out;
}

export function parseProject(text) {
  let data;
  try { data = JSON.parse(text); } catch (err) { throw new Error('This file is not a track project (it is not valid JSON).'); }
  if (!data || data.format !== FORMAT) throw new Error('This file is not an AC Track Builder project.');
  if (data.version > VERSION) throw new Error('This project was saved by a newer version of AC Track Builder.');
  return normalize(data);
}

/** Folder / file name AC accepts: lowercase latin letters, digits, underscores, at most 32 characters. */
export function slugify(name) {
  let s = String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32).replace(/_+$/g, '');
  return s || 'my_track';
}

export const projectSlug = project => slugify(project.meta.slug || project.meta.name);

export function makeNode(project, x, z, like) {
  const src = like || project.track.nodes[project.track.nodes.length - 1];
  return {
    x, z,
    width: src ? src.width : project.track.defaultWidth,
    camber: 0,
    elevation: src ? src.elevation : 0,
    kerb: 'auto'
  };
}
