// Everything that goes into assettocorsa\content\tracks\<slug>\ , and the Blender .glb.

import { writeKn5 } from './kn5.js';
import { writeGlb } from './glb.js';
import { ddsFromPixels, ddsDxt5 } from './dds.js';
import { getTexture, texOf, GROUND_STYLES, MATERIALS, canvasToPng } from '../textures.js';
import { projectSlug, VERSION, layoutSlugs, layoutView } from '../model.js';
import { buildScene, deriveTrack } from '../build.js';
import { pathAt, sampleAt } from '../spline.js';
import { traceRibbon, traceCentre, pavedBounds, fitMap } from '../draw2d.js';
import { pitExtents } from '../road.js';
import { buildAiFiles } from './ai.js';

export const MARKER_FILE = 'ac-track-builder.json';

const fmt = (v, d = 3) => String(Math.round(v * 10 ** d) / 10 ** d);
const ini = lines => lines.join('\r\n') + '\r\n';

/** The meshes that go into the game model, in file order: everything solid first, then the alpha-blended decals. */
export function kn5Meshes(scene) {
  const meshes = scene.meshes.filter(m => !m.ref);
  return [...meshes.filter(m => !m.alpha), ...meshes.filter(m => m.alpha)];
}

function kn5Material(key, scene) {
  const m = MATERIALS[key], s = m.shade || {};
  const props = [['ksAmbient', s.ambient ?? 0.35], ['ksDiffuse', s.diffuse ?? 0.4], ['ksSpecular', s.specular ?? 0.05],
    ['ksSpecularEXP', s.specExp ?? 15], ['ksEmissive', 0], ['ksAlphaRef', m.cutout ? 0.5 : m.blend ? 0.3 : 0]];
  // the materials keep their names whatever the ground is; only the picture differs (scene.skin)
  const out = { name: `tb_${key}`, texture: m.tex ? `tb_${texOf(scene, m.tex)}.dds` : null, props };
  // the game drives the "alpha" value of the materials named in data\groove.ini as the track rubbers in
  if (m.alpha) { out.shader = 'ksPerPixelAlpha'; out.blend = 1; out.depth = 1; props.push(['alpha', 1]); }
  // as Kunos' tracks set theirs up: see-through things blend, cut-outs are alpha tested
  else if (m.blend) out.blend = 1;
  else if (m.cutout) { out.shader = 'ksPerPixelAT'; out.alphaTested = 1; }
  return out;
}

// Textures never change, so each is made into a .dds once (an export of several layouts uses them again
// and again). The pictures of trees are big and only ever cut out, so they are stored compressed.
const ddsCache = new Map();
function ddsOf(name) {
  if (!ddsCache.has(name)) ddsCache.set(name, name === 'tree' || name === 'treeAu' ? ddsDxt5(getTexture(name), { cutout: true }) : ddsFromPixels(getTexture(name)));
  return ddsCache.get(name);
}

export function sceneToKn5(scene, root, info) {
  const meshes = kn5Meshes(scene);
  const keys = [...new Set(meshes.map(m => m.mat))];
  const texNames = [...new Set(keys.map(k => MATERIALS[k].tex).filter(Boolean).map(n => texOf(scene, n)))];
  return writeKn5({
    root,
    textures: texNames.map(n => ({ name: `tb_${n}.dds`, data: ddsOf(n) })),
    materials: keys.map(k => kn5Material(k, scene)),
    meshes: meshes.map(m => ({ name: m.name, material: keys.indexOf(m.mat), pos: m.pos, nrm: m.nrm, uv: m.uv, idx: m.idx,
      shadows: m.shadows, renderable: !m.collision, transparent: !!MATERIALS[m.mat].blend })),
    dummies: scene.dummies
  }, info);
}

/** Eight hex digits that change whenever the bytes do (32-bit FNV-1a). */
export function contentTag(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The pattern of the model files this app writes for a track folder: <slug>_<tag>.kn5, and <slug>.kn5 before that. */
export const modelNamePattern = slug => new RegExp(`^${slug}(_[0-9a-f]{8})?\\.kn5$`);

/**
 * The game model, under a file name (and root node name) that changes whenever its contents do.
 *
 * Why: Custom Shaders Patch keeps the bounding box of every mesh in a cache of its own
 * (assettocorsa\cache\meshes_metadata, one file per track folder) and does not notice that a model
 * file was replaced. After a re-export under the same name, meshes that sit at the same place in the
 * file as before (the first stretches of road) were drawn with the previous version's boxes, so the
 * road vanished whenever the old box left the view. What the cache keys on exactly is not documented,
 * but a model under a file name the patch has not seen gets fresh entries: confirmed in the game
 * (CSP 0.2.11) on a track that showed the fault, 12 December 2026.
 */
export function modelFile(scene, slug) {
  const hole = '00000000', info = {};
  const bytes = sceneToKn5(scene, `${slug}_${hole}`, info);
  const tag = contentTag(bytes);
  bytes.set(new TextEncoder().encode(tag), info.rootNameAt + slug.length + 1);   // slugs are plain ASCII
  return { name: `${slug}_${tag}.kn5`, bytes };
}

/** data\groove.ini: the rubber meshes the game fades in as grip builds. Values are in the range Kunos' tracks use. */
function grooveIni(scene) {
  const names = scene.meshes.filter(m => m.mat === 'groove').map(m => m.name);
  const out = ['[HEADER]', `GROOVES_NUMBER=${names.length}`];
  names.forEach((name, k) => out.push('', `[GROOVE_${k}]`, `NAME=${name}`, 'MIN=0.6', 'MAX=1', 'MULT=5'));
  return ini(out);
}

/** extension\ext_config.ini: read by Custom Shaders Patch only. Asks it to grow 3D grass on the grass meshes. */
function extConfig(project, used) {
  const out = ['; Written by AC Track Builder. Only Custom Shaders Patch reads this file; Assetto Corsa itself ignores it.'];
  // (nothing grows on bare sand or dirt)
  const bare = (GROUND_STYLES[project.terrain.ground] || {}).bare;
  if (project.terrain.grassFx && used.has('grass') && !bare) {
    out.push('', '[GRASS_FX]', 'GRASS_MATERIALS = tb_grass',
      `OCCLUDING_MATERIALS = ${['asphalt', 'pit', 'kerb', 'sausage', 'runoff', 'gravel', 'concrete'].filter(k => used.has(k)).map(k => `tb_${k}`).join(', ')}`);
    if (used.has('wear')) out.push('OCCLUDING_MATERIALS_ALPHA = tb_wear');
  }
  return ini(out);
}

function newCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function fillPaved(ctx, D, map, style) {
  ctx.fillStyle = style;
  ctx.beginPath(); traceRibbon(ctx, D.path, D.half, D.half, map); ctx.fill('evenodd');
  if (D.pit) { const e = pitExtents(D.pit, false); ctx.beginPath(); traceRibbon(ctx, D.pit.path, e.extL, e.extR, map); ctx.fill('evenodd'); }
}

function trackMap(D) {
  const b = pavedBounds(D), margin = 20;
  const w = b.maxX - b.minX, h = b.maxZ - b.minZ;
  const scale = Math.max(1, Math.max(w, h) / 1560);        // metres per pixel
  const cw = Math.ceil(w / scale + 2 * margin), ch = Math.ceil(h / scale + 2 * margin);
  const c = newCanvas(cw, ch), ctx = c.getContext('2d');
  const map = (x, z) => [(x - b.minX) / scale + margin, (z - b.minZ) / scale + margin];
  fillPaved(ctx, D, map, '#ffffff');
  const text = ini(['[PARAMETERS]', `WIDTH=${fmt(cw)}`, `HEIGHT=${fmt(ch)}`, `MARGIN=${margin}`, `SCALE_FACTOR=${fmt(scale, 5)}`, 'MAX_SIZE=1600',
    `X_OFFSET=${fmt(margin * scale - b.minX)}`, `Z_OFFSET=${fmt(margin * scale - b.minZ)}`, 'DRAWING_SIZE=10']);
  return { canvas: c, ini: text };
}

function outlineImage(D) {
  const c = newCanvas(365, 192), ctx = c.getContext('2d');
  const map = fitMap(pavedBounds(D), 365, 192, 14);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath(); traceCentre(ctx, D.path, map);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 6; ctx.stroke();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5; ctx.stroke();
  return c;
}

function previewImage(project, D, name) {
  const c = newCanvas(355, 200), ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 200);
  g.addColorStop(0, '#4f7a3a'); g.addColorStop(1, '#35582a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 355, 200);
  const map = fitMap(pavedBounds(D), 355, 200, 22);
  ctx.lineJoin = 'round';
  ctx.beginPath(); traceCentre(ctx, D.path, map);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = Math.max(5, sampleAt(D.path, D.W, 0) * map.scale + 4); ctx.stroke();
  fillPaved(ctx, D, map, '#3d3e44');
  ctx.beginPath(); traceCentre(ctx, D.path, map);
  ctx.strokeStyle = '#3d3e44'; ctx.lineWidth = 2.5; ctx.stroke();          // keeps thin tracks visible at this size
  const q = pathAt(D.path, D.startS), hw = Math.max(sampleAt(D.path, D.W, D.startS) / 2, 3 / map.scale);
  const a = map(q.x + q.nx * hw, q.z + q.nz * hw), b = map(q.x - q.nx * hw, q.z - q.nz * hw);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  ctx.font = '600 15px "Segoe UI", sans-serif'; ctx.textBaseline = 'bottom';
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillText(name, 11, 191);
  ctx.fillStyle = '#ffffff'; ctx.fillText(name, 10, 190);
  return c;
}

function camerasIni(D) {
  const P = D.path, L = D.length;
  const count = Math.max(4, Math.min(24, Math.round(L / 250)));
  const out = ['[HEADER]', 'VERSION=3', `CAMERA_COUNT=${count}`, 'SET_NAME=TV 1', ''];
  for (let k = 0; k < count; k++) {
    const s = D.startS + (k + 0.5) / count * L, q = pathAt(P, s);
    const y = sampleAt(P, D.Y, s), off = sampleAt(P, D.half, s) + 14;
    const side = k % 2 === 0 ? 1 : -1;
    const pos = [q.x + q.nx * off * side, y + 6, q.z + q.nz * off * side];
    let f = [q.x - pos[0], y + 1 - pos[1], q.z - pos[2]];
    const fl = Math.hypot(f[0], f[1], f[2]) || 1; f = f.map(v => v / fl);
    out.push(`[CAMERA_${k}]`, `NAME=${k + 1}`, `POSITION=${fmt(pos[0])} ,${fmt(pos[1])} ,${fmt(pos[2])}`,
      `FORWARD=${fmt(f[0], 5)} ,${fmt(f[1], 5)} ,${fmt(f[2], 5)}`, 'UP=0 ,1 ,0', 'MIN_FOV=10', 'MAX_FOV=35',
      `IN_POINT=${fmt(k / count, 4)}`, `OUT_POINT=${fmt((k + 1) / count, 4)}`,
      'SHADOW_SPLIT0=50', 'SHADOW_SPLIT1=180', 'SHADOW_SPLIT2=600', 'NEAR_PLANE=1', 'FAR_PLANE=15000',
      'MIN_EXPOSURE=0.35', 'MAX_EXPOSURE=0.55', 'DOF_FACTOR=0', 'DOF_RANGE=10000', 'DOF_FOCUS=0', 'DOF_MANUAL=0',
      'SPLINE=', 'SPLINE_ROTATION=0', 'FOV_GAMMA=1', 'SPLINE_ANIMATION_LENGTH=15', 'IS_FIXED=0', '');
  }
  return ini(out);
}

const SURFACES = ini([
  '[SURFACE_0]', 'KEY=PITLANE', 'FRICTION=0.97', 'DAMPING=0', 'WAV=', 'WAV_PITCH=0', 'FF_EFFECT=NULL', 'DIRT_ADDITIVE=0.05',
  'BLACK_FLAG_TIME=0', 'IS_VALID_TRACK=1', 'SIN_HEIGHT=0', 'SIN_LENGTH=0', 'IS_PITLANE=1', 'VIBRATION_GAIN=0', 'VIBRATION_LENGTH=0',
  // tarmac runoff: grips like the road, but a lap that uses it does not count (gravel uses the game's own SAND)
  '', '[SURFACE_1]', 'KEY=RUNOFF', 'FRICTION=0.96', 'DAMPING=0', 'WAV=', 'WAV_PITCH=0', 'FF_EFFECT=NULL', 'DIRT_ADDITIVE=0',
  'BLACK_FLAG_TIME=0', 'IS_VALID_TRACK=0', 'SIN_HEIGHT=0', 'SIN_LENGTH=0', 'IS_PITLANE=0', 'VIBRATION_GAIN=0', 'VIBRATION_LENGTH=0',
  // a gravel service road: firm enough to drive on (unlike SAND, a gravel trap), dusty, and off the track
  '', '[SURFACE_2]', 'KEY=DIRT', 'FRICTION=0.88', 'DAMPING=0', 'WAV=', 'WAV_PITCH=0', 'FF_EFFECT=NULL', 'DIRT_ADDITIVE=0.3',
  'BLACK_FLAG_TIME=0', 'IS_VALID_TRACK=0', 'SIN_HEIGHT=0', 'SIN_LENGTH=0', 'IS_PITLANE=0', 'VIBRATION_GAIN=0', 'VIBRATION_LENGTH=0',
  // a painted kerb: flat paint on tarmac, part of the track, a touch less grip than the road and nothing to feel
  '', '[SURFACE_3]', 'KEY=PAINT', 'FRICTION=0.95', 'DAMPING=0', 'WAV=', 'WAV_PITCH=0', 'FF_EFFECT=NULL', 'DIRT_ADDITIVE=0',
  'BLACK_FLAG_TIME=0', 'IS_VALID_TRACK=1', 'SIN_HEIGHT=0', 'SIN_LENGTH=0', 'IS_PITLANE=0', 'VIBRATION_GAIN=0', 'VIBRATION_LENGTH=0']);

/**
 * The files of one layout as [{ path, data }] (data: Uint8Array or string). `project` is the project as
 * it is with that layout current (layoutView). Where they go is in `o`:
 *   dir       '' for a track with one layout, else '<layout>/' (map.png, data and ai live under it)
 *   ui        'ui/' or 'ui/<layout>/'
 *   models    'models.ini' or 'models_<layout>.ini'
 *   base      what the model file is named after: <slug>, or <slug>_<layout>
 *   name      the name shown in the game
 * This is how Kunos' own tracks with several layouts are laid out (checked against Brands Hatch: gp and indy).
 */
async function layoutFiles(project, D, scene, o) {
  if (!D.ok || !D.closed) throw new Error('Close the track into a loop before exporting.');
  const meta = project.meta;
  const files = [];
  const add = (path, data) => files.push({ path, data });

  // The desktop app removes the model an earlier export left in the folder (see exportTrack in electron/main.js).
  const model = modelFile(scene, o.base);
  add(model.name, model.bytes);
  add(o.models, ini(['[MODEL_0]', `FILE=${model.name}`, 'POSITION=0,0,0', 'ROTATION=0,0,0']));

  const tags = meta.tags.split(',').map(t => t.trim()).filter(Boolean);
  add(`${o.ui}ui_track.json`, JSON.stringify({
    name: o.name, description: meta.description, tags: tags.length ? tags : ['circuit'], geotags: [],
    country: meta.country, city: meta.city,
    length: String(Math.round(scene.info.length)), width: String(Math.round(scene.info.width)),
    pitboxes: String(scene.info.pitboxes), run: scene.info.clockwise ? 'clockwise' : 'anti-clockwise',
    author: meta.author, version: '1.0'
  }, null, '\t'));
  add(`${o.ui}preview.png`, await canvasToPng(previewImage(project, D, o.name)));
  add(`${o.ui}outline.png`, await canvasToPng(outlineImage(D)));

  const map = trackMap(D), dir = o.dir;
  add(`${dir}map.png`, await canvasToPng(map.canvas));
  add(`${dir}data/map.ini`, map.ini);
  add(`${dir}data/surfaces.ini`, SURFACES);
  add(`${dir}data/lighting.ini`, ini(['[LIGHTING]', 'SUN_PITCH_ANGLE=45', 'SUN_HEADING_ANGLE=45']));
  add(`${dir}data/crew.ini`, ini(['[HEADER]', `SIDE=${project.pit.side === 'left' ? 1 : -1}\t\t; 1 = left , -1 = right`]));
  add(`${dir}data/audio_sources.ini`, ini(['; no reverb zones']));
  add(`${dir}data/cameras.ini`, camerasIni(D));
  // Always written, so that exporting again with the option switched off replaces the earlier file.
  add(`${dir}data/groove.ini`, grooveIni(scene));

  // The AI line: the racing line, and the way through the pits. Switched off (or without a pit lane),
  // the same empty placeholders Kunos ships with the Drift track.
  const stub = new Uint8Array(12); stub[0] = 3;
  const ai = project.line && project.line.ai ? buildAiFiles(D, scene) : null;
  add(`${dir}ai/fast_lane.ai`, ai ? ai.fast : stub);
  add(`${dir}ai/pit_lane.ai`, ai && ai.pit ? ai.pit : stub.slice());
  return { files, model: model.name };
}

/** What every layout shares: the Custom Shaders Patch settings, and the marker that says this app made the folder and what it wrote. */
function sharedFiles(project, files, models, used, layouts) {
  const add = (path, data) => files.push({ path, data });
  add('extension/ext_config.ini', extConfig(project, used));
  const written = [...files.map(f => f.path), MARKER_FILE];
  add(MARKER_FILE, JSON.stringify({ app: 'AC Track Builder', format: VERSION, name: project.meta.name, model: models[0], models, layouts, files: written, exported: new Date().toISOString() }, null, 2));
}
const usedMaterials = scene => kn5Meshes(scene).map(m => m.mat);

/** The complete folder of a track with one layout, from a scene already built. Needs a closed track. */
export async function buildAcFiles(project, D, scene) {
  const slug = projectSlug(project);
  const part = await layoutFiles(project, D, scene, { dir: '', ui: 'ui/', models: 'models.ini', base: slug, name: project.meta.name });
  sharedFiles(project, part.files, [part.model], new Set(usedMaterials(scene)), []);
  return { slug, files: part.files, model: part.model };
}

/**
 * The complete track folder, every layout of the project: builds each layout's scene and writes its
 * files. A project with one layout comes out exactly as buildAcFiles makes it; one with several gets
 * a model, a models_<layout>.ini, a <layout>\ folder and a ui\<layout>\ folder each.
 * @param opts  { maxTerrainVerts, onLayout(index, count, name): called (and awaited) before each layout is built }
 * @returns { slug, files, layouts: [{ name, slug, model, info: scene.info, cell }] }
 */
export async function buildAcExport(project, opts = {}) {
  const slug = projectSlug(project), many = project.layouts.length > 1, names = layoutSlugs(project);
  const files = [], models = [], layouts = [], used = new Set();
  for (let i = 0; i < project.layouts.length; i++) {
    if (!many && i !== project.layout) continue;
    const lay = project.layouts[i], view = many ? layoutView(project, i) : project;
    if (opts.onLayout) await opts.onLayout(layouts.length, project.layouts.length, lay.name);
    const D = deriveTrack(view);
    if (!D.ok || !D.closed) throw new Error(many ? `The layout “${lay.name}” is not a closed loop yet. Close it, or delete the layout, and export again.` : 'Close the track into a loop before exporting.');
    const scene = buildScene(view, D, { maxTerrainVerts: opts.maxTerrainVerts });
    const part = await layoutFiles(view, D, scene, many
      ? { dir: `${names[i]}/`, ui: `ui/${names[i]}/`, models: `models_${names[i]}.ini`, base: `${slug}_${names[i]}`, name: `${project.meta.name} - ${lay.name}` }
      : { dir: '', ui: 'ui/', models: 'models.ini', base: slug, name: project.meta.name });
    files.push(...part.files); models.push(part.model);
    for (const k of usedMaterials(scene)) used.add(k);
    layouts.push({ name: lay.name, slug: many ? names[i] : '', model: part.model, info: scene.info });
  }
  sharedFiles(project, files, models, used, many ? layouts.map(l => l.slug) : []);
  return { slug, files, layouts };
}

function dataUrlBytes(url) {
  const m = /^data:(image\/(?:png|jpeg));base64,(.*)$/s.exec(url || '');
  if (!m) return null;
  const bin = atob(m[2]), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return { mime: m[1], data: out };
}

/** The Blender file: every mesh and spawn point, the reference car, and the reference image as a ground plane. */
export async function sceneToGlb(project, scene) {
  const slug = projectSlug(project);
  // Collision-only walls get a material of their own, so they are easy to pick out (and hide) in Blender.
  const keyOf = m => (m.collision ? 'collision' : m.mat);
  const keys = [...new Set(scene.meshes.map(keyOf))];
  const texFor = k => (MATERIALS[k].tex ? texOf(scene, MATERIALS[k].tex) : null);
  const texNames = [...new Set(keys.filter(k => k !== 'collision').map(texFor).filter(Boolean))];
  const images = [];
  for (const n of texNames) images.push({ name: `tb_${n}`, mime: 'image/png', data: await canvasToPng(getTexture(n)) });
  const materials = keys.map(k => (k === 'collision'
    ? { name: 'tb_collision', color: [255, 60, 200], opacity: 0.25 }
    : { name: `tb_${k}`, color: MATERIALS[k].color, image: MATERIALS[k].tex ? texNames.indexOf(texFor(k)) : null,
      blend: !!(MATERIALS[k].alpha || MATERIALS[k].blend), cutout: !!MATERIALS[k].cutout }));
  const meshes = scene.meshes.map(m => ({ name: m.name, material: keys.indexOf(keyOf(m)), pos: m.pos, nrm: m.nrm, uv: m.uv, idx: m.idx }));

  const ref = project.reference, img = ref && ref.width && ref.height ? dataUrlBytes(ref.dataUrl) : null;
  if (img) {
    images.push({ name: 'reference', mime: img.mime, data: img.data });
    materials.push({ name: 'REF_image', color: [255, 255, 255], image: images.length - 1 });
    const hw = ref.width * ref.mpp / 2, hh = ref.height * ref.mpp / 2, a = ref.rotation * Math.PI / 180;
    const cs = Math.cos(a), sn = Math.sin(a), y = scene.bounds.min[1] - 1;
    const corner = (lx, lz) => [ref.x + lx * cs - lz * sn, y, ref.z + lx * sn + lz * cs];
    const c = [corner(-hw, -hh), corner(hw, -hh), corner(hw, hh), corner(-hw, hh)];
    meshes.push({
      name: 'REF_image', material: materials.length - 1,
      pos: new Float32Array(c.flat()), nrm: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), idx: new Uint32Array([0, 3, 1, 1, 3, 2])
    });
  }
  return writeGlb({ name: slug, materials, images, meshes, dummies: scene.dummies });
}
