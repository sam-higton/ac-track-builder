// In-browser tests. Serve the project folder (tools\serve.ps1) and open /tests/tests.html.

import { buildPath, interpolateNodes, projectToPath, pathAt, sampleAt, signedArea } from '../js/spline.js';
import { newProject, normalize, serialize, parseProject, slugify, scaleLayout, scaleHeights, nodeRange, makeItem, itemFootprint, ITEM_KINDS, BARRIER_TYPES, TREE_TYPES, GROUND_TYPES, TREE_DEFAULTS, paintedAreas, layoutView, copyLayout, layoutSlugs, MAX_LAYOUTS } from '../js/model.js';
import { roadLine, serviceAreas, otherLayouts, gateRuns } from '../js/roads.js';
import { TREE_KINDS, TREE_MIXES, MAX_TREES, treeSpacing, treeEstimate, scatterTrees, edgeShare, EDGE_BAND, EDGE_FADE, EDGE_CORE } from '../js/trees.js';
import { KERB_TYPES, KERB_KEYS, KERB_PROFILE, SAUSAGE, kerbRange, kerbFromRange, reverseKerbs, kerbHeight, profileHeight, MAX_KERBS } from '../js/kerbs.js';
import { View3D } from '../js/view3d.js';
import { readAi, writeAi, buildGrid, fastLane, pitLane, heightSampler } from '../js/export/ai.js';
import { ProfileView, zoomWindow, slideWindow, MIN_SPAN, MAX_VZOOM } from '../js/profile.js';
import * as geo from '../js/geo.js';
import { deriveTrack, buildScene } from '../js/build.js';
import { sampleProject } from '../js/sample.js';
import { writeKn5, readKn5 } from '../js/export/kn5.js';
import { readGlb } from '../js/export/glb.js';
import { sceneToKn5, sceneToGlb, buildAcFiles, buildAcExport, kn5Meshes, modelNamePattern, MARKER_FILE } from '../js/export/acfolder.js';
import { ddsFromPixels, readDds, ddsDxt5, readDxt5 } from '../js/export/dds.js';
import { racingLine, lineSpeeds, lineInfo, rubberAmount, LINE_EDGE_CLEAR } from '../js/line.js';
import { armcoRun, armcoRails, armcoTop, armcoFoot } from '../js/road.js';
import { MeshBuilder } from '../js/mesh.js';
import { getTexture, textureNames, grooveV, grooveMarkU, GROOVE_BAND_U, GROOVE_MARKS, MATERIALS, TREE_SHAPES, TREE_ATLASES, TREE_VARIANTS, TREE_CELL, treeCell, GROUND_STYLES, groundSkin, texOf, alphaAt } from '../js/textures.js';
import { pointInPoly, triangulate, areaIndex } from '../js/areas.js';
import { barrierLine, simplifyLine, BARRIER_HEIGHT } from '../js/barriers.js';
import { GARAGE } from '../js/track.js';

const lines = [];
let passed = 0, failed = 0;
const out = document.getElementById('out');
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || 'value'}: expected ${b} +/- ${tol}, got ${a}`);

async function test(name, fn) {
  const t0 = performance.now();
  try {
    const note = await fn();
    passed++;
    lines.push(`<span class="ok">ok</span>   ${name}${note ? '  — ' + note : ''}  (${Math.round(performance.now() - t0)} ms)`);
  } catch (err) {
    failed++;
    lines.push(`<span class="bad">FAIL</span> ${name}: ${err.message}`);
    console.error(name, err);
  }
  out.innerHTML = lines.join('\n');
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function checkMeshes(scene) {
  for (const m of scene.meshes) {
    const vc = m.pos.length / 3;
    assert(vc > 0 && m.idx.length > 0 && m.idx.length % 3 === 0, `${m.name}: empty or ragged mesh`);
    assert(m.nrm.length === m.pos.length && m.uv.length === vc * 2, `${m.name}: attribute sizes differ`);
    assert(vc <= 65535, `${m.name}: ${vc} vertices`);
    for (const arr of [m.pos, m.nrm, m.uv]) for (let i = 0; i < arr.length; i++) assert(Number.isFinite(arr[i]), `${m.name}: non-finite value`);
    for (let i = 0; i < m.idx.length; i++) assert(m.idx[i] < vc, `${m.name}: index out of range`);
    for (let i = 0; i < m.nrm.length; i += 3) near(Math.hypot(m.nrm[i], m.nrm[i + 1], m.nrm[i + 2]), 1, 1e-3, `${m.name} normal length`);
  }
}

/** Smallest face-normal Y over all triangles of the meshes whose name matches. */
function minFaceUp(scene, re) {
  let min = Infinity, tris = 0;
  for (const m of scene.meshes) {
    if (!re.test(m.name)) continue;
    const p = m.pos;
    for (let t = 0; t < m.idx.length; t += 3) {
      const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3;
      const n = cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]);
      const l = Math.hypot(n[0], n[1], n[2]);
      if (l < 1e-9) continue;
      min = Math.min(min, n[1] / l); tris++;
    }
  }
  return { min, tris };
}

function checkDummies(scene, D) {
  const by = Object.fromEntries(scene.dummies.map(d => [d.name, d]));
  for (const name of ['AC_START_0', 'AC_START_1', 'AC_PIT_0', 'AC_HOTLAP_START_0', 'AC_TIME_0_L', 'AC_TIME_0_R', 'AC_TIME_1_L', 'AC_TIME_1_R']) assert(by[name], `missing ${name}`);
  for (const d of scene.dummies) {
    near(Math.hypot(...d.fwd), 1, 1e-6, `${d.name} forward length`);
    const f = cross(d.left, [0, 1, 0]);                // right-handed frame: left x up = forward
    near(dot(f, d.fwd), 1, 1e-6, `${d.name} handedness`);
    assert(/^AC_(START|PIT|HOTLAP_START|TIME)_\d+(_[LR])?$/.test(d.name), `unexpected dummy name ${d.name}`);
  }
  const s0 = by.AC_START_0, s1 = by.AC_START_1;
  assert(dot([s1.pos[0] - s0.pos[0], 0, s1.pos[2] - s0.pos[2]], s0.fwd) < -3, 'AC_START_1 is not behind AC_START_0');
  const tl = by.AC_TIME_0_L, tr = by.AC_TIME_0_R;
  assert(dot([tl.pos[0] - tr.pos[0], 0, tl.pos[2] - tr.pos[2]], tl.left) > 5, 'AC_TIME_0_L is not on the left');
  // forward follows the lap: the point a little further along the centreline lies ahead of the start slot
  const pr = projectToPath(D.path, s0.pos[0], s0.pos[2]);
  const i2 = (pr.i + 3) % D.path.n;
  assert(dot([D.path.x[i2] - pr.x, 0, D.path.z[i2] - pr.z], s0.fwd) > 0, 'AC_START_0 does not face along the lap');
  // every spawn point sits about a metre above the road
  const y = sampleAt(D.path, D.Y, pr.s);
  assert(s0.pos[1] - y > 0.5 && s0.pos[1] - y < 2.5, `AC_START_0 is ${s0.pos[1] - y} m above the centreline height`);
}

function checkWallsOffRoad(scene, D) {
  let worst = Infinity;
  for (const m of scene.meshes) {
    if (!/^1WALL_barrier/.test(m.name)) continue;
    for (let i = 0; i < m.pos.length; i += 3 * 5) {
      const pr = projectToPath(D.path, m.pos[i], m.pos[i + 2]);
      worst = Math.min(worst, Math.abs(pr.d) - sampleAt(D.path, D.half, pr.s));
    }
  }
  assert(worst > 0.3, `a barrier comes within ${worst.toFixed(2)} m of the road`);
  return worst;
}

function checkTerrainUnderRoad(scene, D) {
  let checked = 0, worst = Infinity;
  for (const m of scene.meshes) {
    if (!/^1GRASS_terrain/.test(m.name)) continue;
    for (let i = 0; i < m.pos.length; i += 3 * 3) {
      const pr = projectToPath(D.path, m.pos[i], m.pos[i + 2]);
      const half = sampleAt(D.path, D.half, pr.s);
      if (Math.abs(pr.d) > half - 0.3) continue;
      const roadY = sampleAt(D.path, D.Y, pr.s) + pr.d * sampleAt(D.path, D.tanB, pr.s);
      worst = Math.min(worst, roadY - m.pos[i + 1]); checked++;
    }
  }
  assert(checked > 20, 'no terrain vertices found under the road');
  assert(worst > 0.15, `terrain comes within ${worst.toFixed(3)} m of the road surface from below`);
  return `${checked} points, closest ${worst.toFixed(2)} m below`;
}

function checkEdgesMeet(scene) {
  // every road-edge vertex should coincide with a kerb or verge vertex (except where the pit lane joins)
  const keys = new Set();
  const key = (x, y, z) => `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
  for (const m of scene.meshes) {
    if (!/^1(KERB|PAINT|GRASS_verge)/.test(m.name)) continue;
    for (let i = 0; i < m.pos.length; i += 3) keys.add(key(m.pos[i], m.pos[i + 1], m.pos[i + 2]));
  }
  let edge = 0, hit = 0;
  for (const m of scene.meshes) {
    if (!/^1ROAD/.test(m.name)) continue;
    for (let v = 0; v < m.pos.length / 3; v++) {
      if (m.uv[v * 2] > 1e-6) continue;                 // u = 0 is the left edge
      edge++;
      if (keys.has(key(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]))) hit++;
    }
  }
  assert(edge > 50, 'no road edge vertices found');
  assert(hit / edge > 0.9, `only ${hit} of ${edge} left-edge road vertices meet a kerb or verge`);
  return `${hit}/${edge} edge vertices shared`;
}

/**
 * Looks for grass lying on, or less than `clear` metres under, the paved meshes whose name matches:
 * two surfaces at one height flicker, and the game cannot tell which one the car is on.
 */
function grassOnPaving(scene, re, clear = 0.02) {
  const cell = 4, grid = new Map();
  for (const m of scene.meshes) {
    if (!/^1GRASS/.test(m.name)) continue;
    const p = m.pos;
    for (let t = 0; t < m.idx.length; t += 3) {
      const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3;
      const gx1 = Math.floor(Math.max(p[a], p[b], p[c]) / cell), gz1 = Math.floor(Math.max(p[a + 2], p[b + 2], p[c + 2]) / cell);
      for (let gx = Math.floor(Math.min(p[a], p[b], p[c]) / cell); gx <= gx1; gx++) {
        for (let gz = Math.floor(Math.min(p[a + 2], p[b + 2], p[c + 2]) / cell); gz <= gz1; gz++) {
          const k = gx * 65536 + gz;
          let l = grid.get(k); if (!l) grid.set(k, l = []);
          l.push(p, a, b, c, m.name);
        }
      }
    }
  }
  const res = { samples: 0, hits: 0, worst: -Infinity, at: '' };
  for (const m of scene.meshes) {
    if (!re.test(m.name)) continue;
    const p = m.pos;
    for (let t = 0; t < m.idx.length; t += 3) {
      const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3;
      for (const [u, v] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2]]) {
        const w = 1 - u - v, x = u * p[a] + v * p[b] + w * p[c], y = u * p[a + 1] + v * p[b + 1] + w * p[c + 1], z = u * p[a + 2] + v * p[b + 2] + w * p[c + 2];
        res.samples++;
        const l = grid.get(Math.floor(x / cell) * 65536 + Math.floor(z / cell));
        if (!l) continue;
        for (let k = 0; k < l.length; k += 5) {
          const q = l[k], i = l[k + 1], j = l[k + 2], h = l[k + 3];
          const det = (q[j + 2] - q[h + 2]) * (q[i] - q[h]) + (q[h] - q[j]) * (q[i + 2] - q[h + 2]);
          if (Math.abs(det) < 1e-9) continue;
          const bu = ((q[j + 2] - q[h + 2]) * (x - q[h]) + (q[h] - q[j]) * (z - q[h + 2])) / det;
          const bv = ((q[h + 2] - q[i + 2]) * (x - q[h]) + (q[i] - q[h]) * (z - q[h + 2])) / det;
          if (bu < 0 || bv < 0 || bu + bv > 1) continue;
          const gy = bu * q[i + 1] + bv * q[j + 1] + (1 - bu - bv) * q[h + 1];
          if (gy > y - clear) { res.hits++; if (gy - y > res.worst) { res.worst = gy - y; res.at = `${l[k + 4]} near ${x.toFixed(1)}, ${z.toFixed(1)}`; } }
        }
      }
    }
  }
  return res;
}

await test('spline: circle length, curvature and uniform spacing', () => {
  const pts = [];
  for (let k = 0; k < 16; k++) pts.push({ x: 100 * Math.cos(k / 16 * 2 * Math.PI), z: 100 * Math.sin(k / 16 * 2 * Math.PI) });
  const p = buildPath(pts, true, 1.5);
  near(p.length, 2 * Math.PI * 100, 2 * Math.PI * 100 * 0.01, 'length');
  let kmin = Infinity, kmax = -Infinity;
  for (let i = 0; i < p.n; i++) { kmin = Math.min(kmin, p.k[i]); kmax = Math.max(kmax, p.k[i]); }
  // increasing angle with z down the screen is clockwise on screen = turning right = negative curvature
  near(kmin, -0.01, 0.002, 'curvature min'); near(kmax, -0.01, 0.002, 'curvature max');
  assert(signedArea(pts) > 0, 'clockwise polygon should have positive area');
  for (let i = 0; i < p.n; i++) {
    const b = (i + 1) % p.n;
    near(Math.hypot(p.x[b] - p.x[i], p.z[b] - p.z[i]), p.ds, p.ds * 0.02, 'step');
    near(p.nx[i] * p.tx[i] + p.nz[i] * p.tz[i], 0, 1e-9, 'normal is perpendicular');
  }
  // left normal of a clockwise circle points outward
  assert(p.nx[0] * p.x[0] + p.nz[0] * p.z[0] > 0, 'left of a clockwise circle should be outside');
  return `${p.n} samples`;
});

await test('spline: node values interpolate without overshoot', () => {
  const pts = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }];
  const p = buildPath(pts, true, 1);
  const vals = [0, 10, 10, 3];
  const arr = interpolateNodes(p, vals);
  let lo = Infinity, hi = -Infinity;
  for (const v of arr) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert(lo >= -1e-9 && hi <= 10 + 1e-9, `range ${lo}..${hi}`);
  for (let j = 0; j < 4; j++) near(sampleAt(p, arr, p.nodeS[j]), vals[j], 0.05, `value at node ${j}`);
  const open = buildPath(pts, false, 1), arr2 = interpolateNodes(open, vals);
  near(arr2[0], 0, 1e-6, 'open start'); near(arr2[open.n - 1], 3, 1e-6, 'open end');
});

await test('model: save and load round trip, slugs', () => {
  const p = sampleProject();
  p.reference = { name: 'r.png', dataUrl: 'data:image/png;base64,AAAA', x: 3, z: 4, mpp: 0.5, rotation: 10, opacity: 0.4, visible: true, locked: false, width: 10, height: 20 };
  const q = parseProject(serialize(p));
  assert(JSON.stringify(q) === JSON.stringify(normalize(JSON.parse(serialize(p)))), 'round trip differs');
  assert(q.track.nodes.length === p.track.nodes.length && q.pit.enabled && q.reference.mpp === 0.5, 'fields lost');
  assert(slugify('Côte d\'Azur GP 2026!') === 'cote_d_azur_gp_2026', slugify('Côte d\'Azur GP 2026!'));
  assert(slugify('x'.repeat(60)).length === 32 && slugify('') === 'my_track', 'slug limits');
  let threw = false; try { parseProject('{"format":"other"}'); } catch (e) { threw = true; }
  assert(threw, 'foreign file accepted');
  // version 1 files stored barriers at twice the height they are drawn at now
  assert(q.version === 7 && JSON.parse(serialize(p)).version === 7, 'saved version');
  const old = parseProject(JSON.stringify({ format: 'ac-track-builder', version: 1, extras: { barrierHeight: 1.1 } }));
  assert(old.version === 7 && old.extras.barrierHeight === 0.55, `version 1 barrier of 1.1 m became ${old.extras.barrierHeight}`);
  assert(parseProject(JSON.stringify({ format: 'ac-track-builder', version: 1, extras: {} })).extras.barrierHeight === 0.55, 'version 1 without a height');
  assert(parseProject(JSON.stringify({ format: 'ac-track-builder', version: 2, extras: { barrierHeight: 1.1 } })).extras.barrierHeight === 1.1, 'version 2 height kept');
  assert(parseProject(serialize(old)).extras.barrierHeight === 0.55, 'halved once only');
  threw = false; try { parseProject(JSON.stringify({ format: 'ac-track-builder', version: 8 })); } catch (e) { threw = true; }
  assert(threw, 'a newer file was accepted');
  // a file from before areas, barriers and scenery existed opens with none, garages on and pit barriers like the track's
  assert(old.areas.length === 0 && old.barriers.length === 0 && old.items.length === 0 && old.pit.garages === true && old.pit.wall === 'auto'
    && old.pit.limitIn === null && old.pit.limitOut === null && old.extras.barrierType === 'armco' && old.extras.runoffOffTrack === true, 'defaults of the new fields');
  // what is placed by hand is saved, and anything unusable in a file is dropped or put right
  const full = sampleProject();
  full.areas.push({ kind: 'gravel', points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }] });
  full.barriers.push({ type: 'tyres', closed: true, smooth: false, points: [{ x: 0, z: 0 }, { x: 5, z: 0 }] });
  full.items.push(makeItem('grandstand', 4, 5, 725), { kind: 'tree', x: 1, z: 2, rot: 0, size: 999 });
  full.pit.limitIn = 30; full.pit.wall = 'concrete';
  const fq = parseProject(serialize(full));
  assert(fq.areas.length === 1 && fq.areas[0].kind === 'gravel' && fq.areas[0].points.length === 3, 'area lost');
  assert(fq.barriers.length === 1 && fq.barriers[0].type === 'tyres' && fq.barriers[0].closed === false && fq.barriers[0].smooth === false, 'a two-point barrier cannot be a closed loop');
  assert(fq.items.length === 2 && fq.items[0].rot === 5 && fq.items[0].size === ITEM_KINDS.grandstand.size && fq.items[1].size === ITEM_KINDS.tree.max, `items ${JSON.stringify(fq.items)}`);
  assert(fq.pit.limitIn === 30 && fq.pit.limitOut === null && fq.pit.wall === 'concrete', 'pit settings');
  const junk = normalize({ areas: [{ kind: 'lava', points: [{ x: 0, z: 0 }, { x: 1, z: 1 }] }, 7], barriers: [{ type: 'laser', points: [{ x: 0, z: 0 }] }], items: [{ kind: 'castle', x: 0, z: 0 }, { kind: 'tree', x: 'a', z: 0 }] });
  assert(junk.areas.length === 0 && junk.barriers.length === 0 && junk.items.length === 0, 'unusable objects kept');
  // resizing the layout takes them along
  scaleLayout(fq, 2, 0, 0);
  assert(fq.areas[0].points[1].x === 20 && fq.barriers[0].points[1].x === 10 && fq.items[0].x === 8 && fq.items[0].z === 10, 'scaleLayout leaves placed objects behind');
  assert(normalize({ track: { nodes: [{ x: 'a' }, { x: 1, z: 2, width: 999 }] } }).track.nodes[0].width === 60, 'clamping');
});

let fullScene = null, fullD = null, fullProject = null;
await test('scene: example circuit builds with sound meshes', () => {
  fullProject = sampleProject();
  fullD = deriveTrack(fullProject);
  assert(fullD.ok && fullD.closed && fullD.pit, 'example did not derive');
  assert(fullD.clockwise, 'example should be clockwise');
  fullScene = buildScene(fullProject, fullD);
  checkMeshes(fullScene);
  const names = fullScene.meshes.map(m => m.name);
  assert(new Set(names).size === names.length, 'duplicate mesh names');
  for (const want of [/^1ROAD_main/, /^1KERB_/, /^1PITLANE/, /^1ROAD_pit_in/, /^1ROAD_pit_out/, /^1GRASS_verge/, /^1GRASS_terrain/, /^1WALL_barrier/, /^1WALL_buildings/, /^1WALL_boundary/,
    /^armco/, /^groove$/, /^groove_marks/, /^tyre_marks/, /^edge_wear/, /^grass_tint/, /^lines_edge/, /^start_line/, /^grid_marks/, /^REF_car/]) {
    assert(names.some(n => want.test(n)), `no mesh matching ${want}`);
  }
  for (const m of fullScene.meshes) assert(MATERIALS[m.mat], `${m.name}: unknown material ${m.mat}`);
  // alpha-blended decals come after every solid mesh of the track, and only they use alpha materials
  const track = fullScene.meshes.filter(m => !m.ref), firstAlpha = track.findIndex(m => m.alpha);
  assert(firstAlpha > 0 && track.slice(firstAlpha).every(m => m.alpha && m.decal && !m.physical), 'alpha decals are not last');
  assert(track.every(m => !!(MATERIALS[m.mat].alpha || MATERIALS[m.mat].blend) === m.alpha), 'alpha flag and material disagree');
  near(fullScene.info.length, fullD.length, 1e-6, 'length');
  assert(fullScene.info.pitboxes === 12, `pitboxes ${fullScene.info.pitboxes}`);
  return `${fullScene.meshes.length} meshes, ${fullScene.info.tris} triangles, ${Math.round(fullD.length)} m; warnings: ${fullScene.warnings.length}`;
});

await test('scene: ground surfaces all face up', () => {
  const road = minFaceUp(fullScene, /^1ROAD/), other = minFaceUp(fullScene, /^1(KERB|PITLANE|GRASS)/), marks = minFaceUp(fullScene, /^(lines_|start_line|grid_marks)/);
  assert(road.tris > 1000 && road.min > 0.9, `road min up ${road.min}`);
  assert(other.min > 0.2, `kerb/pit/grass min up ${other.min}`);
  assert(marks.min > 0.9, `painted lines min up ${marks.min}`);
  const rubber = minFaceUp(fullScene, /^groove/), layers = minFaceUp(fullScene, /^(edge_wear|grass_tint)/);
  assert(rubber.tris > 500 && rubber.min > 0.9, `rubber min up ${rubber.min}`);
  assert(layers.tris > 500 && layers.min > 0.2, `grass layers min up ${layers.min}`);
  return `road ${road.min.toFixed(3)}, kerb/pit/grass ${other.min.toFixed(3)}`;
});

await test('racing line: stays on the road, cuts the corners, bends less than the centreline', () => {
  const D = fullD, P = D.path, line = racingLine(D);
  let used = 0, kLine = 0, kMid = 0, tight = 0;
  for (let i = 0; i < P.n; i++) {
    const lim = Math.max(0, D.half[i] - LINE_EDGE_CLEAR);
    assert(Math.abs(line.off[i]) <= lim + 1e-9, `line leaves the road at sample ${i}: ${line.off[i]} with limit ${lim}`);
    used = Math.max(used, Math.abs(line.off[i]) / (lim || 1));
    kLine = Math.max(kLine, line.k[i]); kMid = Math.max(kMid, Math.abs(P.k[i]));
    if (Math.abs(P.k[i]) > Math.abs(P.k[tight])) tight = i;
  }
  assert(used > 0.95, `the line only uses ${(used * 100).toFixed(0)}% of the room it has`);
  // positive curvature is a left turn, positive offset is left: at the tightest corner the line is on the inside
  assert(Math.sign(line.off[tight]) === Math.sign(P.k[tight]) && Math.abs(line.off[tight]) > 1, `not on the inside of the tightest corner: offset ${line.off[tight]}, curvature ${P.k[tight]}`);
  assert(kLine < kMid * 0.9, `line curvature ${kLine} is not below the centreline's ${kMid}`);
  for (let i = 0; i < P.n; i++) assert(Math.abs(line.off[(i + 1) % P.n] - line.off[i]) < 0.35, `line jumps sideways at sample ${i}`);
  const open = sampleProject(); open.track.closed = false;
  assert(racingLine(deriveTrack(open)) === null, 'open track should have no racing line');
  return `tightest radius ${(1 / kLine).toFixed(0)} m against ${(1 / kMid).toFixed(0)} m on the centreline`;
});

await test('rubber: a band on the racing line, dark where cars brake and faint on the straights', () => {
  const D = fullD, P = D.path, n = P.n, line = racingLine(D);
  const list = fullScene.meshes.filter(m => /^groove$/.test(m.name));
  assert(list.length === 1 && list[0].alpha && list[0].decal && !list[0].shadows && list[0].mat === 'groove', 'expected exactly one alpha decal mesh called groove');
  const m = list[0];
  let worstEdge = Infinity, worstLift = 0, vLo = Infinity, vHi = -Infinity;
  for (let v = 0; v < m.pos.length / 3; v++) {
    const pr = projectToPath(P, m.pos[v * 3], m.pos[v * 3 + 2]);
    worstEdge = Math.min(worstEdge, sampleAt(P, D.half, pr.s) - Math.abs(pr.d));
    const roadY = sampleAt(P, D.Y, pr.s) + pr.d * sampleAt(P, D.tanB, pr.s);
    worstLift = Math.max(worstLift, Math.abs(m.pos[v * 3 + 1] - roadY - 0.009));
    assert(m.uv[v * 2] >= GROOVE_BAND_U[0] - 1e-6 && m.uv[v * 2] <= GROOVE_BAND_U[1] + 1e-6, 'u leaves the band half of the texture');
    vLo = Math.min(vLo, m.uv[v * 2 + 1]); vHi = Math.max(vHi, m.uv[v * 2 + 1]);
  }
  assert(worstEdge > 0.3, `rubber comes within ${worstEdge.toFixed(2)} m of the road edge`);
  assert(worstLift < 0.004, `rubber is ${worstLift.toFixed(4)} m off its height above the road`);
  // v picks the amount of rubber out of the texture: it has to stay on the ramp and use most of it
  assert(vLo >= grooveV(0) - 1e-6 && vHi <= grooveV(1) + 1e-6, `v runs ${vLo}..${vHi}`);
  // ... of what the "Amount of rubber" setting allows: 60% as a project starts out
  const gain = fullProject.extras.grooveAmount / 100;
  assert(gain === 0.6 && normalize({}).extras.grooveAmount === 60 && normalize({ extras: { grooveAmount: 900 } }).extras.grooveAmount === 150 && normalize({ extras: { grooveAmount: 1 } }).extras.grooveAmount === 10, 'the amount setting and its limits');
  assert(vLo < grooveV(0.3 * gain) && vHi > grooveV(0.9 * gain) && vHi <= grooveV(gain) + 1e-6, `v only runs ${vLo.toFixed(3)}..${vHi.toFixed(3)}`);
  // turned up or down, every part of it (band, single marks and skids) gets that share of the rubber and no more
  const darkest = amount => {
    const p = sampleProject(); p.extras.grooveAmount = amount;
    const Dp = deriveTrack(p), s = buildScene(p, Dp, { maxTerrainVerts: 2000 }), top = {};
    for (const q of s.meshes) if (q.mat === 'groove') { let hi = -Infinity; for (let v = 1; v < q.uv.length; v += 2) hi = Math.max(hi, q.uv[v]); top[q.name.replace(/_\d+$/, '')] = Math.max(top[q.name.replace(/_\d+$/, '')] ?? -Infinity, hi); }
    return { top, verts: s.meshes.filter(q => q.mat === 'groove').reduce((t, q) => t + q.pos.length, 0) };
  };
  const faint = darkest(20), usual = darkest(60), full = darkest(100), most = darkest(150);
  for (const name of Object.keys(full.top)) {
    assert(faint.top[name] <= grooveV(0.2) + 1e-6 && usual.top[name] <= grooveV(0.6) + 1e-6 && most.top[name] <= grooveV(1) + 1e-6, `${name}: darker than its setting allows`);
    assert(faint.top[name] < usual.top[name] && usual.top[name] < full.top[name] && full.top[name] <= most.top[name], `${name}: ${faint.top[name]} / ${usual.top[name]} / ${full.top[name]} / ${most.top[name]}`);
  }
  assert(Object.keys(full.top).length >= 2 && full.top.groove > grooveV(0.9) && faint.verts === full.verts, `the setting changes how dark, not where: ${Object.keys(full.top)}, ${faint.verts} / ${full.verts}`);

  // the speed model: slowest in the tightest corner, braking before it, flat out down the long straight
  const sp = lineSpeeds(D, line), amt = rubberAmount(D, line);
  let slow = 0, fast = 0, hardest = 0;
  for (let i = 0; i < n; i++) {
    assert(sp.v[i] > 5 && sp.v[i] <= 80 && sp.across[i] <= 1.25 * 9.81 * 1.02, `speed model out of range at sample ${i}`);
    assert(amt[i] > 0.05 && amt[i] <= 1, `rubber amount ${amt[i]} at sample ${i}`);
    if (sp.v[i] < sp.v[slow]) slow = i;
    if (sp.v[i] > sp.v[fast]) fast = i;
    if (sp.along[i] < sp.along[hardest]) hardest = i;
  }
  assert(sp.along[hardest] < -7, `hardest braking is only ${sp.along[hardest].toFixed(1)} m/s2`);
  assert(sp.v[fast] > sp.v[slow] * 1.5, `top speed ${sp.v[fast].toFixed(0)} against ${sp.v[slow].toFixed(0)} m/s in the slowest corner`);
  // amounts by what the car is doing there
  const mean = pick => { let s = 0, c = 0; for (let i = 0; i < n; i++) if (pick(i)) { s += amt[i]; c++; } return c ? s / c : NaN; };
  const braking = mean(i => sp.along[i] < -6), corner = mean(i => sp.across[i] > 9 && sp.along[i] > -3);
  const straight = mean(i => sp.across[i] < 2 && sp.along[i] > -0.5 && sp.v[i] > 45);
  assert(braking > 0.8, `braking zones average ${braking.toFixed(2)}`);
  assert(straight < 0.3, `straights average ${straight.toFixed(2)}`);
  assert(corner > straight + 0.25 && corner < braking - 0.1, `corners average ${corner.toFixed(2)}, between ${straight.toFixed(2)} and ${braking.toFixed(2)}`);

  // and the texture really is lighter at the low end of the ramp than at the high end
  // (the band is the left half of the texture; the right half holds the single tyre marks)
  const tex = getTexture('groove'), half = tex.w / 2, rowAlpha = v => { const y = Math.floor(v * tex.h); let s = 0; for (let x = 0; x < half; x++) s += tex.data[(y * tex.w + x) * 4 + 3]; return s / half / 255; };
  const light = rowAlpha(grooveV(straight)), mid = rowAlpha(grooveV(corner)), heavy = rowAlpha(grooveV(braking));
  assert(light > 0.02 && light < 0.16 && mid > light * 2 && heavy > mid * 1.2 && heavy > 0.4, `mean opacity ${light.toFixed(2)} / ${mid.toFixed(2)} / ${heavy.toFixed(2)}`);
  near(rowAlpha(0.2), rowAlpha(0.8), 0.02, 'the ramp is mirrored about its middle');
  return `opacity ${light.toFixed(2)} on straights, ${mid.toFixed(2)} in corners, ${heavy.toFixed(2)} under braking; ${Math.round(sp.v[slow] * 3.6)} to ${Math.round(sp.v[fast] * 3.6)} km/h`;
});

await test('rubber: single tyre marks along the line, and skid marks that are always there', () => {
  const D = fullD, P = D.path;
  const marks = fullScene.meshes.filter(m => /^groove_marks/.test(m.name)), skids = fullScene.meshes.filter(m => /^tyre_marks/.test(m.name));
  assert(marks.length && marks.every(m => m.mat === 'groove' && m.alpha && m.decal && !m.physical), 'tyre marks fade in with the band: same material');
  assert(skids.length && skids.every(m => m.mat === 'skid' && m.alpha && m.decal && !m.physical), 'skid marks have a material of their own, which the game leaves alone');
  assert(MATERIALS.skid.tex === 'groove' && MATERIALS.skid.alpha, 'skid marks share the rubber texture');
  // every mark is mapped onto one of the single-mark strips in the right half of the texture, clear of its neighbours
  const cells = [];
  for (let k = 0; k < GROOVE_MARKS; k++) { const [a, b] = grooveMarkU(k); assert(a > 0.5 && b <= 1 && b - a > 0.05 && (!k || a > grooveMarkU(k - 1)[1] + 0.01), `mark ${k} spans ${a}..${b}`); cells.push([a, b]); }
  let worstEdge = Infinity, worstLift = 0, count = 0;
  for (const m of [...marks, ...skids]) {
    for (let v = 0; v < m.pos.length / 3; v++) {
      const u = m.uv[v * 2], w = m.uv[v * 2 + 1];
      assert(cells.some(c => u >= c[0] - 1e-6 && u <= c[1] + 1e-6), `${m.name}: u ${u} is not on a single mark`);
      assert(w >= grooveV(0) - 1e-6 && w <= grooveV(1) + 1e-6, `${m.name}: v ${w}`);
      if (v % 7) continue;
      const pr = projectToPath(P, m.pos[v * 3], m.pos[v * 3 + 2]);
      worstEdge = Math.min(worstEdge, sampleAt(P, D.half, pr.s) - Math.abs(pr.d));
      const roadY = sampleAt(P, D.Y, pr.s) + pr.d * sampleAt(P, D.tanB, pr.s);
      worstLift = Math.max(worstLift, Math.abs(m.pos[v * 3 + 1] - roadY - 0.0105)); count++;
    }
  }
  assert(worstEdge > 0.05, `a tyre mark comes within ${worstEdge.toFixed(2)} m of the road edge`);
  assert(worstLift < 0.006, `a tyre mark is ${worstLift.toFixed(4)} m off its height above the road`);
  // each mark in the texture is clear at both sides and at the "no rubber" end of the ramp
  const tex = getTexture('groove'), alpha = (u, v) => tex.data[(Math.floor(v * tex.h) * tex.w + Math.min(tex.w - 1, Math.floor(u * tex.w))) * 4 + 3];
  for (const [a, b] of cells) {
    assert(alpha(a - 0.008, grooveV(1)) === 0 && alpha(b + 0.008, grooveV(1)) === 0, 'no clear texels between two marks');
    let dark = 0; for (let u = a; u <= b; u += 1 / tex.w) dark = Math.max(dark, alpha(u, grooveV(1)));
    assert(dark > 100 && dark < 255 && alpha((a + b) / 2, grooveV(0)) < 8, `mark at u ${a.toFixed(3)}: ${dark} / ${alpha((a + b) / 2, grooveV(0))}`);
  }
  const tris = list => list.reduce((s, m) => s + m.idx.length / 3, 0);
  return `${tris(marks)} triangles of tyre marks, ${tris(skids)} of skid marks, ${count} points checked`;
});

await test('armco: rails face the track, posts behind, an unseen wall to hit', () => {
  assert(armcoRails(0.4) === 1 && armcoRails(0.55) === 1 && armcoRails(0.75) === 1 && armcoRails(0.8) === 2 && armcoRails(1.1) === 3 && armcoRails(1.5) === 4 && armcoRails(2) === 5, 'rail counts');
  // the top of the barrier is the height that was set; the beams hang from it
  near(armcoTop(0.55), 0.55, 1e-9, 'top'); near(armcoFoot(0.55), 0.24, 1e-9, 'foot of a single rail');
  near(armcoFoot(1.1), 0.11, 1e-9, 'foot of three rails'); near(armcoTop(0.3), 0.42, 1e-9, 'a beam cannot sit lower than its foot');
  assert(newProject().extras.barrierHeight === 0.55, 'default barrier height');
  // a straight 20 m run along +x whose track side is +z, at the default height: one beam
  const pts = []; for (let k = 0; k <= 10; k++) pts.push({ x: k * 2, z: 0, g: 5, fx: 0, fz: 1 });
  const low = new MeshBuilder(); armcoRun(low, pts, false, 0.55);
  const [lm] = low.build('t', 'armco');
  assert(lm.pos.length / 3 === 11 * 9 + 6 * 24, `vertex count ${lm.pos.length / 3} for one rail`);
  let lowTop = -Infinity, beamFoot = Infinity;
  for (let v = 0; v < lm.pos.length; v += 3) { lowTop = Math.max(lowTop, lm.pos[v + 1]); if (lm.pos[v + 2] > 0.031) beamFoot = Math.min(beamFoot, lm.pos[v + 1]); }
  near(lowTop, 5.55, 1e-3, 'top of the single rail'); assert(beamFoot > 5.24 && beamFoot < 5.3, `the beam starts ${(beamFoot - 5).toFixed(3)} m up`);
  // and three beams at twice that
  const mb = new MeshBuilder(); armcoRun(mb, pts, false, 1.1);
  const [m] = mb.build('t', 'armco');
  assert(m.pos.length / 3 === 11 * 3 * 9 + 6 * 24, `vertex count ${m.pos.length / 3}`);
  let zMax = -Infinity, zMin = Infinity, yMax = -Infinity;
  for (let v = 0; v < m.pos.length; v += 3) { zMax = Math.max(zMax, m.pos[v + 2]); zMin = Math.min(zMin, m.pos[v + 2]); yMax = Math.max(yMax, m.pos[v + 1]); }
  near(zMax, 0.102, 1e-3, 'crest of the beam'); near(zMin, -0.082, 1e-3, 'back of the posts'); near(yMax, 5 + 1.1, 1e-3, 'top of the rails');
  let front = 0;
  for (let t = 0; t < m.idx.length; t += 3) {
    const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3, p = m.pos;
    if (Math.min(p[a + 2], p[b + 2], p[c + 2]) < 0.031) continue;                 // only the corrugated front
    const n = cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]);
    assert(n[2] > 0, 'a front face of the beam looks away from the track'); front++;
  }
  assert(front > 100, 'no front faces found');
  // in the scene: steel is for looking at, the plain wall inside it is for hitting
  const steel = fullScene.meshes.filter(q => /^armco/.test(q.name)), hit = fullScene.meshes.filter(q => /^1WALL_(barrier|boundary)/.test(q.name));
  assert(steel.length && steel.every(q => !q.physical && !q.collision && q.shadows && q.mat === 'armco'), 'armco meshes');
  assert(hit.length && hit.every(q => q.physical && q.collision), 'collision walls');

  let worst = Infinity;
  for (const q of steel) for (let i = 0; i < q.pos.length; i += 3 * 7) {
    const pr = projectToPath(fullD.path, q.pos[i], q.pos[i + 2]);
    worst = Math.min(worst, Math.abs(pr.d) - sampleAt(fullD.path, fullD.half, pr.s));
  }
  assert(worst > 0.3, `armco comes within ${worst.toFixed(2)} m of the road`);
  assert(fullScene.info.rails === 1, `${fullScene.info.rails} rails at the default height`);
  // the wall cars hit stays 1.1 m tall behind a 0.55 m rail; concrete pit walls are 1 m (both start 0.6 m underground)
  const spans = (re, scene = fullScene) => {
    // every vertex of a wall sits in a column that runs from its foot to its top (a wall may be split over several meshes)
    const cols = new Map();
    for (const q of scene.meshes.filter(x => re.test(x.name))) {
      for (let v = 0; v < q.pos.length; v += 3) {
        const key = `${q.pos[v].toFixed(3)},${q.pos[v + 2].toFixed(3)}`, c = cols.get(key) || [Infinity, -Infinity];
        c[0] = Math.min(c[0], q.pos[v + 1]); c[1] = Math.max(c[1], q.pos[v + 1]); cols.set(key, c);
      }
    }
    let lo = Infinity, hi = -Infinity;
    for (const c of cols.values()) { lo = Math.min(lo, c[1] - c[0]); hi = Math.max(hi, c[1] - c[0]); }
    return [lo, hi];
  };
  const hitSpan = spans(/^1WALL_barrier/);
  near(hitSpan[0], 1.7, 1e-3, 'lowest collision wall'); near(hitSpan[1], 1.7, 1e-3, 'tallest collision wall');
  // by default the pit lane gets the same barriers as the track: no concrete anywhere
  assert(fullProject.pit.wall === 'auto' && !fullScene.meshes.some(q => /^1WALL_concrete/.test(q.name)), 'pit barriers should match the track by default');
  // asked for, concrete pit walls are real, visible walls 1 m tall
  const cp = sampleProject(); cp.pit.wall = 'concrete';
  const cs = buildScene(cp, deriveTrack(cp), { maxTerrainVerts: 2000 }), concrete = cs.meshes.filter(q => /^1WALL_concrete/.test(q.name));
  assert(concrete.length && concrete.every(q => q.physical && !q.collision && q.mat === 'wall'), 'the concrete pit wall is a real, visible wall');
  const pitSpan = spans(/^1WALL_concrete/, cs);
  near(pitSpan[0], 1.6, 1e-3, 'lowest pit wall'); near(pitSpan[1], 1.6, 1e-3, 'tallest pit wall');
  assert(cs.meshes.some(q => /^armco/.test(q.name)), 'the track keeps its armco');
  return `${steel.reduce((s, q) => s + q.idx.length / 3, 0)} triangles of steel, ${fullScene.info.rails} rail 0.55 m tall, 1.1 m wall to hit`;
});

await test('textures: sizes, alpha only where meant, dds keeps straight alpha', () => {
  for (const name of textureNames()) {
    const t = getTexture(name);
    assert(t.data.length === t.w * t.h * 4 && (t.w & (t.w - 1)) === 0 && (t.h & (t.h - 1)) === 0, `${name}: size ${t.w}x${t.h}`);
    let lo = 255, hi = 0;
    for (let i = 3; i < t.data.length; i += 4) { lo = Math.min(lo, t.data[i]); hi = Math.max(hi, t.data[i]); }
    const alpha = name === 'groove' || /^(wear|tint)(_|$)/.test(name), cut = ['fence', 'tree', 'treeAu', 'lattice'].includes(name);       // decals fade; cut-outs are there or not
    assert(alpha ? (lo === 0 && hi > 60 && hi < 255) : cut ? (lo === 0 && hi === 255) : lo === 255, `${name}: alpha range ${lo}..${hi}`);
    // every picture is some material's, or stands in for one on ground of another kind
    const skinned = Object.keys(GROUND_STYLES).some(g => Object.values(groundSkin(g)).includes(name));
    assert(Object.values(MATERIALS).some(m => m.tex === name) || skinned, `${name}: no material uses this texture`);
  }
  assert(MATERIALS.treeAu.cutout && MATERIALS.treeAu.tex === 'treeAu', 'the Australian trees are cut out too');
  for (const [key, m] of Object.entries(MATERIALS)) assert(!m.tex || textureNames().includes(m.tex), `material ${key} wants a texture that does not exist`);
  assert(MATERIALS.tree.cutout && MATERIALS.fence.blend && !MATERIALS.fence.alpha, 'trees are cut out, fences are seen through');
  const g = getTexture('groove'), d = readDds(ddsFromPixels(g));
  assert(d.w === 512 && d.h === 256 && d.mips === 10 && d.complete, `dds ${d.w}x${d.h}, ${d.mips} mips`);
  for (const [x, y] of [[64, 10], [128, 120], [3, 200], [200, 77], [400, 100], [500, 130]]) {
    const o = (y * g.w + x) * 4, px = d.pixel(x, y);
    for (let c = 0; c < 4; c++) assert(px[c] === g.data[o + c], `dds pixel ${x},${y} channel ${c}`);
  }
  return `${textureNames().length} textures`;
});

await test('scene: spawn and timing points follow the AC conventions', () => { checkDummies(fullScene, fullD); return `${fullScene.dummies.length} dummies`; });
await test('scene: road edges meet kerbs and verges exactly', () => checkEdgesMeet(fullScene));
await test('scene: barriers stay off the road', () => `closest ${checkWallsOffRoad(fullScene, fullD).toFixed(2)} m`);
await test('scene: terrain stays under the road', () => checkTerrainUnderRoad(fullScene, fullD));

await test('scene: pit lane joins the road and holds its boxes', () => {
  const pit = fullScene.meshes.filter(m => /^1PITLANE/.test(m.name));
  assert(pit.length, 'no pit mesh');
  const boxes = fullScene.dummies.filter(d => d.name.startsWith('AC_PIT_'));
  for (const b of boxes) {
    const pr = projectToPath(fullD.path, b.pos[0], b.pos[2]);
    const out = Math.abs(pr.d) - sampleAt(fullD.path, fullD.half, pr.s);
    assert(out > 2, `${b.name} is only ${out.toFixed(2)} m from the track edge`);
    assert(pr.d < 0, `${b.name} is on the wrong side`);        // example pit is on the right
  }
  return `${boxes.length} boxes`;
});

await test('scene: no grass on or just under the paving, also where the pit lane strays far from the track', () => {
  for (const re of [/^1ROAD/, /^1KERB/, /^1PITLANE/]) {
    const r = grassOnPaving(fullScene, re);
    assert(r.samples > 300 && r.hits === 0, `example, ${re}: ${r.hits} of ${r.samples} points have grass within 2 cm (${r.worst.toFixed(3)} m, ${r.at})`);
  }
  // a pit lane that swings 80 m into the infield: further from the track than the terrain used to look
  const far = sampleProject();
  far.pit.nodes.forEach((nd, k) => { if (k >= 2 && k < far.pit.nodes.length - 2) nd.z += 80; });
  far.terrain.hills = 6;
  const p = normalize(far), D = deriveTrack(p), s = buildScene(p, D);
  let away = 0;
  for (let i = 0; i < D.pit.n; i++) away = Math.max(away, D.pit.sep[i]);
  assert(away > 70, `the test pit lane only gets ${away.toFixed(0)} m from the track`);
  checkMeshes(s);
  for (const re of [/^1ROAD/, /^1KERB/, /^1PITLANE/]) {
    const r = grassOnPaving(s, re);
    assert(r.samples > 300 && r.hits === 0, `far pit lane, ${re}: ${r.hits} of ${r.samples} points have grass within 2 cm (${r.worst.toFixed(3)} m, ${r.at})`);
  }
  // and the ground beside it does not step: neighbouring terrain vertices stay within a sensible slope
  let steep = 0;
  for (const m of s.meshes) {
    if (!/^1GRASS_terrain/.test(m.name)) continue;
    for (let t = 0; t < m.idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = m.idx[t + e] * 3, b = m.idx[t + (e + 1) % 3] * 3;
      const run = Math.hypot(m.pos[a] - m.pos[b], m.pos[a + 2] - m.pos[b + 2]);
      steep = Math.max(steep, Math.abs(m.pos[a + 1] - m.pos[b + 1]) / run);
    }
  }
  assert(steep < 0.45, `terrain has a slope of ${steep.toFixed(2)} somewhere`);
  return `pit lane up to ${away.toFixed(0)} m from the track, steepest terrain ${steep.toFixed(2)}`;
});

await test('scene: variants build (left pit, anticlockwise, no terrain, no extras, open, empty)', () => {
  const variants = [];
  const a = sampleProject(); a.pit.side = 'left'; a.pit.enabled = false; variants.push(['no pit', a]);
  const b = sampleProject(); b.track.nodes.reverse(); b.pit.enabled = false; b.pit.nodes = []; variants.push(['anticlockwise', b]);
  const c = sampleProject(); c.terrain.enabled = false; variants.push(['no terrain', c]);
  const d = sampleProject(); d.extras = { ...d.extras, lines: false, kerbs: false, barriers: false }; variants.push(['no extras', d]);
  const e = sampleProject(); e.terrain.hills = 20; e.terrain.cell = 8; variants.push(['hills', e]);
  const f = sampleProject(); f.track.closed = false; variants.push(['open', f]);
  const g = sampleProject(); g.track.nodes.forEach(nd => { nd.kerb = 'both'; }); variants.push(['kerbs everywhere', g]);
  const h = sampleProject(); h.extras.groove = false; h.extras.barrierHeight = 0.4; variants.push(['no rubber, single rail', h]);
  const i = sampleProject(); i.track.nodes.forEach(nd => { nd.width = 4; }); i.extras.barrierHeight = 3; i.extras.barrierDist = 2; variants.push(['narrow road, tall close barrier', i]);
  for (const [name, p] of variants) {
    const q = normalize(p), D = deriveTrack(q), s = buildScene(q, D);
    try { checkMeshes(s); if (D.closed) { checkDummies(s, D); if (q.extras.barriers) checkWallsOffRoad(s, D); } }
    catch (err) { throw new Error(`${name}: ${err.message}`); }
    if (name === 'anticlockwise') assert(!D.clockwise, 'reversed track should be anticlockwise');
    if (name === 'no pit') assert(s.dummies.filter(x => x.name.startsWith('AC_PIT_')).length === q.start.slots, 'pit fallback missing');
    const rubber = s.meshes.filter(m => /^groove/.test(m.name));
    if (name === 'no rubber, single rail') assert(!rubber.length && s.info.rails === 1, 'rubber switched off / one rail');
    if (name === 'open') assert(!rubber.length, 'an open track has no racing line');
    if (name === 'no terrain') assert(!s.meshes.some(m => /^(grass_tint|edge_wear)/.test(m.name)), 'grass layers without grass');
    if (name === 'no extras') assert(!s.meshes.some(m => /^(armco|1WALL_(barrier|boundary|concrete))/.test(m.name)), 'barriers switched off');
    if (name === 'narrow road, tall close barrier') {
      assert(q.extras.barrierHeight === 2 && s.info.rails === 5, 'height capped at 2 m: five rails');
      for (const m of rubber) for (let v = 0; v < m.pos.length; v += 3) {
        const pr = projectToPath(D.path, m.pos[v], m.pos[v + 2]);
        assert(Math.abs(pr.d) < sampleAt(D.path, D.half, pr.s) - 0.05, 'rubber off a narrow road');
      }
    }
  }
  const empty = buildScene(newProject(), deriveTrack(newProject()));
  assert(empty.meshes.every(m => m.ref), 'empty project should only hold the car');
  const two = newProject(); two.track.nodes = [{ x: 0, z: 0 }, { x: 50, z: 10 }];
  const q2 = normalize(two); buildScene(q2, deriveTrack(q2));
  return `${variants.length} variants`;
});

// ---------------------------------------------------------------------------------------------- placed by hand

/** Plan area of the upward faces of the meshes whose name matches. */
function planArea(scene, re) {
  let area = 0;
  for (const m of scene.meshes) {
    if (!re.test(m.name)) continue;
    const p = m.pos;
    for (let t = 0; t < m.idx.length; t += 3) {
      const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3;
      area += Math.abs((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[c] - p[a]) * (p[b + 2] - p[a + 2])) / 2;
    }
  }
  return area;
}
const polyArea = pts => { let a = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; a += p.x * q.z - q.x * p.z; }); return Math.abs(a) / 2; };
/** Height of the highest triangle of the matching meshes over (x, z), or null. */
function heightOver(scene, re, x, z) {
  let best = null;
  for (const m of scene.meshes) {
    if (!re.test(m.name)) continue;
    const p = m.pos, ix = m.idx;
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
      const d = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
      if (Math.abs(d) < 1e-9) continue;
      const l0 = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / d, l1 = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / d, l2 = 1 - l0 - l1;
      if (l0 < -1e-7 || l1 < -1e-7 || l2 < -1e-7) continue;
      const y = l0 * p[a + 1] + l1 * p[b + 1] + l2 * p[c + 1];
      if (best == null || y > best) best = y;
    }
  }
  return best;
}
// a gravel trap outside the first corner that overlaps the edge of the track, and runoff well clear of it (an L shape)
const GRAVEL = [{ x: 215, z: -127 }, { x: 290, z: -128 }, { x: 345, z: -70 }, { x: 345, z: -20 }, { x: 304, z: -30 }, { x: 302, z: -75 }, { x: 270, z: -108 }, { x: 240, z: -116 }];
const RUNOFF = [{ x: -100, z: -180 }, { x: -20, z: -180 }, { x: -20, z: -160 }, { x: -60, z: -160 }, { x: -60, z: -150 }, { x: -100, z: -150 }];

await test('areas: outlines are cut into triangles, also round an inside corner', () => {
  for (const pts of [GRAVEL, RUNOFF, [...RUNOFF].reverse()]) {
    const tris = triangulate(pts);
    assert(tris.length === pts.length - 2, `${tris.length} triangles for ${pts.length} points`);
    let sum = 0;
    for (const [a, b, c] of tris) sum += Math.abs((pts[b].x - pts[a].x) * (pts[c].z - pts[a].z) - (pts[c].x - pts[a].x) * (pts[b].z - pts[a].z)) / 2;
    near(sum, polyArea(pts), 1e-6, 'triangles cover the outline exactly');
  }
  assert(pointInPoly(RUNOFF, -80, -170) && pointInPoly(RUNOFF, -80, -152) && !pointInPoly(RUNOFF, -40, -152) && !pointInPoly(RUNOFF, 0, -170), 'point in outline');
  const index = areaIndex([{ points: RUNOFF }]);
  assert(index(-80, -170) && !index(-40, -152) && areaIndex([]) === null, 'area index');
  near(index.depth(-80, -170), 10, 1e-9, 'depth inside the outline'); assert(index.depth(-40, -152) === 0, 'depth outside');
  return `${GRAVEL.length}-point and ${RUNOFF.length}-point outlines`;
});

let areaScene = null, areaD = null, areaProject = null;
await test('areas: gravel and runoff lie on the ground under their own surface names', () => {
  const p = areaProject = sampleProject();
  p.areas.push({ kind: 'gravel', points: GRAVEL }, { kind: 'tarmac', points: RUNOFF });
  const D = areaD = deriveTrack(p), s = areaScene = buildScene(p, D);
  checkMeshes(s);
  const gravel = s.meshes.filter(m => /^1SAND_gravel/.test(m.name)), runoff = s.meshes.filter(m => /^1RUNOFF_tarmac/.test(m.name));
  assert(gravel.length && gravel.every(m => m.physical && !m.alpha && !m.collision && m.mat === 'gravel'), 'gravel uses the game\'s own SAND surface');
  assert(runoff.length && runoff.every(m => m.physical && m.mat === 'runoff'), 'runoff has a surface of its own');
  assert(minFaceUp(s, /^1(SAND|RUNOFF)/).min > 0.5, 'painted ground faces up');
  // the runoff is clear of the track: it covers its outline exactly. The gravel loses only what lies under the road.
  near(planArea(s, /^1RUNOFF/), polyArea(RUNOFF), 0.01, 'runoff area');
  const ga = planArea(s, /^1SAND/);
  assert(ga < polyArea(GRAVEL) + 0.01 && ga > polyArea(GRAVEL) * 0.85, `gravel covers ${ga.toFixed(0)} of ${polyArea(GRAVEL).toFixed(0)} m2`);
  // nothing green pokes through: over every point of it, the paint is the highest ground there is (5 cm above the grass)
  let checked = 0, least = Infinity;
  for (const m of [...gravel, ...runoff]) for (let v = 0; v < m.pos.length / 3; v += 11) {
    const x = m.pos[v * 3], y = m.pos[v * 3 + 1], z = m.pos[v * 3 + 2];
    const pr = projectToPath(D.path, x, z);
    if (Math.abs(pr.d) < sampleAt(D.path, D.half, pr.s) + 1.5) continue;        // at the road the paint dips to meet the paving
    const grass = heightOver(s, /^1GRASS/, x, z);
    if (grass == null) continue;                                              // terrain wholly under paint is left out
    least = Math.min(least, y - grass); checked++;
  }
  assert(checked > 150 && least > 0.03, `paint is only ${least.toFixed(3)} m above the grass somewhere (${checked} points)`);
  // deep inside the paint there is no terrain at all, and the grass tint is kept off it
  assert(heightOver(s, /^1GRASS_terrain/, 320, -80) == null && heightOver(s, /^1SAND/, 320, -80) != null, 'terrain under the middle of the gravel should be left out');
  for (const m of s.meshes.filter(q => /^grass_tint/.test(q.name))) for (let v = 0; v < m.pos.length; v += 3) assert(!pointInPoly(GRAVEL, m.pos[v], m.pos[v + 2]) && !pointInPoly(RUNOFF, m.pos[v], m.pos[v + 2]), 'grass tint on painted ground');
  // the automatic barriers go round the outside of the gravel instead of through it
  let inside = 0, far = 0;
  for (const b of s.overlay.barriers) for (let k = 0; k < b.line.length; k += 2) {
    if (pointInPoly(GRAVEL, b.line[k], b.line[k + 1])) inside++;
    const pr = projectToPath(D.path, b.line[k], b.line[k + 1]);
    far = Math.max(far, Math.abs(pr.d) - sampleAt(D.path, D.half, pr.s));
  }
  assert(inside === 0, `${inside} barrier points stand in the gravel`);
  assert(far > p.extras.barrierDist + 15, `the barrier is never further than ${far.toFixed(1)} m from the track`);
  checkWallsOffRoad(s, D);
  // counted as part of the track when asked
  const q = sampleProject(); q.areas.push({ kind: 'tarmac', points: RUNOFF }); q.extras.runoffOffTrack = false;
  const s2 = buildScene(q, deriveTrack(q), { maxTerrainVerts: 2000 });
  assert(s2.meshes.some(m => /^1ROAD_runoff/.test(m.name)) && !s2.meshes.some(m => /^1RUNOFF/.test(m.name)), 'runoff as part of the track');
  // and without any terrain the paint is still there
  const r = sampleProject(); r.areas.push({ kind: 'gravel', points: GRAVEL }); r.terrain.enabled = false;
  const s3 = buildScene(r, deriveTrack(r)); checkMeshes(s3);
  assert(planArea(s3, /^1SAND/) > polyArea(GRAVEL) * 0.85, 'gravel without terrain');
  return `${ga.toFixed(0)} m2 of gravel, ${planArea(s, /^1RUNOFF/).toFixed(0)} m2 of runoff, at least ${least.toFixed(3)} m above the grass, barrier up to ${far.toFixed(0)} m out`;
});

await test('barriers: five kinds, drawn by hand or round the track', () => {
  // the line a hand-drawn barrier follows goes through its points
  const pts = [{ x: 0, z: 0 }, { x: 30, z: 10 }, { x: 60, z: 0 }, { x: 60, z: 40 }];
  for (const smooth of [true, false]) for (const closed of [false, true]) {
    const line = barrierLine({ points: pts, smooth, closed }, 1);
    for (const q of pts) assert(line.some(l => Math.hypot(l.x - q.x, l.z - q.z) < 0.55), `${smooth ? 'smooth' : 'straight'} ${closed ? 'loop' : 'line'} misses a point`);
    for (let k = 1; k < line.length; k++) assert(Math.hypot(line[k].x - line[k - 1].x, line[k].z - line[k - 1].z) < 1.6, 'gap in the line');
  }
  assert(barrierLine({ points: [pts[0]], smooth: true }).length === 0, 'one point is no barrier');
  // thinning a line keeps it within the tolerance and keeps both ends
  const wavy = []; for (let k = 0; k <= 200; k++) wavy.push({ x: k, z: 12 * Math.sin(k / 30) });
  const few = simplifyLine(wavy, 0.35);
  assert(few.length < 40 && few[0] === wavy[0] && few[few.length - 1] === wavy[200], `${few.length} points kept`);
  for (const q of wavy) { let d = Infinity; for (let k = 0; k + 1 < few.length; k++) { const a = few[k], b = few[k + 1], f = Math.max(0, Math.min(1, (q.x - a.x) / (b.x - a.x))); d = Math.min(d, Math.hypot(q.x - a.x - (b.x - a.x) * f, q.z - a.z - (b.z - a.z) * f)); } assert(d < 0.36, `thinned line strays ${d.toFixed(2)} m`); }

  // one hand-drawn barrier of each kind, outside the top straight (track side is +z)
  const p = sampleProject(), kinds = Object.keys(BARRIER_TYPES);
  assert(kinds.join() === 'armco,concrete,fence,tyres,hay', kinds.join());
  kinds.forEach((type, k) => p.barriers.push({ type, closed: false, smooth: k % 2 === 0, points: [{ x: -150 + k * 60, z: -160 }, { x: -125 + k * 60, z: -163 }, { x: -100 + k * 60, z: -160 }] }));
  p.extras.barriers = false;
  const D = deriveTrack(p), s = buildScene(p, D);
  checkMeshes(s);
  const get = re => s.meshes.filter(m => re.test(m.name));
  assert(s.overlay.barriers.length === 0, 'automatic barriers are off');
  assert(get(/^armco/).length && get(/^armco/).every(m => m.mat === 'armco' && !m.physical), 'armco');
  assert(get(/^1WALL_concrete/).length && get(/^1WALL_concrete/).every(m => m.physical && !m.collision && m.mat === 'wall'), 'concrete');
  assert(get(/^tyre_wall/).length && get(/^tyre_wall/).every(m => m.mat === 'tyres' && !m.physical && m.shadows), 'tyre wall');
  assert(get(/^hay_bales/).length && get(/^hay_bales/).every(m => m.mat === 'hay' && !m.physical), 'hay bales');
  const fence = get(/^catch_fence/);
  assert(fence.length && fence.every(m => m.mat === 'fence' && m.alpha && !m.physical && !m.decal), 'catch fence');
  const track = s.meshes.filter(m => !m.ref);
  assert(track.indexOf(fence[0]) > track.findIndex(m => m.alpha) && track.slice(track.indexOf(fence[0])).every(m => m.alpha), 'the fence comes after everything solid and after the decals');
  assert(get(/^1WALL_barrier/).length && get(/^1WALL_barrier/).every(m => m.physical && m.collision), 'what cars hit');
  assert(get(/^1WALL_boundary/).length, 'hand-drawn barriers keep the wall round the edge of the world');
  // each stands on the ground and is as tall as it should be
  const extent = (re, x0, x1) => { let lo = Infinity, hi = -Infinity, zLo = Infinity, zHi = -Infinity; for (const m of get(re)) for (let v = 0; v < m.pos.length; v += 3) if (m.pos[v] > x0 && m.pos[v] < x1) { lo = Math.min(lo, m.pos[v + 1]); hi = Math.max(hi, m.pos[v + 1]); zLo = Math.min(zLo, m.pos[v + 2]); zHi = Math.max(zHi, m.pos[v + 2]); } return { lo, hi, zLo, zHi }; };
  const groundAt = x => heightOver(s, /^1GRASS/, x, -163);
  const tall = { concrete: [/^1WALL_concrete/, BARRIER_HEIGHT.concrete], fence: [/^catch_fence/, BARRIER_HEIGHT.fence], tyres: [/^tyre_wall/, BARRIER_HEIGHT.tyres], hay: [/^hay_bales/, BARRIER_HEIGHT.hay], armco: [/^armco/, p.extras.barrierHeight] };
  kinds.forEach((type, k) => {
    const x = -125 + k * 60, e = extent(tall[type][0], x - 6, x + 6), g = groundAt(x);
    near(e.hi - g, tall[type][1], 0.12, `top of the ${type} above the ground`);
    assert(e.zLo > -165.5 && e.zHi < -158.5, `${type} strays from its line: z ${e.zLo.toFixed(2)}..${e.zHi.toFixed(2)}`);
    // (a fence stands on a concrete wall, with an unseen one behind the mesh above it)
    const hit = extent(type === 'concrete' ? /^1WALL_concrete/ : type === 'fence' ? /^1WALL_(concrete|barrier)/ : /^1WALL_barrier/, x - 6, x + 6);
    assert(hit.hi - g >= 0.95 && hit.lo < g - 0.3, `${type}: the wall to hit runs from ${(hit.lo - g).toFixed(2)} to ${(hit.hi - g).toFixed(2)} m`);
  });
  // the fence leans towards the track (+z), and both sides of its mesh are drawn
  let top = null; for (const m of fence) for (let v = 0; v < m.pos.length; v += 3) if (!top || m.pos[v + 1] > top[1]) top = [m.pos[v], m.pos[v + 1], m.pos[v + 2]];
  const b2 = p.barriers[2].points; assert(top[2] > Math.max(b2[0].z, b2[1].z) - 0.2, `fence top at z ${top[2].toFixed(2)} does not lean towards the track`);
  let toTrack = 0, away = 0;
  for (const m of fence) for (let t = 0; t < m.idx.length; t += 3) {
    const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3, q = m.pos;
    const n = cross([q[b] - q[a], q[b + 1] - q[a + 1], q[b + 2] - q[a + 2]], [q[c] - q[a], q[c + 1] - q[a + 1], q[c + 2] - q[a + 2]]);
    if (n[2] > 0) toTrack++; else away++;
  }
  assert(toTrack === away && toTrack > 20, `fence faces: ${toTrack} towards the track, ${away} away`);

  // round the track: whatever kind is chosen, and the pit lane follows unless told otherwise
  const t = sampleProject(); t.extras.barrierType = 'tyres';
  const st = buildScene(t, deriveTrack(t), { maxTerrainVerts: 2000 });
  assert(!st.meshes.some(m => /^(armco|1WALL_concrete)/.test(m.name)) && st.meshes.some(m => /^tyre_wall/.test(m.name)) && st.info.rails === 0, 'tyre walls round the track');
  assert(st.overlay.barriers.length > 2 && st.overlay.barriers.every(b => b.type === 'tyres'), 'pit barriers match the track by default');
  checkMeshes(st); checkWallsOffRoad(st, deriveTrack(t));
  const u = sampleProject(); u.pit.wall = 'fence';
  const su = buildScene(u, deriveTrack(u), { maxTerrainVerts: 2000 }), types = new Set(su.overlay.barriers.map(b => b.type));
  assert(types.has('armco') && types.has('fence') && su.meshes.some(m => /^catch_fence/.test(m.name)), `pit barriers of another kind: ${[...types]}`);
  return `${kinds.length} kinds; ${few.length} of 201 points kept when thinning`;
});

await test('scenery: one of everything stands on the ground where it was put', () => {
  const p = sampleProject(), spots = { tree: [100, 20], grandstand: [0, -175], garage: [-150, 100], marshal: [250, -160], tyres: [120, 60], hay: [130, 75], building: [0, 0], gantry: [60, -40], crane: [-60, 40] };
  for (const [kind, [x, z]] of Object.entries(spots)) p.items.push(makeItem(kind, x, z, 37));
  assert(Object.keys(spots).join() === Object.keys(ITEM_KINDS).join(), 'a kind of scenery is not covered here');
  const D = deriveTrack(p), bare = buildScene(sampleProject(), deriveTrack(sampleProject())), s = buildScene(p, D);
  checkMeshes(s);
  const fresh = s.meshes.filter(m => !bare.meshes.some(b => b.name === m.name) || /^(1WALL_(buildings|inside)|roofs|1WALL_scenery)/.test(m.name));
  for (const want of [/^trees/, /^seating/, /^1WALL_buildings/, /^1WALL_inside/, /^roofs/, /^paintwork/, /^tyre_stacks/, /^hay_stacks/, /^1WALL_scenery_hit/, /^1ROAD_floor/, /^1WALL_office/, /^sign_boards/, /^crane_steel/]) assert(s.meshes.some(m => want.test(m.name)), `no mesh matching ${want}`);
  // trees: cut out of their texture, seen from both sides, with something to hit in the middle; lit like a
  // round crown, each edge of a picture as if it faced outwards and up
  const trees = s.meshes.filter(m => /^trees/.test(m.name));
  assert(trees.every(m => m.mat === 'tree' && !m.alpha && !m.physical && m.shadows), 'tree meshes');
  for (const m of trees) for (let v = 0; v < m.nrm.length; v += 3) {
    near(m.nrm[v + 1], 0.8, 1e-5, 'tree normal, upward part'); near(Math.hypot(m.nrm[v], m.nrm[v + 2]), 0.6, 1e-5, 'tree normal, outward part');
    const q = v / 3, dx = m.pos[q * 3] - spots.tree[0], dz = m.pos[q * 3 + 2] - spots.tree[1];
    assert(dx * m.nrm[v] + dz * m.nrm[v + 2] > 0, 'a tree normal points in towards the trunk');
  }
  assert(trees[0].idx.length === 3 * 4 * 3 && trees[0].pos.length / 3 === 12, 'a tree by the track is three crossed planes, each drawn from both sides');
  // every new vertex lies within reach of the item it belongs to, and nothing floats or is buried
  const reach = kind => { const f = itemFootprint({ kind, size: ITEM_KINDS[kind].size }); return Math.hypot(f.w, f.d) / 2 + 3.5; };
  const owner = { trees: 'tree', seating: 'grandstand', paintwork: 'marshal', tyre_stacks: 'tyres', hay_stacks: 'hay', '1ROAD_floor': 'garage' };
  for (const [name, kind] of Object.entries(owner)) {
    const [x, z] = spots[kind], ground = heightOver(s, /^1GRASS/, x, z);
    let lo = Infinity, hi = -Infinity;
    for (const m of s.meshes.filter(q => q.name.replace(/_\d+$/, '') === name)) for (let v = 0; v < m.pos.length; v += 3) {
      assert(Math.hypot(m.pos[v] - x, m.pos[v + 2] - z) < reach(kind), `${name}: a vertex is ${Math.hypot(m.pos[v] - x, m.pos[v + 2] - z).toFixed(1)} m from its ${kind}`);
      lo = Math.min(lo, m.pos[v + 1]); hi = Math.max(hi, m.pos[v + 1]);
    }
    assert(lo < ground + 1.6 && lo > ground - 1.5 && hi > ground + 0.3 - (kind === 'garage' ? 0.5 : 0), `${kind}: from ${(lo - ground).toFixed(2)} to ${(hi - ground).toFixed(2)} m above the ground`);
  }
  // the tree is about as tall as asked, tyres are four high, a bale is 0.45 m
  const span = name => { let lo = Infinity, hi = -Infinity; for (const m of s.meshes.filter(q => q.name === name)) for (let v = 1; v < m.pos.length; v += 3) { lo = Math.min(lo, m.pos[v]); hi = Math.max(hi, m.pos[v]); } return hi - lo; };
  assert(span('trees') > ITEM_KINDS.tree.size * 0.84 && span('trees') < ITEM_KINDS.tree.size * 1.16, `tree ${span('trees').toFixed(1)} m tall`);
  near(span('tyre_stacks'), BARRIER_HEIGHT.tyres + 0.06, 0.25, 'height of a tyre stack'); near(span('hay_stacks'), BARRIER_HEIGHT.hay + 0.06, 0.2, 'height of a bale');
  // buildings and what stands in for the rest can be hit; none of it is on the road
  assert(s.meshes.filter(m => /^1WALL_scenery_hit/.test(m.name)).every(m => m.physical && m.collision), 'unseen boxes to hit');
  assert(s.meshes.filter(m => /^1WALL_(buildings|scenery$|inside)/.test(m.name)).every(m => m.physical && !m.collision), 'walls are their own collision');
  // turned to face the way it was told: the grandstand's seats look along its facing
  const r = 37 * Math.PI / 180, seats = s.meshes.filter(m => /^seating/.test(m.name));
  let facing = 0, total = 0;
  for (const m of seats) for (let t = 0; t < m.idx.length; t += 3) {
    const a = m.idx[t] * 3, b = m.idx[t + 1] * 3, c = m.idx[t + 2] * 3, q = m.pos;
    const n = cross([q[b] - q[a], q[b + 1] - q[a + 1], q[b + 2] - q[a + 2]], [q[c] - q[a], q[c + 1] - q[a + 1], q[c + 2] - q[a + 2]]);
    const l = Math.hypot(n[0], n[1], n[2]); if (l < 1e-9 || Math.abs(n[1] / l) > 0.5) continue;      // risers only
    total++; if ((n[0] * Math.cos(r) + n[2] * Math.sin(r)) / l > 0.99) facing++;
  }
  assert(total >= 16 && facing === total, `${facing} of ${total} rows of seats face the front`);
  // many trees stay within the limits of a mesh
  const forest = sampleProject(); for (let k = 0; k < 6000; k++) forest.items.push(makeItem('tree', -400 + (k % 100) * 8, 250 + Math.floor(k / 100) * 8, 0));
  const sf = buildScene(forest, deriveTrack(forest), { maxTerrainVerts: 2000 }); checkMeshes(sf);
  assert(sf.meshes.filter(m => /^trees/.test(m.name)).reduce((n, m) => n + m.idx.length / 3, 0) === 6000 * 12, 'six thousand trees');
  return `${fresh.length} meshes of scenery; 6000 trees in ${sf.meshes.filter(m => /^trees/.test(m.name)).length} meshes`;
});

await test('pit lane: garages behind the boxes, and the speed limit starts and ends where it is told', () => {
  const D = fullD, pit = D.pit, L = pit.path.length, s = fullScene;
  // one bay per box, on a strip of floor of its own beyond the boxes
  assert(pit.garage && pit.garage.bays === pit.boxes.length && pit.boxes.length === 12, `${pit.garage && pit.garage.bays} bays for ${pit.boxes.length} boxes`);
  const row = Math.round((pit.garage.s0 + pit.garage.s1) / 2 / pit.path.ds);
  near(pit.floor[row], GARAGE.setback + GARAGE.depth + GARAGE.back, 1e-9, 'floor behind the boxes'); assert(pit.floor[0] === 0 && pit.floor[pit.n - 1] === 0, 'no floor at the ends of the lane');
  const walls = s.meshes.filter(m => /^1WALL_buildings/.test(m.name));
  let lo = Infinity, hi = -Infinity, worst = Infinity;
  for (const m of walls) for (let v = 0; v < m.pos.length; v += 3) {
    lo = Math.min(lo, m.pos[v + 1]); hi = Math.max(hi, m.pos[v + 1]);
    const pr = projectToPath(D.path, m.pos[v], m.pos[v + 2]);
    worst = Math.min(worst, Math.abs(pr.d) - sampleAt(D.path, D.half, pr.s));
    const pp = projectToPath(pit.path, m.pos[v], m.pos[v + 2]);
    assert(Math.abs(pp.d) > pit.width / 2 + 3.9, `a garage wall stands ${Math.abs(pp.d).toFixed(2)} m from the middle of the pit lane: in the boxes`);
  }
  assert(worst > 3, `the garages come within ${worst.toFixed(1)} m of the track`);
  assert(hi - lo > GARAGE.height && hi - lo < GARAGE.height + 3, `garages ${(hi - lo).toFixed(1)} m from foot to roof`);
  assert(s.overlay.garage && s.overlay.garage.length === (pit.garage.bays + 1) * 4, 'outline for the editor');
  // the building stands on paving: there is pit surface under the middle of every bay, and no grass above it
  for (let j = 0; j < pit.garage.bays; j++) {
    const sj = pit.garage.s0 + (pit.garage.s1 - pit.garage.s0) * (j + 0.5) / pit.garage.bays, i = Math.round(sj / pit.path.ds);
    const off = pit.sign * (pit.width / 2 + pit.apron[i] + GARAGE.setback + GARAGE.depth / 2);
    const x = pit.path.x[i] + pit.path.nx[i] * off, z = pit.path.z[i] + pit.path.nz[i] * off;
    const floor = heightOver(s, /^1PITLANE/, x, z), grass = heightOver(s, /^1GRASS/, x, z);
    assert(floor != null && (grass == null || grass < floor - 0.02), `bay ${j}: floor ${floor}, grass ${grass}`);
  }
  // the speed limit: automatic lines sit where the lane is clear of the track, outside the boxes
  const first = pit.boxes[0].s, last = pit.boxes[pit.boxes.length - 1].s;
  assert(pit.limitIn > 10 && pit.limitIn < first - 2 && pit.limitOut > last + 2 && pit.limitOut < L - 10, `automatic limit lines at ${pit.limitIn.toFixed(0)} and ${pit.limitOut.toFixed(0)} of ${L.toFixed(0)} m`);
  // the surface is ordinary road before the first line and after the second, pit lane between
  const along = re => { let a = Infinity, b = -Infinity; for (const m of s.meshes.filter(q => re.test(q.name))) for (let v = 0; v < m.pos.length; v += 3 * 5) { const pr = projectToPath(pit.path, m.pos[v], m.pos[v + 2]); a = Math.min(a, pr.s); b = Math.max(b, pr.s); } return [a, b]; };
  const zin = along(/^1ROAD_pit_in/), zone = along(/^1PITLANE/), zout = along(/^1ROAD_pit_out/);
  assert(zin[0] < 2 && Math.abs(zin[1] - pit.limitIn) < 2.5 && Math.abs(zone[0] - pit.limitIn) < 2.5 && Math.abs(zone[1] - pit.limitOut) < 2.5 && Math.abs(zout[0] - pit.limitOut) < 2.5 && zout[1] > L - 2,
    `surfaces run ${zin.map(v => v.toFixed(0))} / ${zone.map(v => v.toFixed(0))} / ${zout.map(v => v.toFixed(0))}`);
  assert(s.dummies.filter(d => /^AC_PIT_/.test(d.name)).every(d => { const pr = projectToPath(pit.path, d.pos[0], d.pos[2]); return pr.s > pit.limitIn && pr.s < pit.limitOut; }), 'a pit box lies outside the speed limit');
  // set by hand: taken as given, in metres from the start and before the end
  const p = sampleProject(); p.pit.limitIn = 60; p.pit.limitOut = 45;
  const Dq = deriveTrack(p);
  near(Dq.pit.limitIn, 60, 1e-9, 'limit start as set'); near(Dq.pit.limitOut, Dq.pit.path.length - 45, 1e-9, 'limit end as set');
  // but never so that a box is left outside it
  p.pit.limitIn = 4000; p.pit.limitOut = 4000;
  const Dr = deriveTrack(p);
  assert(Dr.pit.limitIn < Dr.pit.boxes[0].s && Dr.pit.limitOut > Dr.pit.boxes[11].s, `limits ${Dr.pit.limitIn.toFixed(0)}..${Dr.pit.limitOut.toFixed(0)} leave boxes out`);
  checkMeshes(buildScene(p, Dr, { maxTerrainVerts: 2000 }));
  // garages switched off: no building, no extra floor
  const n = sampleProject(); n.pit.garages = false;
  const Dn = deriveTrack(n), sn = buildScene(n, Dn, { maxTerrainVerts: 2000 });
  assert(!Dn.pit.garage && Dn.pit.floor.every(v => v === 0) && !sn.meshes.some(m => /^1WALL_buildings/.test(m.name)) && sn.overlay.garage == null, 'garages switched off');
  assert(sn.dummies.filter(d => /^AC_PIT_/.test(d.name)).length === 12, 'boxes without garages');
  return `${pit.garage.bays} bays; limit from ${pit.limitIn.toFixed(0)} m to ${pit.limitOut.toFixed(0)} m of ${L.toFixed(0)} m`;
});

await test('kn5 and glb: see-through fences and cut-out trees are set up as the game expects', async () => {
  const p = sampleProject();
  p.barriers.push({ type: 'fence', closed: false, smooth: false, points: [{ x: -150, z: -160 }, { x: -100, z: -160 }] });
  p.items.push(makeItem('tree', 100, 20, 0));
  p.areas.push({ kind: 'gravel', points: GRAVEL }, { kind: 'tarmac', points: RUNOFF });
  const D = deriveTrack(p), s = buildScene(p, D, { maxTerrainVerts: 2000 });
  const k = readKn5(sceneToKn5(s, 'x'));
  assert(k.bytesLeft === 0, 'kn5 does not parse back');
  const mat = name => k.materials.find(m => m.name === name);
  const fence = mat('tb_fence'), tree = mat('tb_tree');
  // as Kunos' Magione sets up its catch fences and tree lines
  assert(fence && fence.shader === 'ksPerPixel' && fence.blend === 1 && fence.alphaTested === 0 && fence.depth === 0 && !('alpha' in fence.props), `fence material ${JSON.stringify(fence)}`);
  assert(tree && tree.shader === 'ksPerPixelAT' && tree.blend === 0 && tree.alphaTested === 1 && tree.depth === 0 && Math.abs(tree.props.ksAlphaRef - 0.5) < 1e-6, `tree material ${JSON.stringify(tree)}`);
  for (const m of k.meshes) {
    const name = k.materials[m.material].name;
    assert(m.transparent === (name === 'tb_fence' ? 1 : 0), `${m.name}: transparent ${m.transparent}`);
  }
  assert(k.meshes.some(m => /^catch_fence/.test(m.name)) && k.meshes.some(m => /^trees/.test(m.name)) && k.meshes.some(m => /^1SAND_gravel/.test(m.name)) && k.meshes.some(m => /^1RUNOFF_tarmac/.test(m.name)), 'meshes in the model');
  const names = k.meshes.map(m => m.name), firstBlend = k.meshes.findIndex(m => k.materials[m.material].blend);
  assert(names.indexOf('catch_fence') > firstBlend && k.meshes.slice(firstBlend).every(m => k.materials[m.material].blend), 'blended meshes last');
  const files = Object.fromEntries((await buildAcFiles(p, D, s)).files.map(f => [f.path, f.data]));
  assert(files['extension/ext_config.ini'].includes('OCCLUDING_MATERIALS = tb_asphalt, tb_pit, tb_kerb, tb_runoff, tb_gravel'), '3D grass is kept off the runoff and the gravel');
  const j = readGlb(await sceneToGlb(p, s)).json, modes = Object.fromEntries(j.materials.map(m => [m.name, m.alphaMode]));
  assert(modes.tb_fence === 'BLEND' && modes.tb_tree === 'MASK' && modes.tb_gravel === undefined, `glb alpha modes ${JSON.stringify(modes)}`);
  return `${k.materials.length} materials`;
});

await test('kn5: written file parses back exactly', () => {
  const bytes = sceneToKn5(fullScene, 'example_circuit');
  const k = readKn5(bytes);
  assert(k.bytesLeft === 0, `${k.bytesLeft} bytes left over`);
  assert(k.version === 5 && k.root === 'example_circuit', 'header');
  const src = kn5Meshes(fullScene);
  assert(src.length === fullScene.meshes.filter(m => !m.ref).length, 'kn5 mesh list');
  assert(k.meshes.length === src.length, `mesh count ${k.meshes.length} vs ${src.length}`);
  assert(k.dummies.length === fullScene.dummies.length, 'dummy count');
  assert(!k.meshes.some(m => m.name.startsWith('REF_')), 'reference car leaked into the kn5');
  assert(k.textures.length >= 10 && k.textures.every(t => t.head === 'DDS ' && t.name.endsWith('.dds')), 'textures');
  let blended = 0;
  k.materials.forEach((m, i) => {
    assert(m.textures.txDiffuse && k.textures.some(t => t.name === m.textures.txDiffuse), `material ${m.name}: texture`);
    if (m.blend) {
      // the same setup Kunos' tracks use for their grooves
      assert(m.shader === 'ksPerPixelAlpha' && m.blend === 1 && m.depth === 1 && m.alphaTested === 0 && m.props.alpha === 1, `alpha material ${m.name}`);
      assert(k.materials.slice(i).every(q => q.blend === 1), 'alpha materials should come last');
      blended++;
    } else assert(m.shader === 'ksPerPixel' && m.depth === 0 && m.alphaTested === 0 && !('alpha' in m.props), `material ${m.name}`);
  });
  assert(blended === 4, `${blended} alpha materials`);       // grass tint, worn verge, rubber, skid marks
  const firstBlend = k.meshes.findIndex(m => k.materials[m.material].blend);
  assert(firstBlend > 0 && k.meshes.slice(firstBlend).every(m => k.materials[m.material].blend && m.shadows === 0), 'alpha decals should be the last nodes');
  assert(k.meshes.filter(m => m.renderable === 0).length === src.filter(m => m.collision).length && src.some(m => m.collision), 'collision-only meshes');
  k.meshes.forEach((m, i) => {
    const s = src[i];
    assert(m.name === s.name && m.vertexCount === s.pos.length / 3 && m.idx.length === s.idx.length, `mesh ${s.name}`);
    assert(m.material >= 0 && m.material < k.materials.length && m.children === 0 && m.renderable === (s.collision ? 0 : 1) && m.visible === 1 && m.transparent === 0, `mesh fields ${s.name}`);
    assert(!s.collision || /^1WALL/.test(m.name), `${s.name}: only walls are collision-only`);
    for (const v of [0, m.vertexCount - 1]) {
      for (let c = 0; c < 3; c++) { near(m.verts[v * 11 + c], s.pos[v * 3 + c], 1e-4, 'pos'); near(m.verts[v * 11 + 3 + c], s.nrm[v * 3 + c], 1e-5, 'normal'); }
      near(m.verts[v * 11 + 6], s.uv[v * 2], 1e-3, 'u'); near(m.verts[v * 11 + 7], s.uv[v * 2 + 1], 1e-3, 'v');
      near(Math.hypot(m.verts[v * 11 + 8], m.verts[v * 11 + 9], m.verts[v * 11 + 10]), 1, 1e-4, 'tangent length');
    }
    for (let t = 0; t < Math.min(m.idx.length, 300); t++) assert(m.idx[t] === s.idx[t], 'indices');
  });
  const d0 = k.dummies.find(d => d.name === 'AC_START_0'), sd = fullScene.dummies.find(d => d.name === 'AC_START_0');
  // rows: left, up, forward, position
  for (let c = 0; c < 3; c++) { near(d0.matrix[c], sd.left[c], 1e-6, 'row0'); near(d0.matrix[8 + c], sd.fwd[c], 1e-6, 'row2'); near(d0.matrix[12 + c], sd.pos[c], 1e-3, 'row3'); }
  assert(d0.matrix[5] === 1 && d0.matrix[15] === 1, 'up row / w');
  const physical = k.meshes.filter(m => /^1(ROAD|KERB|PITLANE|GRASS|WALL)/.test(m.name)).length;
  assert(physical === src.filter(m => m.physical).length, 'physical naming');
  assert(src.filter(m => !m.physical).every(m => !/^\d/.test(m.name)), 'visual-only mesh with a physical name');
  return `${(bytes.length / 1048576).toFixed(1)} MB, ${k.meshes.length} meshes, ${k.textures.length} textures`;
});

await test('kn5: writer rejects oversized meshes', () => {
  let threw = false;
  try { writeKn5({ root: 'r', textures: [], materials: [], dummies: [], meshes: [{ name: 'big', material: 0, pos: new Float32Array(70000 * 3), nrm: new Float32Array(70000 * 3), uv: new Float32Array(70000 * 2), idx: new Uint32Array(3) }] }); } catch (e) { threw = true; }
  assert(threw, 'no error');
});

await test('glb: structure is valid glTF 2.0', async () => {
  fullProject.reference = null;
  const bytes = await sceneToGlb(fullProject, fullScene);
  const g = readGlb(bytes), j = g.json;
  assert(g.total === bytes.length && g.jsonLength % 4 === 0 && g.binLength % 4 === 0, 'chunk sizes');
  assert(j.asset.version === '2.0' && j.buffers[0].byteLength === g.binLength, 'asset/buffer');
  assert(j.meshes.length === fullScene.meshes.length, 'mesh count');
  assert(j.nodes.length === 1 + fullScene.meshes.length + fullScene.dummies.length, 'node count');
  assert(j.nodes[0].children.length === j.nodes.length - 1, 'root children');
  const sizes = { 5126: 4, 5123: 2, 5125: 4 }, comps = { VEC3: 3, VEC2: 2, SCALAR: 1 };
  for (const v of j.bufferViews) assert(v.byteOffset % 4 === 0 && v.byteOffset + v.byteLength <= g.binLength, 'buffer view bounds');
  for (const a of j.accessors) assert(a.count * sizes[a.componentType] * comps[a.type] === j.bufferViews[a.bufferView].byteLength, 'accessor size');
  j.meshes.forEach((m, i) => {
    const pr = m.primitives[0], pos = j.accessors[pr.attributes.POSITION], idx = j.accessors[pr.indices];
    assert(pos.min && pos.max && pos.count === fullScene.meshes[i].pos.length / 3, `${m.name} positions`);
    const view = j.bufferViews[idx.bufferView];
    const arr = idx.componentType === 5123 ? new Uint16Array(g.bin.slice(view.byteOffset, view.byteOffset + view.byteLength).buffer) : new Uint32Array(g.bin.slice(view.byteOffset, view.byteOffset + view.byteLength).buffer);
    let mx = 0; for (const q of arr) if (q > mx) mx = q;
    assert(mx < pos.count, `${m.name} index range`);
    assert(pr.material < j.materials.length, 'material index');
  });
  for (const im of j.images) { const v = j.bufferViews[im.bufferView]; assert(g.bin[v.byteOffset] === 0x89 && g.bin[v.byteOffset + 1] === 0x50, `${im.name} is not a PNG`); }
  // an empty node per spawn point, rotated so that its local +Z is the driving direction
  const node = j.nodes.find(n => n.name === 'AC_START_0'), sd = fullScene.dummies.find(d => d.name === 'AC_START_0');
  assert(node && !('mesh' in node), 'AC_START_0 should be an empty node');
  const [x, y, z, w] = node.rotation;
  const fz = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  for (let c = 0; c < 3; c++) near(fz[c], sd.fwd[c], 1e-5, 'rotated +Z');
  assert(j.nodes.some(n => n.name.startsWith('REF_car')), 'reference car missing from glb');
  for (const mat of j.materials) {
    const want = /^tb_(groove|skid|wear|tint|collision)$/.test(mat.name);
    assert((mat.alphaMode === 'BLEND') === want, `${mat.name}: alphaMode ${mat.alphaMode}`);
  }
  const hit = j.materials.findIndex(q => q.name === 'tb_collision');
  assert(hit >= 0 && j.meshes.filter(q => q.primitives[0].material === hit).every(q => /^1WALL/.test(q.name)), 'collision material');
  return `${(bytes.length / 1048576).toFixed(1)} MB, ${j.nodes.length} nodes`;
});

await test('glb: reference image becomes a ground plane', async () => {
  const c = document.createElement('canvas'); c.width = 8; c.height = 4;
  const p = sampleProject();
  p.reference = { name: 'ref.png', dataUrl: c.toDataURL('image/png'), x: 10, z: 20, mpp: 50, rotation: 0, opacity: 0.5, visible: true, locked: false, width: 8, height: 4 };
  const D = deriveTrack(p), s = buildScene(p, D, { maxTerrainVerts: 4000 });
  const j = readGlb(await sceneToGlb(p, s)).json;
  const m = j.meshes.find(q => q.name === 'REF_image');
  assert(m, 'no REF_image mesh');
  const pos = j.accessors[m.primitives[0].attributes.POSITION];
  near(pos.max[0] - pos.min[0], 400, 1e-3, 'plane width'); near(pos.max[2] - pos.min[2], 200, 1e-3, 'plane depth');
  near((pos.max[0] + pos.min[0]) / 2, 10, 1e-3, 'plane centre x');
});

await test('assetto corsa folder: every file is present and well formed', async () => {
  const { slug, files, model } = await buildAcFiles(fullProject, fullD, fullScene);
  assert(slug === 'example_circuit', slug);
  const by = Object.fromEntries(files.map(f => [f.path, f.data]));
  for (const want of [model, 'models.ini', 'ui/ui_track.json', 'ui/preview.png', 'ui/outline.png', 'map.png', 'data/map.ini', 'data/surfaces.ini', 'data/lighting.ini', 'data/crew.ini', 'data/cameras.ini', 'data/groove.ini', 'extension/ext_config.ini', 'ai/fast_lane.ai', 'ai/pit_lane.ai', MARKER_FILE]) {
    assert(by[want] !== undefined, `missing ${want}`);
  }
  for (const f of files) assert(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/.test(f.path), `the desktop app would refuse the path ${f.path}`);
  // groove.ini names exactly the rubber meshes in the model
  const gi = by['data/groove.ini'], kn = readKn5(by[model]);
  const grooves = [...gi.matchAll(/^NAME=(.+)$/gm)].map(m => m[1].trim());
  assert(gi.includes(`GROOVES_NUMBER=${grooves.length}`) && grooves[0] === 'groove' && grooves.length > 1 && grooves.slice(1).every(q => /^groove_marks/.test(q)), `groove.ini lists ${grooves}`);
  for (const name of grooves) assert(kn.meshes.filter(m => m.name === name).length === 1, `groove mesh ${name} not in the model`);
  // every mesh of the rubber material is listed (the game would otherwise show it at full strength), and the skid marks are not
  assert(kn.meshes.filter(m => kn.materials[m.material].name === 'tb_groove').every(m => grooves.includes(m.name)), 'a rubber mesh is missing from groove.ini');
  assert(kn.meshes.some(m => /^tyre_marks/.test(m.name) && kn.materials[m.material].name === 'tb_skid') && !grooves.some(q => /^tyre_marks/.test(q)), 'skid marks');
  assert(/MIN=0\.6\r?\nMAX=1\r?\nMULT=5/.test(gi), 'groove values');
  // the Custom Shaders Patch file names materials that exist in the model
  const ext = by['extension/ext_config.ini'];
  assert(ext.includes('[GRASS_FX]') && /GRASS_MATERIALS = tb_grass\r?\n/.test(ext) && ext.includes('OCCLUDING_MATERIALS = tb_asphalt, tb_pit, tb_kerb') && ext.includes('OCCLUDING_MATERIALS_ALPHA = tb_wear'), ext);
  for (const name of ['tb_grass', 'tb_asphalt', 'tb_pit', 'tb_kerb', 'tb_wear']) assert(kn.materials.some(m => m.name === name), `${name} is not a material in the model`);
  // switched off, both files are still written (to replace an earlier export) but ask for nothing
  const plain = sampleProject(); plain.extras.groove = false; plain.terrain.grassFx = false;
  const Dp = deriveTrack(plain), offFiles = Object.fromEntries((await buildAcFiles(plain, Dp, buildScene(plain, Dp, { maxTerrainVerts: 2000 }))).files.map(f => [f.path, f.data]));
  assert(offFiles['data/groove.ini'].includes('GROOVES_NUMBER=0') && !offFiles['data/groove.ini'].includes('NAME='), 'groove.ini with rubber off');
  assert(!offFiles['extension/ext_config.ini'].includes('[GRASS_FX]'), 'ext_config.ini with 3D grass off');
  for (const png of ['ui/preview.png', 'ui/outline.png', 'map.png']) assert(by[png][0] === 0x89 && by[png][1] === 0x50 && by[png].length > 200, `${png} is not a PNG`);
  const ui = JSON.parse(by['ui/ui_track.json']);
  assert(ui.name === 'Example Circuit' && ui.run === 'clockwise' && ui.pitboxes === '12' && +ui.length > 1000, JSON.stringify(ui));
  const mi = Object.fromEntries(by['data/map.ini'].split(/\r?\n/).filter(l => l.includes('=')).map(l => l.split('=')));
  // the start line must land inside the map image
  const px = (0 + +mi.X_OFFSET) / +mi.SCALE_FACTOR, pz = (-120 + +mi.Z_OFFSET) / +mi.SCALE_FACTOR;
  assert(px > 0 && px < +mi.WIDTH && pz > 0 && pz < +mi.HEIGHT, `start line maps to ${px},${pz} outside ${mi.WIDTH}x${mi.HEIGHT}`);
  assert(by['data/surfaces.ini'].includes('KEY=PITLANE') && by['data/surfaces.ini'].includes('IS_PITLANE=1'), 'surfaces.ini');
  assert(/\[SURFACE_1\]\r\nKEY=RUNOFF\r\n[^[]*IS_VALID_TRACK=0\r\n[^[]*IS_PITLANE=0/.test(by['data/surfaces.ini']), 'surfaces.ini: tarmac runoff');
  assert(by['models.ini'].includes(`FILE=${model}\r\n`), 'models.ini');
  assert(by['ai/fast_lane.ai'].length > 50000 && by['ai/fast_lane.ai'][0] === 7 && by['ai/pit_lane.ai'][0] === 7, 'ai files');
  assert(by['data/crew.ini'].includes('SIDE=-1'), 'crew side for a right-hand pit');
  const cams = by['data/cameras.ini'];
  assert(/CAMERA_COUNT=(\d+)/.test(cams) && (cams.match(/\[CAMERA_\d+\]/g) || []).length === +/CAMERA_COUNT=(\d+)/.exec(cams)[1], 'cameras.ini');
  let threw = false; const open = sampleProject(); open.track.closed = false; const Do = deriveTrack(open);
  try { await buildAcFiles(open, Do, buildScene(open, Do, { maxTerrainVerts: 2000 })); } catch (e) { threw = true; }
  assert(threw, 'open track exported');
  return `${files.length} files`;
});

// Custom Shaders Patch caches every mesh's bounding box per track folder and does not notice a replaced
// model file: a changed track written under the old model name was drawn with the old boxes (road vanishing).
await test('assetto corsa folder: the model gets a new file name whenever the track changes', async () => {
  const small = p => { const D = deriveTrack(p); return buildAcFiles(p, D, buildScene(p, D, { maxTerrainVerts: 2000 })); };
  const a = await small(sampleProject()), b = await small(sampleProject());
  const kn5s = a.files.filter(f => f.path.endsWith('.kn5'));
  assert(kn5s.length === 1 && kn5s[0].path === a.model, `model files: ${kn5s.map(f => f.path)}`);
  assert(/^example_circuit_[0-9a-f]{8}\.kn5$/.test(a.model), a.model);
  assert(a.model === b.model, `the same track exported twice: ${a.model} and ${b.model}`);
  const by = Object.fromEntries(a.files.map(f => [f.path, f.data]));
  assert(by['models.ini'].includes(`FILE=${a.model}\r\n`) && (by['models.ini'].match(/FILE=/g) || []).length === 1, by['models.ini']);
  assert(JSON.parse(by[MARKER_FILE]).model === a.model, 'the marker file names the model');
  const kn = readKn5(kn5s[0].data);
  assert(kn.root === a.model.replace(/\.kn5$/, '') && kn.bytesLeft === 0 && kn.meshes.length > 20, `root node ${kn.root}, ${kn.bytesLeft} bytes left`);
  // what the desktop app clears out of its own folder on the next export: its own models, nothing else
  const mine = modelNamePattern(a.slug);
  assert(mine.test(a.model) && mine.test(`${a.slug}.kn5`), 'the app would not recognise its own model');
  for (const other of [`${a.slug}_trees.kn5`, `x${a.model}`, `${a.slug}_0123456.kn5`, `${a.slug}_012345678.kn5`, `${a.slug}.kn5.bak`, 'models.ini', `${a.slug}2.kn5`]) assert(!mine.test(other), `${other} would be removed`);
  // any change to the track gives another name
  const names = new Set([a.model]);
  const changes = { 'a node moved': p => { p.track.nodes[3].x += 0.5; }, 'heights scaled': p => scaleHeights(p, 1.5), 'layout scaled': p => scaleLayout(p, 1.2, 0, 0),
    'a width changed': p => { p.track.nodes[0].width += 1; }, 'barrier height': p => { p.extras.barrierHeight = 0.9; }, 'rubber off': p => { p.extras.groove = false; } };
  for (const [what, change] of Object.entries(changes)) {
    const p = sampleProject(); change(p);
    const r = await small(p);
    assert(!names.has(r.model), `${what}: the model kept the name ${r.model}`);
    names.add(r.model);
  }
  return `${names.size} versions, ${names.size} names`;
});

await test('map: coordinates pasted from Google Maps are understood', () => {
  const cases = [
    ['52.07330, -1.01470', 52.0733, -1.0147],
    ['  (29.18520, -81.07050) ', 29.1852, -81.0705],
    ['-33.8036 151.0700', -33.8036, 151.07],
    ['https://www.google.com/maps/@52.0732963,-1.0146899,16z?entry=ttu', 52.0732963, -1.0146899, 16],
    ['https://www.google.co.uk/maps/@-37.8497,144.968,2500m/data=!3m1!1e3', -37.8497, 144.968],
    // the middle of the view wins over the pin of the place
    ['https://www.google.com/maps/place/Some+Circuit/@52.0786,-1.0169,15.5z/data=!4m6!3m5!1s0x0:0x1!8m2!3d52.0733006!4d-1.0146931', 52.0786, -1.0169, 15.5],
    ['https://www.google.com/maps/place/Some+Circuit/data=!4m6!3m5!1s0x0:0x1!8m2!3d52.0733006!4d-1.0146931', 52.0733006, -1.0146931],
    ['https://www.google.com/maps/search/?api=1&query=47.5951518%2C-122.3316393', 47.5951518, -122.3316393],
    ['https://maps.google.com/?q=45.6156,9.2811', 45.6156, 9.2811],
    ['52°04\'23.9"N 1°00\'52.9"W', 52 + 4 / 60 + 23.9 / 3600, -(1 + 0 / 60 + 52.9 / 3600)],
    ['34°50\'35.2"S 138°29\'59.6"E', -(34 + 50 / 60 + 35.2 / 3600), 138 + 29 / 60 + 59.6 / 3600],
    ['1°00\'52.9"W 52°04\'23.9"N', 52 + 4 / 60 + 23.9 / 3600, -(1 + 52.9 / 3600)],
    ['52.0733° N, 1.0147° W', 52.0733, -1.0147],
    ['N 52.0733, W 1.0147', 52.0733, -1.0147]
  ];
  for (const [text, lat, lng, zoom] of cases) {
    const c = geo.parseCoordinates(text);
    assert(c, `not understood: ${text}`);
    near(c.lat, lat, 1e-9, `latitude of ${text}`); near(c.lng, lng, 1e-9, `longitude of ${text}`);
    assert(c.zoom === (zoom === undefined ? null : zoom), `zoom of ${text}: ${c.zoom}`);
  }
  for (const text of ['', 'hello', '95, 10', '10, 200', 'https://maps.app.goo.gl/abc123', 'https://www.google.com/maps/place/Somewhere', '52.07', '1, 2, 3'])
    assert(geo.parseCoordinates(text) === null, `should not be understood: ${text}`);
  return `${cases.length} forms`;
});

await test('map: tile maths, the picture plan, and editor metres to places on Earth and back', () => {
  near(geo.groundRes(0, 0), 156543.03392804097, 1e-6, 'metres per pixel at the equator, zoom 0');
  near(geo.groundRes(60, 10), 156543.03392804097 / 1024 / 2, 1e-6, 'half that at 60 degrees');
  // against the usual slippy-map tile formula, written the other way
  const lat = 52.0733, lng = -1.0147, z = 15, n = 2 ** z, rad = lat * Math.PI / 180;
  const [px, py] = geo.worldPx(lat, lng, z);
  near(px / 256, n * (lng + 180) / 360, 1e-9, 'tile x'); near(py / 256, n * (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2, 1e-9, 'tile y');
  const back = geo.pxToLatLng(px, py, z);
  near(back[0], lat, 1e-10, 'latitude round trip'); near(back[1], lng, 1e-10, 'longitude round trip');
  // detail falls as the area grows, and the picture never gets bigger than the limit
  assert(geo.imageryZoom(52, 500) === 19 && geo.imageryZoom(52, 1000) === 18 && geo.imageryZoom(52, 2000) === 17 && geo.imageryZoom(52, 8000) === 15, 'zoom for an area');
  assert(geo.imageryZoom(0, 2000) === 18 && geo.imageryZoom(0, 500) === 19, 'a pixel covers more ground at the equator, so the same area takes a step more zoom there');
  for (const size of [500, 1000, 2000, 3000, 5000, 8000]) for (const la of [-37.85, 0, 29.19, 52.07, 60]) {
    const plan = geo.planMap(la, 12.3456, size);
    // as sharp as the limit allows: more than half the limit, unless the most detailed zoom is already in use
    assert(plan.width <= geo.MAP_MAX_PX && (plan.z === geo.IMAGERY.maxZoom || plan.width > geo.MAP_MAX_PX / 2 - 2), `${size} m at ${la}: ${plan.width} px at zoom ${plan.z}`);
    near(plan.width * plan.mpp, size, plan.mpp, `${size} m at ${la}: ground covered`);
    const cover = new Uint8Array(Math.ceil(plan.width / 64) ** 2), cells = Math.ceil(plan.width / 64);
    for (const t of plan.tiles) {
      assert(Number.isInteger(t.x) && Number.isInteger(t.y) && t.x >= 0 && t.y >= 0 && t.x < 2 ** plan.z && t.y < 2 ** plan.z, 'tile index');
      for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
        const x = Math.min(plan.width - 1, cx * 64), y = Math.min(plan.width - 1, cy * 64);
        if (x >= t.px && x < t.px + 256 && y >= t.py && y < t.py + 256) cover[cy * cells + cx]++;
      }
    }
    assert(cover.every(c => c === 1), `${size} m at ${la}: tiles do not cover the picture exactly once`);
    near(plan.lat, la, 1e-4, 'centre latitude'); near(plan.lng, 12.3456, 1e-4, 'centre longitude');
  }
  // a map that has been moved, turned and scaled in the editor still knows where everything is
  const ref = { x: 140, z: -60, mpp: 0.45, rotation: 0, geo: { lat: 52.0733, lng: -1.0147, mpp: 0.36 } };
  near(geo.mapScale(ref), 1.25, 1e-12, 'map scale'); assert(geo.mapScale({ mpp: 2 }) === 1 && geo.mapScale(null) === 1, 'no map, no scale');
  const mid = geo.worldToLatLng(ref, 140, -60);
  near(mid[0], 52.0733, 1e-9, 'the middle of the picture'); near(mid[1], -1.0147, 1e-9, 'the middle of the picture');
  // 1250 editor metres east at 125 % is 1000 real metres east: same latitude, and a known step in longitude
  const east = geo.worldToLatLng(ref, 140 + 1250, -60), mPerDegLng = Math.PI / 180 * 6378137 * Math.cos(rad);
  near(east[0], 52.0733, 1e-9, 'east keeps its latitude'); near((east[1] + 1.0147) * mPerDegLng, 1000, 0.5, '1000 m east');
  // up the screen (smaller z) is north
  const north = geo.worldToLatLng(ref, 140, -60 - 1250);
  near(north[1], -1.0147, 1e-9, 'north keeps its longitude'); near((north[0] - 52.0733) * 111200, 1000, 8, '1000 m north');
  for (const rotation of [0, 30, -115]) {
    const r = { ...ref, rotation };
    for (const [x, zz] of [[0, 0], [900, -400], [-1500, 2200]]) {
      const ll = geo.worldToLatLng(r, x, zz), w = geo.latLngToWorld(r, ll[0], ll[1]);
      near(w[0], x, 1e-5, `x at ${rotation} degrees`); near(w[1], zz, 1e-5, `z at ${rotation} degrees`);
    }
  }
  // turned a quarter clockwise on screen, the picture's east edge points down the screen
  const turned = geo.worldToLatLng({ ...ref, rotation: 90 }, 140, -60 + 1250);
  near(turned[0], 52.0733, 1e-9, 'a quarter turn: down the screen is east'); near((turned[1] + 1.0147) * mPerDegLng, 1000, 0.5, 'a quarter turn: 1000 m');
  return 'round trips to 0.01 mm';
});

await test('map: heights become node elevations, and the map scale takes the track with it', () => {
  assert(geo.terrariumHeight(128, 0, 0) === 0 && geo.terrariumHeight(134, 87, 128) === 1623.5 && geo.terrariumHeight(127, 255, 0) === -1, 'height encoding');
  // sampling between pixel centres is exact for a plane
  const pts = new Float64Array(2 * 50), z = 15;
  for (let i = 0; i < 50; i++) { pts[i * 2] = 52.07 + 0.0002 * i; pts[i * 2 + 1] = -1.02 + 0.0003 * i; }
  const plane = (qx, qy) => 0.5 * qx - 0.25 * qy + 7, hs = geo.sampleHeights(pts, z, plane);
  for (let i = 0; i < 50; i++) { const [gx, gy] = geo.worldPx(pts[i * 2], pts[i * 2 + 1], z); near(hs[i], plane(gx - 0.5, gy - 0.5), 1e-6, 'height between pixels'); }
  const plan = geo.planHeights(pts);
  assert(plan.z === 15 && plan.tiles.length >= 1 && plan.tiles.length <= 60 && new Set(plan.tiles.map(t => t.key)).size === plan.tiles.length, `terrain plan: zoom ${plan.z}, ${plan.tiles.length} tiles`);
  const wide = new Float64Array(2 * 400); for (let i = 0; i < 400; i++) { wide[i * 2] = 52 + 0.002 * i; wide[i * 2 + 1] = -1 + 0.003 * i; }
  const far = geo.planHeights(wide);
  assert(far.z < 15 && far.tiles.length <= 60, `a very long track drops to zoom ${far.z} with ${far.tiles.length} tiles`);

  // a track on a hillside that rises 3 m per 100 m to the east and 1 m per 100 m to the north
  const D = fullD, P = D.path, slope = (x, zz) => 150 + 0.03 * x - 0.01 * zz, heights = new Float64Array(P.n);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < P.n; i++) { heights[i] = slope(P.x[i], P.z[i]) + 0.8 * Math.sin(i * 12.9898) * Math.cos(i * 78.233); lo = Math.min(lo, slope(P.x[i], P.z[i])); hi = Math.max(hi, slope(P.x[i], P.z[i])); }
  const res = geo.nodeElevations(P, heights, 1, 20);
  assert(res.nodes.length === fullProject.track.nodes.length, 'one elevation per node');
  let worst = 0;
  fullProject.track.nodes.forEach((nd, j) => { worst = Math.max(worst, Math.abs(res.nodes[j] - (slope(nd.x, nd.z) - lo))); });
  assert(worst < 0.5, `node heights are up to ${worst.toFixed(2)} m off the hillside`);
  assert(Math.min(...res.nodes) >= 0 && Math.abs(res.rise - (hi - lo)) < 0.6 && Math.abs(res.lowest - lo) < 0.5, `rise ${res.rise.toFixed(2)} m against ${(hi - lo).toFixed(2)} m`);
  const half = geo.nodeElevations(P, heights, 0.5, 10);
  res.nodes.forEach((v, j) => near(half.nodes[j], v / 2, 0.25, 'at half scale the heights halve'));

  // scaling: positions and heights about a point; widths, camber and the pit lane's own sizes stay
  const p = sampleProject(); p.reference = { name: 'm', dataUrl: 'data:image/png;base64,AAAA', x: 10, z: 20, mpp: 0.4, rotation: 0, opacity: 1, visible: true, locked: false, width: 100, height: 100, geo: { lat: 52.073301002, lng: -1.014701128, mpp: 0.4 } };
  p.track.nodes[3].elevation = 6; p.start.x = p.track.nodes[0].x; p.start.z = p.track.nodes[0].z;
  const q = normalize(JSON.parse(serialize(p))), lenBefore = deriveTrack(q).length, n3 = { ...q.track.nodes[3] }, pit1 = { ...q.pit.nodes[1] }, car = { ...q.car }, st = { ...q.start };
  scaleLayout(q, 1.5, q.reference.x, q.reference.z);
  near(q.track.nodes[3].x, 10 + (n3.x - 10) * 1.5, 1e-9, 'node x'); near(q.track.nodes[3].z, 20 + (n3.z - 20) * 1.5, 1e-9, 'node z');
  near(q.track.nodes[3].elevation, 9, 1e-9, 'node height'); assert(q.track.nodes[3].width === n3.width && q.track.nodes[3].camber === n3.camber, 'width and camber kept');
  near(q.pit.nodes[1].x, 10 + (pit1.x - 10) * 1.5, 1e-9, 'pit node'); near(q.car.x, 10 + (car.x - 10) * 1.5, 1e-9, 'car'); near(q.start.z, 20 + (st.z - 20) * 1.5, 1e-9, 'start line');
  assert(q.reference.x === 10 && q.reference.z === 20, 'the map stays where it is'); near(geo.mapScale(q.reference), 1.5, 1e-9, 'map scale');
  const Dq = deriveTrack(q);
  assert(Dq.ok && Dq.pit, 'the scaled track still derives with its pit lane'); near(Dq.length / lenBefore, 1.5, 0.01, 'lap length');
  checkMeshes(buildScene(q, Dq));
  const empty = newProject(); scaleLayout(empty, 2, 0, 0); assert(empty.start.x === null && empty.reference === null, 'an empty project scales to itself');
  // degrees need more decimals in the file than metres do
  const saved = parseProject(serialize(q));
  near(saved.reference.geo.lat, 52.073301002, 1e-9, 'latitude survives saving'); near(saved.reference.geo.lng, -1.014701128, 1e-9, 'longitude survives saving');
  near(geo.mapScale(saved.reference), 1.5, 1e-8, 'map scale survives saving');
  assert(normalize({ reference: { dataUrl: 'data:image/png;base64,AAAA', geo: { lat: 'x' } } }).reference.geo === null, 'bad map data is dropped');
  return `hillside followed to ${worst.toFixed(2)} m`;
});

await test('heights: exaggeration keeps the lowest point and comes back out; a track at 500% still builds', () => {
  const grade = D => { let g = 0; const P = D.path; for (let i = 1; i < P.n; i++) g = Math.max(g, Math.abs(D.Y[i] - D.Y[i - 1]) / (P.s[i] - P.s[i - 1])); return g; };
  const p = sampleProject();
  p.track.nodes.forEach(n => { n.elevation += 3; });                 // lowest point not at zero, to show it is the lowest that stays
  const before = p.track.nodes.map(n => n.elevation), lo = Math.min(...before), hi = Math.max(...before);
  assert(p.track.heightScale === 1 && hi - lo > 1 && lo === 3, `the sample has hills (${lo} to ${hi} m)`);
  const g1 = grade(deriveTrack(p));
  scaleHeights(p, 2.5);
  near(p.track.heightScale, 2.5, 1e-12, 'height scale');
  p.track.nodes.forEach((n, j) => near(n.elevation, lo + (before[j] - lo) * 2.5, 1e-9, `node ${j}`));
  near(Math.min(...p.track.nodes.map(n => n.elevation)), lo, 1e-12, 'the lowest point stays where it is');
  near(grade(deriveTrack(p)) / g1, 2.5, 0.02, 'every slope is 2.5 times as steep');
  near(parseProject(serialize(p)).track.heightScale, 2.5, 1e-9, 'the height scale is saved');
  scaleHeights(p, 1 / 2.5);
  near(p.track.heightScale, 1, 1e-12, 'back to 100%'); p.track.nodes.forEach((n, j) => near(n.elevation, before[j], 1e-9, `node ${j} back`));
  scaleHeights(p, 0.5); near(Math.max(...p.track.nodes.map(n => n.elevation)), lo + (hi - lo) / 2, 1e-9, 'flattened to half');
  for (const bad of [0, -1, NaN, 1]) { const h = p.track.heightScale; scaleHeights(p, bad); assert(p.track.heightScale === h, `a factor of ${bad} changes nothing`); }
  const none = newProject(); scaleHeights(none, 3); assert(none.track.nodes.length === 0, 'an empty project is left alone');
  assert(normalize({ track: { nodes: [] } }).track.heightScale === 1 && normalize({ track: { heightScale: 1e9 } }).track.heightScale === 20 && normalize({ track: { heightScale: 'x' } }).track.heightScale === 1, 'older files and odd values');

  // the two scales are separate: resizing the layout keeps slopes, exaggerating keeps the plan
  const q = sampleProject(); q.reference = { name: 'm', dataUrl: 'data:image/png;base64,AAAA', x: 0, z: 0, mpp: 0.5, rotation: 0, opacity: 1, visible: true, locked: false, width: 100, height: 100, geo: { lat: 52, lng: -1, mpp: 0.5 } };
  const D0 = deriveTrack(q), len0 = D0.length, gq = grade(D0), x3 = q.track.nodes[3].x;
  scaleLayout(q, 5, 0, 0);
  near(geo.mapScale(q.reference), 5, 1e-9, 'map scale of 500%'); assert(q.track.heightScale === 1, 'resizing the layout is not an exaggeration');
  scaleHeights(q, 2); near(q.track.nodes[3].x, x3 * 5, 1e-9, 'exaggerating leaves the plan alone');
  const D5 = deriveTrack(q);
  assert(D5.ok && D5.pit, 'derives at 500%'); near(D5.length / len0, 5, 0.02, 'lap length'); near(grade(D5) / gq, 2, 0.05, 'slopes: kept by the resize, doubled by the exaggeration');
  const big = buildScene(q, D5, { maxTerrainVerts: 26000 });
  checkMeshes(big); checkDummies(big, D5);
  assert(big.info.terrainCell > q.terrain.cell, `a large area gets a coarser terrain grid (${big.info.terrainCell.toFixed(1)} m)`);
  assert(buildScene(sampleProject(), fullD).info.terrainCell <= sampleProject().terrain.cell + 1e-9, 'a normal track keeps the grid asked for');
  return `${Math.round(D5.length)} m lap at 500%, terrain grid ${big.info.terrainCell.toFixed(1)} m`;
});

await test('selection: Shift-click ranges go the short way round a closed track', () => {
  const same = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), `${msg}: got ${JSON.stringify(a)}`);
  same(nodeRange(2, 5, 10), [2, 3, 4, 5], 'forwards'); same(nodeRange(5, 2, 10), [2, 3, 4, 5], 'backwards'); same(nodeRange(3, 3, 10), [3], 'one node');
  same(nodeRange(8, 1, 10), [1, 2, 3, 4, 5, 6, 7, 8], 'an open track never wraps');
  same(nodeRange(8, 1, 10, true), [8, 9, 0, 1], 'through the start, forwards'); same(nodeRange(1, 8, 10, true), [8, 9, 0, 1], 'through the start, backwards');
  same(nodeRange(1, 4, 10, true), [1, 2, 3, 4], 'the short way is direct'); same(nodeRange(0, 5, 10, true), [0, 1, 2, 3, 4, 5], 'exactly half way goes forwards');
  same(nodeRange(0, 9, 10, true), [9, 0], 'neighbours across the start'); same(nodeRange(4, 4, 10, true), [4], 'one node, closed');
  for (const [a, b, n] of [[-1, 3, 10], [3, 10, 10], [0, 0, 0]]) same(nodeRange(a, b, n, true), [], 'out of range');
  for (let a = 0; a < 7; a++) for (let b = 0; b < 7; b++) { const r = nodeRange(a, b, 7, true); assert(r.includes(a) && r.includes(b) && r.length <= 4 && new Set(r).size === r.length, `7 nodes, ${a} to ${b}`); }
  return 'ok';
});

await test('strip: zooms in along the lap and in height, pans, and follows a picked node', () => {
  const win = (w, a, b, msg) => { assert(w, `${msg}: no window`); near(w[0], a, 1e-9, msg); near(w[1], b, 1e-9, msg); };
  win(zoomWindow(null, 2, 0.5, 0, 1000, 20), 250, 750, 'twice as close about the middle');
  win(zoomWindow(null, 2, 0, 0, 1000, 20), 0, 500, 'about the left edge'); win(zoomWindow(null, 2, 1, 0, 1000, 20), 500, 1000, 'about the right edge');
  win(zoomWindow([200, 600], 4, 0.25, 0, 1000, 20), 275, 375, 'the place under the pointer stays put');
  assert(zoomWindow([250, 750], 0.4, 0.5, 0, 1000, 20) === null, 'zooming out past the whole lap means the whole lap');
  win(zoomWindow([490, 510], 10, 0.5, 0, 1000, 20), 490, 510, 'no closer than 20 m');
  assert(zoomWindow(null, 2, 0.5, 0, 15, 20) === null, 'a 15 m track cannot be zoomed');
  win(zoomWindow([0, 100], 0.5, 1, 0, 1000, 20), 0, 200, 'kept inside at the start'); win(zoomWindow([900, 1000], 1, 0, 0, 600, 20), 500, 600, 'the track got shorter');
  win(slideWindow([100, 300], 50, 0, 1000), 150, 350, 'slide'); win(slideWindow([100, 300], 5000, 0, 1000), 800, 1000, 'slide stops at the end'); win(slideWindow([100, 300], -5000, 0, 1000), 0, 200, 'and at the start');
  assert(slideWindow(null, 50, 0, 1000) === null, 'nothing to slide when everything is on show');

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;left:-3000px;top:0;width:1000px;height:160px';
  document.body.appendChild(canvas);
  try {
    let told = 0;
    const app = { D: fullD, project: fullProject, selection: new Set([2]), hoverS: null, editor: { requestDraw() {} }, updateStripZoom() { told++; } };
    const pv = new ProfileView(canvas, app), L = fullD.length, P = fullD.path, nodes = fullProject.track.nodes;
    pv.draw();
    near(pv.sx(0), 48, 1e-9, 'the lap starts at the left of the plot'); near(pv.sx(L), 1000 - 14, 1e-9, 'and ends at the right');
    assert(pv.zoomInfo().lap === 1 && pv.zoomInfo().height === 1 && pv.thumb() === null, 'starts with the whole lap');
    const j = 5, sj = P.nodeS[j], xj = pv.sx(sj);
    pv.zoomH(4, xj);
    near(pv.sx(sj), xj, 1e-6, 'zooming keeps the place under the pointer'); near(pv.zoomInfo().lap, 4, 1e-9, 'four times closer'); near(pv.hwin[1] - pv.hwin[0], L / 4, 1e-9, 'a quarter of the lap on show');
    near(pv.toS(pv.sx(sj + 10)), sj + 10, 1e-6, 'screen to distance and back');
    pv.draw();
    assert(pv.nodeAt(pv.sx(sj), pv.sy(nodes[j].elevation)) === j, 'a node is found where it is drawn');
    const off = nodes.findIndex((n, k) => P.nodeS[k] > pv.hwin[1] + 50);
    assert(off > 0 && pv.nodeAt(pv.sx(P.nodeS[off]), pv.sy(nodes[off].elevation)) === -1, 'a node beyond the edge of the plot cannot be grabbed');
    const t = pv.thumb(); assert(t && t.x >= 48 - 1e-9 && t.x + t.w <= 986 + 1e-9, 'the scroll bar thumb stays in its track'); near(t.w, pv.plotW / 4, 1e-6, 'and is a quarter of it');
    const from = pv.hwin[0], room = L - pv.hwin[1], step = 100 / pv.plotW * (L / 4);
    pv.panBy(100, 0); near(pv.hwin[0] - from, Math.min(step, room), 1e-6, 'panning 100 px moves a tenth of the view');
    pv.scrollTo(48); near(pv.hwin[0], 0, 1e-9, 'scroll bar to the start'); pv.scrollTo(5000); near(pv.hwin[1], L, 1e-9, 'scroll bar to the end');
    // picked in the track editor: the strip follows; picked in the strip: it stays
    pv.scrollTo(48);
    const far = nodes.length - 2, sFar = P.nodeS[far];
    assert(sFar > pv.hwin[1], 'the far node starts out of view');
    pv.busy = true; pv.reveal(far); pv.busy = false; near(pv.hwin[0], 0, 1e-9, 'a pick in the strip itself does not move it');
    pv.reveal(far);
    assert(sFar > pv.hwin[0] && sFar < pv.hwin[1], 'a pick elsewhere is brought into view'); near(pv.hwin[1] - pv.hwin[0], L / 4, 1e-9, 'at the same zoom');
    const kept = [...pv.hwin]; pv.reveal(far); assert(pv.hwin[0] === kept[0], 'a node already in view moves nothing');
    // height
    pv.draw();
    const v = (pv.range.lo + pv.range.hi) / 2 + 0.3, yv = pv.sy(v), fullSpan = pv.full.hi - pv.full.lo;
    pv.zoomV(2, yv);
    near(pv.sy(v), yv, 1e-6, 'zooming the height keeps the place under the pointer'); near(pv.zoomInfo().height, 2, 1e-9, 'twice as close in height'); near(pv.range.hi - pv.range.lo, fullSpan / 2, 1e-9, 'half the heights on show');
    const lo0 = pv.range.lo; pv.panBy(0, 10); near(pv.range.lo - lo0, 10 / pv.plotH * fullSpan / 2, 1e-6, 'dragging down shows what is higher');
    pv.zoomV(1e6); near(pv.zoomInfo().height, MAX_VZOOM, 1e-6, 'height zoom stops');
    const hidden = nodes.findIndex(n => n.elevation < pv.range.lo || n.elevation > pv.range.hi);
    assert(hidden >= 0, 'a close height view leaves some nodes out');
    pv.reveal(hidden);
    assert(nodes[hidden].elevation > pv.range.lo && nodes[hidden].elevation < pv.range.hi && P.nodeS[hidden] >= pv.hwin[0] && P.nodeS[hidden] <= pv.hwin[1], 'a picked node is brought into view in height as well');
    near(pv.zoomInfo().height, MAX_VZOOM, 1e-6, 'without changing the zoom');
    // the read-out under a resting pointer follows the view
    pv.hover = { px: 500, py: 60, s: -1 }; pv.panBy(40, 0); near(pv.hover.s, pv.toS(500), 1e-9, 'the hover read-out follows a moved view'); pv.hover = null;
    pv.draw();
    pv.setMode('camber'); assert(pv.zoomInfo().height === 1, 'camber has its own height zoom'); near(pv.zoomInfo().lap, 4, 1e-9, 'and shares the place on the lap');
    pv.draw();
    pv.setMode('elevation'); near(pv.zoomInfo().height, MAX_VZOOM, 1e-6, 'elevation remembers its own');
    pv.zoomH(1e9); near(pv.hwin[1] - pv.hwin[0], MIN_SPAN, 1e-9, 'closest view of the lap'); assert(pv.zoomInfo().closest, 'and says so');
    pv.draw();
    pv.resetView(); assert(pv.hwin === null && pv.zoomInfo().lap === 1 && pv.zoomInfo().height === 1, 'back to the whole lap');
    // the track changes under a zoomed strip
    pv.zoomH(8, 900);
    app.D = deriveTrack(Object.assign(sampleProject(), { pit: newProject().pit })); app.D.length > 0 && pv.draw();
    app.D = { ok: false, length: 0, path: null }; pv.draw();
    assert(told > 8, 'the app is told when the view changes');
    return `whole lap ${Math.round(L)} m down to ${MIN_SPAN} m`;
  } finally { canvas.remove(); }
});

await test('trees: an area is filled by its density, in kinds, each tree a little different', () => {
  // (as thick in the middle as at the edges: the thinning of the inside has a test of its own)
  const wood = (density, tree, height = 10) => ({ kind: 'trees', points: [{ x: -430, z: -250 }, { x: 430, z: -250 }, { x: 430, z: 275 }, { x: -430, z: 275 }], density, tree, height, edge: false });
  const build = (areas, change) => { const p = sampleProject(); p.areas.push(...areas); if (change) change(p); const D = deriveTrack(p); return { p, D, s: buildScene(p, D, { maxTerrainVerts: 4000 }) }; };
  const count = s => Object.values(s.overlay.trees).reduce((n, l) => n + l.length / 3, 0);
  const spots = s => Object.values(s.overlay.trees).flatMap(l => { const o = []; for (let k = 0; k < l.length; k += 3) o.push([l[k], l[k + 1]]); return o; });

  // the saved form: a density, a kind and a height, kept within what they may be
  const n = normalize({ areas: [{ kind: 'trees', points: wood(1).points, density: 900, tree: 'cactus', height: 1 }, { kind: 'trees', points: wood(1).points }, { kind: 'gravel', points: wood(1).points, density: 5 }] });
  assert(n.areas[0].density === 100 && n.areas[0].tree === 'mixed' && n.areas[0].height === 3, `limits ${JSON.stringify({ ...n.areas[0], points: 0 })}`);
  assert(n.areas[1].density === TREE_DEFAULTS.density && n.areas[1].tree === TREE_DEFAULTS.tree && n.areas[1].height === TREE_DEFAULTS.height, 'defaults');
  assert(n.areas[2].density === undefined && paintedAreas(n).length === 1, 'gravel is not given trees, and trees are not painted ground');
  assert(Object.keys(TREE_TYPES).sort().join() === [...TREE_MIXES, ...TREE_KINDS].sort().join() && TREE_KINDS.length === 12 && TREE_MIXES.join() === 'mixed,bush', 'the kinds on offer');
  const EU = TREE_KINDS.filter(k => !TREE_SHAPES[k].atlas), AU = TREE_KINDS.filter(k => TREE_SHAPES[k].atlas === 'treeAu');
  assert(EU.join() === 'broadleaf,conifer,birch,poplar' && AU.join() === 'jarrah,whitegum,paperbark,sheoak,banksia,grasstree,scrub,christmas', `kinds ${EU} / ${AU}`);
  assert(normalize({ areas: [{ kind: 'trees', points: wood(1).points, tree: 'banksia' }] }).areas[0].tree === 'banksia' && normalize({ areas: [{ kind: 'trees', points: wood(1).points, tree: 'bush' }] }).areas[0].tree === 'bush', 'Australian kinds are kept');

  // density: twice the figure, twice the trees; the spacing shown in the panel is the real one
  const a = build([wood(30, 'mixed')]), b = build([wood(60, 'mixed')]);
  const ca = count(a.s), cb = count(b.s);
  assert(ca > 5000 && cb / ca > 1.85 && cb / ca < 2.15, `${ca} trees at 30, ${cb} at 60`);
  assert(ca < treeEstimate(wood(30)) && ca > treeEstimate(wood(30)) * 0.7, `${ca} planted of about ${treeEstimate(wood(30))}`);
  near(treeSpacing(30) * treeSpacing(30) * treeEstimate(wood(30)), 860 * 525, 860 * 525 * 0.01, 'spacing against area');
  assert(count(build([wood(30, 'mixed')]).s) === ca, 'the same trees every time');
  checkMeshes(a.s);

  // mixed woodland has every kind, in stands; a single kind has only that
  const kinds = Object.fromEntries(Object.entries(a.s.overlay.trees).map(([k, l]) => [k, l.length / 3]));
  for (const k of EU) assert(kinds[k] > ca * 0.03, `mixed woodland: ${JSON.stringify(kinds)}`);
  assert(Object.keys(kinds).sort().join() === [...EU].sort().join(), `mixed woodland has only its own kinds: ${Object.keys(kinds)}`);
  const hitTris = s => s.meshes.filter(m => /^1WALL_scenery_hit/.test(m.name)).reduce((t, m) => t + m.idx.length / 3, 0);
  const noTrees = hitTris(build([]).s), hits = {};
  for (const k of TREE_KINDS) {
    const one = build([wood(12, k)]);
    assert(Object.keys(one.s.overlay.trees).join() === k, `${k} only: ${Object.keys(one.s.overlay.trees)}`);
    // each kind is in the mesh of its own picture
    const tm = one.s.meshes.filter(m => /^trees/.test(m.name));
    assert(tm.length > 0 && tm.every(m => m.mat === (TREE_SHAPES[k].atlas || 'tree') && m.name.startsWith(TREE_SHAPES[k].atlas ? 'trees_treeAu' : 'trees')), `${k}: meshes ${tm.map(m => `${m.name}/${m.mat}`).slice(0, 3)}`);
    hits[k] = hitTris(one.s) - noTrees;
  }
  // a tree by the track can be hit; a grass tree too; a bush is driven through
  assert(hits.jarrah > 0 && hits.grasstree === hits.jarrah && hits.scrub === 0, `things to hit: ${JSON.stringify(hits)}`);
  // Perth bushland has all the Western Australian kinds and none of the others; tall gums over low scrub
  const bush = build([wood(30, 'bush')]), bk = Object.fromEntries(Object.entries(bush.s.overlay.trees).map(([k, l]) => [k, l.length / 3])), cbush = count(bush.s);
  assert(Object.keys(bk).sort().join() === [...AU].sort().join() && cbush === ca, `bushland: ${JSON.stringify(bk)}, ${cbush} trees against ${ca}`);
  for (const k of AU) assert(bk[k] > cbush * 0.015, `bushland: ${JSON.stringify(bk)}`);
  assert(bk.jarrah > bk.whitegum && bk.scrub + bk.grasstree > cbush * 0.25 && bk.banksia > bk.christmas * 3, `bushland mix: ${JSON.stringify(bk)}`);
  checkMeshes(bush.s);
  assert(bush.s.meshes.filter(m => /^trees/.test(m.name)).every(m => m.mat === 'treeAu' && !m.physical && m.pos.length / 3 <= 65535), 'bushland meshes');
  const size = k => TREE_SHAPES[k].tall;
  assert(size('whitegum') > size('jarrah') && size('jarrah') > size('sheoak') && size('banksia') < 0.7 && size('grasstree') < 0.3 && size('scrub') < 0.2, 'how tall each grows against the height asked for');

  // trees keep off the road, behind the barriers round it, and clear of the pit lane
  const clear = Math.max(6, a.p.extras.barrierDist + 2.5);
  let closest = Infinity;
  for (const [x, z] of spots(a.s)) { const pr = projectToPath(a.D.path, x, z); closest = Math.min(closest, Math.abs(pr.d) - sampleAt(a.D.path, a.D.half, pr.s)); }
  assert(closest >= clear - 0.5, `a tree stands ${closest.toFixed(1)} m from the road (${clear} m wanted)`);
  let nearPit = Infinity;
  for (const [x, z] of spots(a.s)) nearPit = Math.min(nearPit, projectToPath(a.D.pit.path, x, z).dist);
  assert(nearPit > a.D.pit.width / 2 + 3, `a tree stands ${nearPit.toFixed(1)} m from the middle of the pit lane`);

  // and off gravel, runoff and buildings
  const trap = [{ x: 40, z: 180 }, { x: 160, z: 180 }, { x: 160, z: 250 }, { x: 40, z: 250 }];
  const c = build([wood(60, 'mixed'), { kind: 'gravel', points: trap }], p => p.items.push(makeItem('grandstand', -330, 200, 0)));
  const fp = itemFootprint(c.p.items[0]);
  let inTrap = 0, inStand = 0, nearby = 0;
  for (const [x, z] of spots(c.s)) {
    if (pointInPoly(trap, x, z)) inTrap++;
    if (Math.abs(x + 330) < fp.d / 2 && Math.abs(z - 200) < fp.w / 2) inStand++;
    if (Math.abs(x + 330) < 40 && Math.abs(z - 200) < 40) nearby++;
  }
  assert(inTrap === 0 && inStand === 0 && nearby > 20, `${inTrap} trees in the gravel, ${inStand} in the grandstand, ${nearby} round it`);

  // variety within a kind: different drawings, mirrored or not, turned, and a spread of heights and widths
  for (const kind of TREE_KINDS) {
    const list = scatterTrees(wood(40, kind, 10));
    assert(list.length > 5000 && list.every(t => t.type === kind), `${kind}: ${list.length}`);
    const looks = new Set(list.map(t => `${t.variant}${t.flip ? 'f' : ''}`)), hs = list.map(t => t.h).sort((p, q) => p - q), tall = TREE_SHAPES[kind].tall * 10;
    assert(looks.size === TREE_VARIANTS * 2, `${kind}: ${looks.size} looks`);
    assert(hs[0] < tall * 0.6 && hs[hs.length - 1] > tall * 1.15 && hs[hs.length >> 1] > tall * 0.85 && hs[hs.length >> 1] < tall * 1.1, `${kind}: heights ${hs[0].toFixed(1)} .. ${hs[hs.length >> 1].toFixed(1)} .. ${hs[hs.length - 1].toFixed(1)}`);
    assert(new Set(list.map(t => Math.round(t.turn * 20))).size > 10 && Math.min(...list.map(t => t.wide)) < 0.9 && Math.max(...list.map(t => t.wide)) > 1.12, `${kind}: turned and widened`);
    // no two trees on top of each other
    const cells = new Set(list.map(t => `${Math.floor(t.x / treeSpacing(40))},${Math.floor(t.z / treeSpacing(40))}`));
    assert(cells.size === list.length, `${kind}: two trees in one place`);
  }
  // each look has its own picture in the texture
  const seen = new Set(), TW = TREE_CELL * 4;
  const texes = Object.fromEntries(Object.keys(TREE_ATLASES).map(k => [k, getTexture(k)]));
  assert(texes.tree.w === TW && texes.tree.h === TW && TREE_CELL === 512, `tree texture ${texes.tree.w}x${texes.tree.h}`);
  assert(texes.treeAu.w === TW && texes.treeAu.h === TREE_CELL * 8 && TREE_ATLASES.treeAu === 8 && TREE_ATLASES.tree === 4, `Australian tree texture ${texes.treeAu.w}x${texes.treeAu.h}`);
  for (const kind of TREE_KINDS) for (let v = 0; v < TREE_VARIANTS; v++) {
    const cell = treeCell(kind, v), tex = texes[cell.atlas], TH = tex.h, sh = TREE_SHAPES[kind];
    assert(cell.atlas === (sh.atlas || 'tree') && cell.u0 >= 0 && cell.u1 <= 1 && cell.v0 >= 0 && cell.v1 <= 1 && cell.u1 > cell.u0 && cell.v1 > cell.v0, `${kind} ${v}: ${JSON.stringify(cell)}`);
    // as wide against its height as the picture of it is
    near(cell.aspect, ((cell.u1 - cell.u0) * TW) / ((cell.v1 - cell.v0) * TH + 8), 0.001, `${kind}: aspect`);
    seen.add(`${cell.atlas},${Math.floor(cell.u0 * 4)},${Math.floor(cell.v0 * TH / TREE_CELL)}`);
    const at = (u, vv) => tex.data[(Math.min(TH - 1, Math.floor(vv * TH)) * TW + Math.floor(u * TW)) * 4 + 3];
    const mid = (cell.u0 + cell.u1) / 2;
    if (!sh.atlas) {
      // something is drawn there: a trunk at the foot, leaves in the middle
      let solid = 0; for (let k = 1; k < 20; k++) if (at(mid, cell.v0 + (cell.v1 - cell.v0) * k / 20) === 255) solid++;
      assert(solid >= 12 && at(mid, cell.v1 - 0.004) === 255, `${kind} ${v}: ${solid}/19 solid up the middle, foot ${at(mid, cell.v1 - 0.004)}`);
    } else {
      // (gums fork, bushes stand side by side: not all have something up the middle) a fair share of the picture is
      // tree, it stands on its foot, it reaches well up its picture (the first of each kind to the top, so the
      // kind grows as tall as it is said to), and nothing of it lies outside
      const x0 = Math.floor(cell.u0 * TW), x1 = Math.ceil(cell.u1 * TW), y0 = Math.floor(cell.v0 * TH), y1 = Math.ceil(cell.v1 * TH);
      let solid = 0, foot = 0, highest = y1, n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { n++; if (tex.data[(y * TW + x) * 4 + 3] === 255) { solid++; if (y >= y1 - 6) foot++; if (y < highest) highest = y; } }
      const reach = (y1 - highest) / (y1 - y0);
      assert(solid / n > 0.08 && solid / n < 0.8 && foot >= 4 && reach > (v === 0 ? 0.86 : 0.55), `${kind} ${v}: ${(100 * solid / n).toFixed(0)}% solid, ${foot} texels at the foot, ${(100 * reach).toFixed(0)}% of the height`);
      const row = sh.row * TREE_CELL, col = v * TREE_CELL;
      let outside = 0;
      for (let y = row; y < row + TREE_CELL; y += 3) for (let x = col; x < col + TREE_CELL; x += 3) if ((x < x0 - 1 || x > x1 || y < y0 - 6) && tex.data[(y * TW + x) * 4 + 3]) outside++;
      assert(outside === 0, `${kind} ${v}: ${outside} texels drawn outside its part of the picture`);
    }
  }
  assert(seen.size === TREE_KINDS.length * TREE_VARIANTS, 'two looks share a picture');
  // the drawings of one kind differ from each other
  for (const kind of TREE_KINDS) {
    const c0 = treeCell(kind, 0), c1 = treeCell(kind, 1), tex = texes[c0.atlas], TH = tex.h;
    let diff = 0, all = 0;
    for (let j = 16; j < Math.floor((c0.v1 - c0.v0) * TH) - 8; j += 8) for (let i = 8; i < Math.floor((c0.u1 - c0.u0) * TW); i += 8) {
      const A = (Math.floor(c0.v0 * TH) + j) * TW + Math.floor(c0.u0 * TW) + i, B = (Math.floor(c1.v0 * TH) + j) * TW + Math.floor(c1.u0 * TW) + i;
      all++; if (tex.data[A * 4 + 3] !== tex.data[B * 4 + 3] || Math.abs(tex.data[A * 4 + 1] - tex.data[B * 4 + 1]) > 12) diff++;
    }
    assert(diff / all > 0.15, `${kind}: drawings 0 and 1 differ in only ${(100 * diff / all).toFixed(0)}% of places`);
  }

  // every tree is two crossed planes, or three when it is not far from the track; near the road there is a trunk to hit, far away not
  const tris = s => s.meshes.filter(m => /^trees/.test(m.name)).reduce((t, m) => t + m.idx.length / 3, 0);
  assert(tris(a.s) > ca * 8 && tris(a.s) < ca * 12 && tris(a.s) % 4 === 0, `${tris(a.s)} triangles for ${ca} trees`);
  assert(a.s.meshes.filter(m => /^trees/.test(m.name)).every(m => m.mat === 'tree' && !m.physical && m.pos.length / 3 <= 65535), 'tree meshes');
  const bare = buildScene(sampleProject(), deriveTrack(sampleProject()), { maxTerrainVerts: 4000 });
  const hit = s => s.meshes.filter(m => /^1WALL_scenery_hit/.test(m.name)).reduce((t, m) => t + m.idx.length / 3, 0);
  assert(hit(a.s) > hit(bare) && hit(a.s) < ca * 12 * 0.6, `things to hit: ${hit(a.s)} triangles for ${ca} trees`);

  // too many: every area is thinned alike, none is left bare, and the user is told
  const big = build([wood(100, 'conifer'), { kind: 'trees', points: [{ x: 500, z: 0 }, { x: 700, z: 0 }, { x: 700, z: 200 }, { x: 500, z: 200 }], density: 100, tree: 'birch', height: 8 }]);
  const cc = count(big.s), far = spots(big.s);
  assert(cc <= MAX_TREES && cc > MAX_TREES * 0.7 && big.s.warnings.some(w => /thinned/.test(w)), `${cc} trees, warnings ${JSON.stringify(big.s.warnings)}`);
  assert(far.filter(q => q[1] > 200).length > 2000 && far.filter(q => q[1] < -180).length > 2000 && big.s.overlay.trees.birch.length / 3 > 300, 'thinned evenly');
  assert(!a.s.warnings.some(w => /thinned/.test(w)), 'no warning below the limit');
  return `${ca} trees at density 30 (${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')}), ${cb} at 60; never nearer the road than ${closest.toFixed(1)} m`;
});

await test('racing line: goes through points placed by hand, and is automatic without', () => {
  const p0 = sampleProject(), D0 = deriveTrack(p0), auto = racingLine(D0), P = D0.path, n = P.n;
  assert(racingLine(D0) === auto && auto.pins.length === 0, 'worked out once per track');
  const spot = (s, d) => { const q = pathAt(P, s); return { x: q.x + q.nx * d, z: q.z + q.nz * d }; };
  const at = s => Math.round(s / P.ds) % n;

  // one point: the line passes through it, stays smooth, and is unchanged far away
  const want = -auto.off[at(440)] * 0.8;             // well away from where the line would be
  const p1 = sampleProject(); p1.line.pins.push(spot(440, want));
  const D1 = deriveTrack(p1), l1 = racingLine(D1);
  near(l1.off[at(440)], want, 0.2, 'offset at the placed point');
  near(l1.pins[0].s, 440, 0.5, 'where the point is on the lap'); near(l1.pins[0].d, want, 0.01, 'and across the road');
  let jump = 0, moved = 0, over = 0;
  for (let i = 0; i < n; i++) {
    jump = Math.max(jump, Math.abs(l1.off[(i + 1) % n] - l1.off[i]));
    over = Math.max(over, Math.abs(l1.off[i]) - (D1.half[i] - LINE_EDGE_CLEAR));
    const away = Math.min(Math.abs(i * P.ds - 440), D1.length - Math.abs(i * P.ds - 440));
    if (away > 400) moved = Math.max(moved, Math.abs(l1.off[i] - auto.off[i]));
  }
  assert(jump < 0.45, `the line steps ${jump.toFixed(2)} m sideways between samples`);
  assert(over < 1e-6, `the line comes ${over.toFixed(2)} m too near the edge`);
  assert(moved < 0.5, `the line moved ${moved.toFixed(2)} m far from the point`);
  assert(Math.abs(l1.off[at(440)] - auto.off[at(440)]) > 1, 'the point changed nothing');

  // a point off the road is brought back inside; two points both hold
  const p2 = sampleProject(); p2.line.pins.push(spot(440, 40), spot(900, -1.5));
  const D2 = deriveTrack(p2), l2 = racingLine(D2);
  near(l2.off[at(440)], D2.half[at(440)] - LINE_EDGE_CLEAR, 0.05, 'a point off the road');
  near(l2.off[at(900)], -1.5, 0.2, 'the second point');

  // the gap kept to the edge is a setting
  const p3 = sampleProject(); p3.line.clear = 3;
  const D3 = deriveTrack(p3), l3 = racingLine(D3);
  let widest = 0; for (let i = 0; i < n; i++) widest = Math.max(widest, Math.abs(l3.off[i]) - (D3.half[i] - 3));
  assert(widest < 1e-6 && Math.max(...auto.off.map(Math.abs)) > Math.max(...l3.off.map(Math.abs)) + 1, 'edge clearance of 3 m');

  // what a car does on it
  const info = lineInfo(D1), base = lineInfo(D0);
  assert(info === lineInfo(D1) && info.lapTime > 20 && info.lapTime < 120 && info.top <= 80 && info.slowest > 5 && info.slowest < info.top, JSON.stringify({ lap: info.lapTime, top: info.top, slowest: info.slowest }));
  assert(info.lapTime >= base.lapTime - 0.05, `a line bent away from the best one laps quicker: ${info.lapTime.toFixed(2)} against ${base.lapTime.toFixed(2)} s`);

  // the rubber follows the line that was set
  const groove = s => s.meshes.find(m => m.name === 'groove');
  const ga = groove(buildScene(p0, D0, { maxTerrainVerts: 2000 })), gb = groove(buildScene(p1, D1, { maxTerrainVerts: 2000 }));
  let shift = 0; for (let v = 0; v < Math.min(ga.pos.length, gb.pos.length); v += 3) shift = Math.max(shift, Math.hypot(ga.pos[v] - gb.pos[v], ga.pos[v + 2] - gb.pos[v + 2]));
  assert(shift > 1, `the rubber moved ${shift.toFixed(2)} m`);

  // saved, loaded, scaled with the layout, and tidied
  const q = parseProject(serialize(p2));
  assert(q.line.pins.length === 2 && q.line.pins.every((pin, k) => Math.hypot(pin.x - p2.line.pins[k].x, pin.z - p2.line.pins[k].z) < 1e-3) && q.line.ai === true && q.line.show === false && q.line.clear === 1.3, `line ${JSON.stringify(q.line)}`);
  const sc = sampleProject(); sc.line.pins.push({ x: 10, z: -20 }); scaleLayout(sc, 2, 0, 0);
  assert(sc.line.pins[0].x === 20 && sc.line.pins[0].z === -40, 'points scale with the layout');
  const junk = normalize({ line: { pins: [{ x: 1, z: 2 }, { x: 'a', z: 0 }, 7], clear: 99, ai: false, show: 1 } });
  assert(junk.line.pins.length === 1 && junk.line.clear === 5 && junk.line.ai === false && junk.line.show === true, `tidied ${JSON.stringify(junk.line)}`);
  assert(normalize({}).line.ai === true && normalize({}).line.pins.length === 0, 'a file without a line gets the automatic one, written as AI');
  const open = sampleProject(); open.track.closed = false;
  assert(racingLine(deriveTrack(open)) === null && lineInfo(deriveTrack(open)) === null, 'an open track has no line');
  return `through a point ${want.toFixed(1)} m off the centre (automatic: ${auto.off[at(440)].toFixed(1)} m); lap ${base.lapTime.toFixed(1)} s automatic, ${info.lapTime.toFixed(1)} s bent`;
});

await test('ai: fast_lane.ai and pit_lane.ai are laid out as Kunos writes them', async () => {
  const p = sampleProject(); p.line.pins.push({ x: 235, z: -105.4 });
  const D = deriveTrack(p), scene = buildScene(p, D, { maxTerrainVerts: 2000 }), P = D.path, L = D.length;
  const by = Object.fromEntries((await buildAcFiles(p, D, scene)).files.map(f => [f.path, f.data]));
  const fast = readAi(by['ai/fast_lane.ai']), pit = readAi(by['ai/pit_lane.ai']);
  const n = fast.points.length;
  assert(fast.version === 7 && fast.lapTime === 0 && fast.samples === 0 && fast.bytesLeft === 0 && n === P.n && fast.extras.length === n, `fast lane: version ${fast.version}, ${n} points, ${fast.bytesLeft} bytes left`);
  assert(by['ai/fast_lane.ai'].length === 16 + n * 20 + 4 + n * 72 + 4 + 36 + fast.grid.nx * (4 + fast.grid.nz * 44), 'size of the file');

  // points: numbered, the first on the start line, each further round, all on the road at its height, the loop left open
  const first = projectToPath(P, fast.points[0].x, fast.points[0].z);
  const ahead = ((first.s - D.startS) % L + L) % L;
  assert(ahead < P.ds + 1e-6, `the first point is ${ahead.toFixed(2)} m past the start line`);
  const line = lineInfo(D).line;
  let worstY = 0, worstEdge = -Infinity, worstLine = 0;
  fast.points.forEach((q, k) => {
    assert(q.id === k, `point ${k} is numbered ${q.id}`);
    if (k) assert(q.length > fast.points[k - 1].length, `distance does not grow at ${k}`);
    const pr = projectToPath(P, q.x, q.z), i = Math.round(pr.s / P.ds) % P.n;
    worstEdge = Math.max(worstEdge, Math.abs(pr.d) - sampleAt(P, D.half, pr.s));
    worstLine = Math.max(worstLine, Math.abs(pr.d - line.off[i]));
    worstY = Math.max(worstY, Math.abs(q.y - (D.Y[i] + line.off[i] * D.tanB[i])));
  });
  assert(fast.points[0].length === 0 && worstEdge < -1.2 && worstLine < 0.02 && worstY < 0.01, `on the road by ${(-worstEdge).toFixed(2)} m, ${worstLine.toFixed(3)} m off the line, ${worstY.toFixed(3)} m off its height`);
  const gap = Math.hypot(fast.points[0].x - fast.points[n - 1].x, fast.points[0].z - fast.points[n - 1].z);
  assert(gap > 0.5 && gap < 2.5 && fast.points[n - 1].length > L * 0.9 && fast.points[n - 1].length < L * 1.05, `closing gap ${gap.toFixed(2)} m, length ${fast.points[n - 1].length.toFixed(0)} of ${L.toFixed(0)} m`);
  // the placed point is on it
  let nearPin = Infinity; for (const q of fast.points) nearPin = Math.min(nearPin, Math.hypot(q.x - 235, q.z + 105.4));
  assert(nearPin < 1, `the line misses the placed point by ${nearPin.toFixed(2)} m`);

  // the second list, value by value, by the rules read out of Kunos' own files
  let lefts = 0, both = 0, braking = 0, flat = 0, turnOK = 0, turns = 0;
  fast.extras.forEach((e, k) => {
    const q = fast.points[k], a = fast.points[(k - 1 + n) % n], b = fast.points[(k + 1) % n];
    const dx = q.x - a.x, dy = q.y - a.y, dz = q.z - a.z, step = Math.hypot(dx, dy, dz);
    near(e.length, step, 1e-3, `step at ${k}`);
    near(Math.hypot(...e.forward), 1, 1e-4, `forward at ${k}`); near(e.forward[0], dx / step, 1e-3, `forward x at ${k}`); near(e.forward[2], dz / step, 1e-3, `forward z at ${k}`);
    near(e.grade, e.forward[1], 1e-6, `grade at ${k}`);
    near(Math.hypot(...e.normal), 1, 1e-4, `normal at ${k}`); assert(e.normal[1] > 0.95, `normal at ${k} leans: ${e.normal}`);
    assert(Math.abs(e.normal[0] * e.forward[0] + e.normal[1] * e.forward[1] + e.normal[2] * e.forward[2]) < 0.02, `normal at ${k} is not square to the road`);
    assert(e.direction === 1 || e.direction === -1, `direction ${e.direction}`);
    const cross = dz * (b.x - q.x) - dx * (b.z - q.z);
    if (Math.abs(cross) > 0.02) { turns++; if (Math.sign(cross) === e.direction) turnOK++; }
    assert(Math.sign(e.latG) === e.direction || e.latG === 0, `lateral g ${e.latG} against direction ${e.direction} at ${k}`);
    near(e.camber, e.direction * (e.normal[0] * e.forward[2] - e.normal[2] * e.forward[0]), 1e-5, `camber at ${k}`);
    assert(e.radius > 5 && e.speed > 5 && e.speed <= 80.01 && Math.abs(e.latG) <= 3, `radius ${e.radius}, speed ${e.speed}, lateral g ${e.latG} at ${k}`);
    if (e.radius < 500) near(Math.abs(e.latG), e.speed * e.speed / e.radius / 9.81, 0.02, `lateral g for ${e.speed.toFixed(1)} m/s round ${e.radius.toFixed(0)} m`);
    assert(e.gas >= 0 && e.gas <= 1 && e.brake >= 0 && e.brake <= 1, `pedals ${e.gas}, ${e.brake}`);
    if (e.gas > 0 && e.brake > 0) both++;
    if (e.brake > 0.3) braking++; if (e.gas > 0.9) flat++;
    const pr = projectToPath(P, q.x, q.z), i = Math.round(pr.s / P.ds) % P.n;
    near(e.sideL + e.sideR, 2 * D.half[i] / D.cosB[i], 0.02, `edge distances at ${k}`);
    near(e.sideL, (D.half[i] - line.off[i]) / D.cosB[i], 0.02, `left edge at ${k}`);
    assert(e.tag === 0, 'tag');
    if (e.direction > 0) lefts++;
  });
  assert(turns > 200 && turnOK === turns, `${turnOK} of ${turns} turns say which way they go`);
  assert(both === 0 && braking > 10 && flat > 50, `${both} points with both pedals, ${braking} braking, ${flat} flat out`);
  assert(D.clockwise && lefts < n / 2 && lefts > 20, `${lefts} of ${n} points turn left on a clockwise track`);
  // the car slows for corners: slower where the radius is small
  const tight = fast.extras.filter(e => e.radius < 90), open = fast.extras.filter(e => e.radius > 600);
  assert(tight.length && open.length && Math.max(...tight.map(e => e.speed)) < Math.max(...open.map(e => e.speed)), 'corners are not slower than straights');

  // the grid that ends the file
  const g = fast.grid;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const q of fast.points) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
  near(g.min[0], x0 - 350, 1e-3, 'grid min x'); near(g.max[0], x1 + 350, 1e-3, 'grid max x'); near(g.min[2], z0 - 350, 1e-3, 'grid min z'); near(g.max[2], z1 + 350, 1e-3, 'grid max z');
  assert(g.min[1] === 0 && g.max[1] === 0 && g.neighbours === 10 && g.cell === 10, 'grid settings');
  assert(g.nx === Math.floor((g.max[0] - g.min[0]) / 10) && g.nz === Math.floor((g.max[2] - g.min[2]) / 10) && g.cells.length === g.nx * g.nz, `grid ${g.nx} x ${g.nz}, ${g.cells.length} cells`);
  for (const [ix, iz] of [[0, 0], [g.nx - 1, g.nz - 1], [g.nx >> 1, g.nz >> 1], [40, 60], [90, 35], [Math.floor((0 - g.min[0]) / 10), Math.floor((-120 - g.min[2]) / 10)]]) {
    const cx = g.min[0] + (ix + 0.5) * 10, cz = g.min[2] + (iz + 0.5) * 10, ids = g.cells[ix * g.nz + iz];
    const order = fast.points.map((q, k) => [Math.hypot(q.x - cx, q.z - cz), k]).sort((u, v) => u[0] - v[0]).slice(0, 10);
    assert(ids.length === 10, `cell ${ix},${iz} lists ${ids.length} points`);
    ids.forEach((id, j) => near(Math.hypot(fast.points[id].x - cx, fast.points[id].z - cz), order[j][0], 1e-3, `cell ${ix},${iz}: its ${j + 1}th nearest point`));
  }

  // the pit lane file: on the track, across, through the lane, and back; no grid; Kunos' speeds
  const m = pit.points.length, pp = D.pit.path;
  assert(pit.version === 7 && pit.bytesLeft === 0 && pit.grid === null && pit.extras.length === m && by['ai/pit_lane.ai'].length === 16 + m * 92 + 8, `pit lane: ${m} points, ${pit.bytesLeft} bytes left`);
  let inLane = 0, onRoad = 0, biggest = 0, lift = 0, smallest = Infinity;
  pit.points.forEach((q, k) => {
    assert(q.id === k, 'numbering');
    if (k) { const a = pit.points[k - 1], step = Math.hypot(q.x - a.x, q.z - a.z); smallest = Math.min(smallest, step); biggest = Math.max(biggest, step); lift = Math.max(lift, Math.abs(q.y - a.y)); near(q.length - a.length, Math.hypot(step, q.y - a.y), 2e-3, `distance at ${k}`); }
    if (projectToPath(pp, q.x, q.z).dist < 0.02) inLane++;
    const pr = projectToPath(P, q.x, q.z); if (Math.abs(pr.d) < sampleAt(P, D.half, pr.s)) onRoad++;
  });
  assert(biggest < 2.6 && smallest > 0.6 && lift < 0.25, `steps from ${smallest.toFixed(2)} to ${biggest.toFixed(2)} m, biggest change of height ${lift.toFixed(2)} m`);
  assert(inLane >= pp.n - 20 && onRoad > 80, `${inLane} points in the lane of ${pp.n}, ${onRoad} on the track`);
  assert(Math.max(...pit.extras.map(e => Math.abs(e.latG))) < 1.2, `the pit lane line has a kink: ${Math.max(...pit.extras.map(e => Math.abs(e.latG))).toFixed(2)} g`);
  const end = k => { const q = pit.points[k], pr = projectToPath(P, q.x, q.z); return Math.abs(pr.d - sampleAt(P, line.off, pr.s)); };
  assert(end(0) < 0.3 && end(m - 1) < 0.3, `the ends are ${end(0).toFixed(2)} and ${end(m - 1).toFixed(2)} m off the racing line`);
  assert(pit.points[m - 1].length > pp.length + 100, 'it reaches well beyond the lane itself');
  for (const e of pit.extras) {
    assert(e.speed >= 9 && e.speed <= 18.5 && e.direction === 1 && e.brake === 0 && e.radius === 0 && e.sideL === 0 && e.camber === 0 && e.normal.every(v => v === 0) && e.forward.every(v => v === 0) && e.length === 0, `pit lane values ${JSON.stringify(e)}`);
  }
  // heights are the paving's own
  const hs = heightSampler(scene, /^1(ROAD|PITLANE)/);
  let offGround = 0; for (const q of pit.points) { const h = hs(q.x, q.z); if (h != null) offGround = Math.max(offGround, Math.abs(h - q.y)); }
  assert(offGround < 1e-3, `a pit lane point is ${offGround.toFixed(3)} m off the paving`);
  let offRoad = 0; for (const q of fast.points) { const h = hs(q.x, q.z); assert(h != null, 'a point of the line is not over the road'); offRoad = Math.max(offRoad, Math.abs(h - q.y)); }
  assert(offRoad < 0.03, `a point of the line is ${offRoad.toFixed(3)} m off the road surface`);

  // written and read back unchanged
  const again = readAi(writeAi({ points: fast.points, extras: fast.extras, grid: buildGrid(fast.points) }));
  assert(JSON.stringify(again.points) === JSON.stringify(fast.points) && JSON.stringify(again.extras) === JSON.stringify(fast.extras) && again.grid.nx === g.nx && again.grid.nz === g.nz, 'round trip');
  const pitAgain = writeAi({ points: pit.points, extras: pit.extras }), pitBytes = by['ai/pit_lane.ai'];
  assert(pitAgain.length === pitBytes.length && pitAgain.every((v, k) => v === pitBytes[k]), 'the pit lane file, read and written again, is the same bytes');

  // switched off: the empty placeholders; without a pit lane: only the racing line
  const off = sampleProject(); off.line.ai = false;
  const Do = deriveTrack(off), fo = Object.fromEntries((await buildAcFiles(off, Do, buildScene(off, Do, { maxTerrainVerts: 2000 }))).files.map(f => [f.path, f.data]));
  assert(fo['ai/fast_lane.ai'].length === 12 && fo['ai/fast_lane.ai'][0] === 3 && fo['ai/pit_lane.ai'].length === 12 && fo['ai/pit_lane.ai'][0] === 3, 'placeholders when switched off');
  const np = sampleProject(); np.pit.enabled = false;
  const Dn = deriveTrack(np), fn = Object.fromEntries((await buildAcFiles(np, Dn, buildScene(np, Dn, { maxTerrainVerts: 2000 }))).files.map(f => [f.path, f.data]));
  assert(readAi(fn['ai/fast_lane.ai']).points.length === Dn.path.n && fn['ai/pit_lane.ai'].length === 12, 'no pit lane');
  // an anticlockwise track turns left more than right
  const rev = sampleProject(); rev.track.nodes.reverse(); rev.pit.enabled = false; rev.pit.nodes = [];
  const Dr = deriveTrack(rev), lr = fastLane(Dr);
  assert(!Dr.clockwise && lr.extras.filter(e => e.direction > 0).length > lr.extras.length / 2, 'anticlockwise');
  assert(pitLane(Dr, null) === null, 'no pit lane, no pit line');
  return `${n} points ${fast.extras[1].length.toFixed(2)} m apart, ${Math.round(Math.min(...fast.extras.map(e => e.speed)) * 3.6)} to ${Math.round(Math.max(...fast.extras.map(e => e.speed)) * 3.6)} km/h, grid ${g.nx} x ${g.nz}; pit lane ${m} points over ${pit.points[m - 1].length.toFixed(0)} m; ${(by['ai/fast_lane.ai'].length / 1024).toFixed(0)} kB`;
});

// ------------------------------------------------------------------------------------------------ layouts

/** The example circuit with a second, shorter layout that cuts across the infield. */
function twoLayouts() {
  const p = sampleProject();
  p.layouts.push(copyLayout(p, 0, 'Short'));
  const nodes = p.layouts[1].track.nodes;
  nodes.splice(2, 4, { ...nodes[2], x: 120, z: 0 });        // (200,-120) (300,-60) (300,60) (200,130) give way to one node in the infield
  return p;
}

await test('layouts: each has its own track, start, pit lane and racing line; an older file becomes one layout', () => {
  const p = sampleProject();
  assert(p.layouts.length === 1 && p.layout === 0 && p.layouts[0].name === 'Main' && p.track === p.layouts[0].track && p.pit === p.layouts[0].pit && p.start === p.layouts[0].start && p.line === p.layouts[0].line, 'one layout to begin with');
  const saved = JSON.parse(serialize(p));
  assert(!('track' in saved) && !('pit' in saved) && !('start' in saved) && !('line' in saved) && saved.layouts.length === 1 && saved.layouts[0].track.nodes.length === p.track.nodes.length, 'the file holds the track once, under layouts');
  // a file from before there were layouts
  const L = saved.layouts[0], old = { ...saved, version: 4, track: L.track, start: L.start, pit: L.pit, line: L.line };
  delete old.layouts; delete old.layout;
  const o = parseProject(JSON.stringify(old));
  assert(o.version === 7 && o.layouts.length === 1 && o.layout === 0 && o.layouts[0].name === 'Main', 'an older file');
  assert(JSON.stringify(o.layouts[0]) === JSON.stringify(parseProject(serialize(p)).layouts[0]) && o.track.nodes.length === p.track.nodes.length && o.pit.enabled, 'an older file keeps its track, start, pit lane and line');

  // a second layout is separate from the first; what is not a layout's is shared
  p.layouts.push(copyLayout(p, 0, 'Short'));
  assert(p.layouts[1].name === 'Short' && p.layouts[1].track !== p.layouts[0].track && JSON.stringify(p.layouts[1].track) === JSON.stringify(p.layouts[0].track), 'a copy');
  p.layout = 1;
  assert(p.track === p.layouts[1].track && p.pit === p.layouts[1].pit, 'the layout being worked on');
  p.track.nodes[2].x += 40; p.pit.boxes = 6; p.line.clear = 2; p.start.slots = 8;
  assert(p.layouts[0].track.nodes[2].x === p.track.nodes[2].x - 40 && p.layouts[0].pit.boxes !== 6 && p.layouts[0].line.clear !== 2 && p.layouts[0].start.slots !== 8, 'a change to one layout reached the other');
  p.pit = { ...p.pit, width: 6 };
  assert(p.layouts[1].pit.width === 6 && p.layouts[0].pit.width !== 6, 'replacing a part');
  const v = layoutView(p, 0);
  assert(v.track === p.layouts[0].track && v.line === p.layouts[0].line && v.items === p.items && v.areas === p.areas && v.layouts === p.layouts && v.layout === 0 && p.layout === 1, 'a view of another layout');
  const q = parseProject(serialize(p));
  assert(q.layouts.length === 2 && q.layout === 1 && q.layouts[1].name === 'Short' && q.track.nodes[2].x === p.track.nodes[2].x && q.pit.width === 6 && q.layouts[0].pit.width !== 6, 'two layouts saved and loaded');
  assert(JSON.stringify(q) === JSON.stringify(parseProject(serialize(q))), 'saved twice');
  // limits
  const many = JSON.parse(serialize(p)); many.layout = 40; for (let k = 0; k < 12; k++) many.layouts.push({ name: `L${k}` });
  const m = parseProject(JSON.stringify(many));
  assert(m.layouts.length === MAX_LAYOUTS && m.layout === MAX_LAYOUTS - 1 && m.layouts[5].track.nodes.length === 0 && m.layouts[5].name === 'L3', `${m.layouts.length} layouts, working on ${m.layout}`);
  // folder names
  const names = { layouts: ['Main', 'Grand Prix Circuit Long Name', 'main', 'UI', '', 'Côte Sud!', 'data'].map(name => ({ name })) };      // too long, the same twice, names the game uses itself, none, accents
  assert(layoutSlugs(names).join() === 'main,grand_prix_circu,main_2,layout_4,layout_5,cote_sud,layout_7', layoutSlugs(names).join());
  // scaling moves every layout, and the heights of all of them about the lowest node of any
  const s = twoLayouts(); s.roads.push({ surface: 'tarmac', width: 5, smooth: true, points: [{ x: 10, z: 20 }, { x: 30, z: 40 }] });
  s.layouts[1].track.nodes[2].elevation = -4;
  const b0 = s.layouts[0].track.nodes[4], b1 = s.layouts[1].track.nodes[2], e0 = b0.elevation, x0 = b0.x;
  scaleHeights(s, 2);
  near(b1.elevation, -4, 1e-9, 'the lowest node stays'); near(b0.elevation, -4 + (e0 + 4) * 2, 1e-9, 'a node of the other layout'); assert(s.layouts[0].track.heightScale === 2 && s.layouts[1].track.heightScale === 2, 'height scale');
  scaleLayout(s, 2, 0, 0);
  assert(b0.x === x0 * 2 && b1.x === 240 && s.roads[0].points[1].x === 60 && s.roads[0].width === 5, 'layout scaled');
  return `${m.layouts.length} layouts at most`;
});

await test('layouts: the others lie on the ground as tarmac, and each is exported as a track of its own', async () => {
  const p = twoLayouts();
  const D0 = deriveTrack(layoutView(p, 0)), D1 = deriveTrack(layoutView(p, 1)), alone = deriveTrack(sampleProject());
  assert(D0.ok && D0.closed && D1.ok && D1.closed, 'both layouts are loops');
  near(D0.length, alone.length, 1e-6, 'the main layout'); assert(D1.length < D0.length - 150, `the short layout is ${D1.length.toFixed(0)} m`);
  const others = otherLayouts(layoutView(p, 0));
  assert(others.length === 1 && others[0].index === 1 && others[0].name === 'Short' && Math.abs(others[0].D.length - D1.length) < 1e-6, 'the other layout');
  assert(otherLayouts(sampleProject()).length === 0, 'no other layouts');
  // seen from the main layout, the short cut is tarmac that is not the track; and the other way round
  const s0 = buildScene(layoutView(p, 0), D0, { maxTerrainVerts: 4000 }), s1 = buildScene(layoutView(p, 1), D1, { maxTerrainVerts: 4000 });
  checkMeshes(s0); checkMeshes(s1);
  const nearest = (P, x, z) => { let b = null, bd = Infinity; for (let k = 0; k < P.n; k++) { const dd = Math.hypot(P.x[k] - x, P.z[k] - z); if (dd < bd) { bd = dd; b = [P.x[k], P.z[k]]; } } return b; };
  const far = nearest(D0.path, 300, 0), on = nearest(D1.path, 120, 0);            // a place only the main layout passes, and one only the short one does
  assert(Math.hypot(on[0] - 120, on[1]) < 2 && Math.hypot(far[0] - 300, far[1]) < 25, 'where the layouts differ');
  for (const [s, mine, theirs, what] of [[s0, far, on, 'main'], [s1, on, far, 'short']]) {
    assert(heightOver(s, /^1ROAD_main/, mine[0], mine[1]) != null, `${what}: no road under its own line`);
    const yo = heightOver(s, /^1RUNOFF_road/, theirs[0], theirs[1]), g = heightOver(s, /^1GRASS/, theirs[0], theirs[1]);
    assert(yo != null && heightOver(s, /^1ROAD_main/, theirs[0], theirs[1]) == null, `${what}: the other layout's road is ${yo == null ? 'missing' : 'part of the track'}`);
    assert(g == null || yo > g, `${what}: grass ${g} over the other layout's road at ${yo}`);
    assert(s.meshes.filter(m => /^1RUNOFF_road/.test(m.name)).every(m => m.mat === 'asphalt' && m.physical), `${what}: its mesh`);
  }
  assert(!buildScene(sampleProject(), alone, { maxTerrainVerts: 4000 }).meshes.some(m => /^1RUNOFF_road/.test(m.name)), 'one layout has no such tarmac');

  // one layout: the folder is as it always was
  const one = await buildAcExport(sampleProject(), { maxTerrainVerts: 2000 });
  const Ds = deriveTrack(sampleProject()), same = await buildAcFiles(sampleProject(), Ds, buildScene(sampleProject(), Ds, { maxTerrainVerts: 2000 }));
  assert(one.files.map(f => f.path).join() === same.files.map(f => f.path).join() && one.layouts.length === 1 && one.layouts[0].slug === '' && one.layouts[0].model === same.model, 'one layout');
  assert(JSON.parse(one.files.find(f => f.path === MARKER_FILE).data).layouts.length === 0, 'marker of one layout');
  // two: Kunos' structure for a track with layouts
  const seen = [];
  const ex = await buildAcExport(p, { maxTerrainVerts: 2000, onLayout: (i, n, name) => seen.push(`${i}/${n} ${name}`) });
  const by = Object.fromEntries(ex.files.map(f => [f.path, f.data]));
  assert(seen.join() === '0/2 Main,1/2 Short' && ex.slug === 'example_circuit' && ex.layouts.map(l => l.slug).join() === 'main,short', `layouts ${ex.layouts.map(l => l.slug)}; ${seen}`);
  for (const gone of ['models.ini', 'map.png', 'ui/ui_track.json', 'ui/preview.png', 'data/surfaces.ini', 'ai/fast_lane.ai']) assert(!(gone in by), `${gone} written for a track with layouts`);
  for (const l of ex.layouts) {
    assert(new RegExp(`^example_circuit_${l.slug}_[0-9a-f]{8}\\.kn5$`).test(l.model) && by[l.model], `model ${l.model}`);
    const kn = readKn5(by[l.model]);
    assert(kn.root === l.model.replace(/\.kn5$/, '') && kn.bytesLeft === 0, `${l.model}: root ${kn.root}, ${kn.bytesLeft} bytes left`);
    const ini = by[`models_${l.slug}.ini`];
    assert(ini && ini.includes(`FILE=${l.model}\r\n`) && (ini.match(/FILE=/g) || []).length === 1, `models_${l.slug}.ini`);
    for (const want of ['map.png', 'data/map.ini', 'data/surfaces.ini', 'data/lighting.ini', 'data/crew.ini', 'data/cameras.ini', 'ai/fast_lane.ai', 'ai/pit_lane.ai']) assert(by[`${l.slug}/${want}`], `${l.slug}/${want} is missing`);
    for (const want of ['ui_track.json', 'preview.png', 'outline.png']) assert(by[`ui/${l.slug}/${want}`], `ui/${l.slug}/${want} is missing`);
    assert(by[`${l.slug}/data/surfaces.ini`].includes('KEY=DIRT'), 'surfaces.ini: gravel road');
  }
  assert(ex.layouts[0].model !== ex.layouts[1].model, 'two layouts share a model');
  const ui = l => JSON.parse(by[`ui/${l}/ui_track.json`]);
  assert(ui('main').name === 'Example Circuit - Main' && ui('short').name === 'Example Circuit - Short', `names ${ui('main').name}, ${ui('short').name}`);
  assert(parseFloat(ui('short').length) < parseFloat(ui('main').length) - 150, `lengths ${ui('main').length}, ${ui('short').length}`);
  const fm = readAi(by['main/ai/fast_lane.ai']), fs = readAi(by['short/ai/fast_lane.ai']);
  assert(fm.points.length === D0.path.n && fs.points.length === D1.path.n && fs.bytesLeft === 0, `AI lines of ${fm.points.length} and ${fs.points.length} points`);
  // shared: one config for the patch, and the marker, which lists everything written so the next export can clear it
  const mark = JSON.parse(by[MARKER_FILE]);
  assert(by['extension/ext_config.ini'] && mark.layouts.join() === 'main,short' && mark.models.join() === ex.layouts.map(l => l.model).join() && mark.model === ex.layouts[0].model, 'marker');
  assert(mark.files.length === ex.files.length && ex.files.every(f => mark.files.includes(f.path)) && new Set(mark.files).size === mark.files.length, 'the marker lists every file');
  assert(ex.files.length < 400 && ex.files.every(f => !/^[\\/]|\.\.|\\/.test(f.path)), 'paths');
  // a layout that is not a loop stops the export, and says which
  const open = twoLayouts(); open.layouts[1].track.closed = false;
  let said = ''; try { await buildAcExport(open, { maxTerrainVerts: 2000 }); } catch (e) { said = e.message; }
  assert(/Short/.test(said), `open layout: ${said}`);
  return `${ex.files.length} files for two layouts; short ${D1.length.toFixed(0)} m, main ${D0.length.toFixed(0)} m`;
});

// -------------------------------------------------------------------------------------------- service roads

await test('service roads: laid on the ground beside the track, not part of it, and the barriers open for them', () => {
  const p = sampleProject();
  const before = buildScene(p, deriveTrack(p), { maxTerrainVerts: 4000 });
  p.roads.push({ surface: 'tarmac', width: 5, smooth: true, points: [{ x: 0, z: -124 }, { x: 0, z: -200 }, { x: 120, z: -210 }] });   // from the edge of the track out through the barrier, and round a bend
  p.roads.push({ surface: 'concrete', width: 6, smooth: false, points: [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 30 }] });
  p.roads.push({ surface: 'gravel', width: 4, smooth: true, points: [{ x: -80, z: 20 }, { x: -40, z: 40 }] });
  const q = parseProject(serialize(p));
  assert(q.roads.length === 3 && q.roads[1].surface === 'concrete' && q.roads[1].smooth === false && q.roads[2].width === 4 && q.roads[0].points.length === 3, 'saved and loaded');
  const odd = parseProject(JSON.stringify({ format: 'ac-track-builder', version: 5, roads: [{ surface: 'ice', width: 400, points: [{ x: 0, z: 0 }, { x: 5, z: 5 }] }, { points: [{ x: 1, z: 1 }] }, null] })).roads;
  assert(odd.length === 1 && odd[0].surface === 'tarmac' && odd[0].width === 30 && odd[0].smooth === true, `limits ${JSON.stringify(odd)}`);
  // pieces: four corners each, as wide as the road
  const pieces = serviceAreas(p);
  assert(pieces.length > 40 && pieces.every(a => a.piece && a.points.length === 4 && ['road', 'concrete', 'dirt'].includes(a.kind)), `${pieces.length} pieces`);
  const first = pieces.find(a => a.kind === 'concrete');
  near(Math.hypot(first.points[0].x - first.points[3].x, first.points[0].z - first.points[3].z), 6, 0.01, 'width of the concrete road');
  near(serviceAreas(p, 2).find(a => a.kind === 'concrete').points[0].z - serviceAreas(p, 2).find(a => a.kind === 'concrete').points[3].z, first.points[0].z - first.points[3].z > 0 ? 8 : -8, 0.01, 'widened');

  const D = deriveTrack(p), s = buildScene(p, D, { maxTerrainVerts: 4000 });
  checkMeshes(s);
  for (const [re, mat] of [[/^1RUNOFF_road/, 'asphalt'], [/^1RUNOFF_concrete/, 'concrete'], [/^1DIRT_road/, 'gravel']]) {
    const ms = s.meshes.filter(m => re.test(m.name));
    assert(ms.length && ms.every(m => m.mat === mat && m.physical && !m.collision), `${re}: ${ms.length} meshes`);
  }
  // on the ground, above the grass, as wide as asked and no wider (the bend of the first is found from its line)
  const bendLine = roadLine(p.roads[0]), bi = Math.round(bendLine.length * 0.7), bp = bendLine[bi], bq = bendLine[bi + 1], bl = Math.hypot(bq.x - bp.x, bq.z - bp.z);
  const beside = [bp.x - (bq.z - bp.z) / bl * 3.4, bp.z + (bq.x - bp.x) / bl * 3.4];
  assert(bendLine.length > 50 && Math.abs(bendLine[Math.round(bendLine.length * 0.35)].x) > 0.5, 'a smooth road bends');
  for (const [re, x, z, out] of [[/^1RUNOFF_concrete/, 20, 0, [20, 3.6]], [/^1RUNOFF_concrete/, 40, 15, [44, 15]], [/^1DIRT_road/, -60, 30, [-56, 22]], [/^1RUNOFF_road/, bp.x, bp.z, beside]]) {
    const y = heightOver(s, re, x, z), g = heightOver(s, /^1GRASS/, x, z), was = heightOver(before, /^1GRASS/, x, z);
    assert(y != null && (g == null || g < y), `${re} at ${x},${z}: road ${y}, grass ${g}`);
    near(y, was, 0.45, `${re}: height of the road against the ground that was there`);
    assert(heightOver(s, re, out[0], out[1]) == null, `${re}: road at ${out}, beside where it was drawn`);
  }
  near(heightOver(s, /^1RUNOFF_concrete/, 20, 2.6) == null ? 0 : 1, 1, 0, 'the concrete road is 6 m wide');
  // the track itself is as it was
  const roadTris = sc => sc.meshes.filter(m => /^1ROAD_main/.test(m.name)).reduce((n, m) => n + m.idx.length, 0);
  assert(roadTris(s) === roadTris(before) && s.info.length === before.info.length, 'the track changed');
  // the automatic barrier that crossed the road now stops either side of it; the rest is untouched
  const line = roadLine(p.roads[0]);
  const gap = sc => { let best = Infinity; for (const b of sc.overlay.barriers) for (let i = 0; i < b.line.length; i += 2) for (const c of line) best = Math.min(best, Math.hypot(b.line[i] - c.x, b.line[i + 1] - c.z)); return best; };
  const points = sc => sc.overlay.barriers.reduce((n, b) => n + b.line.length / 2, 0);
  assert(gap(before) < 1.6 && gap(s) >= 2.5, `nearest barrier post to the road: ${gap(before).toFixed(2)} m before, ${gap(s).toFixed(2)} m with the road`);
  assert(points(before) - points(s) > 0 && points(before) - points(s) < 12, `${points(before) - points(s)} barrier points removed`);
  // the cutting itself: a loop opens once, a run splits in two, runs clear of the road are passed on as they are
  const ring = { type: 'armco', loop: true, pts: Array.from({ length: 12 }, (_, k) => ({ x: k, z: 0 })) };
  const cutLoop = gateRuns([ring], x => x === 0 || x === 1 || x === 11);
  assert(cutLoop.length === 1 && !cutLoop[0].loop && cutLoop[0].pts.map(q => q.x).join() === '2,3,4,5,6,7,8,9,10' && cutLoop[0].type === 'armco', JSON.stringify(cutLoop));
  const cutRun = gateRuns([{ ...ring, loop: false }], x => x === 5 || x === 9);
  assert(cutRun.map(r => r.pts.map(q => q.x).join('')).join() === '01234,678,1011', JSON.stringify(cutRun));
  assert(gateRuns([ring], () => false)[0] === ring && gateRuns([ring], () => true).length === 0, 'untouched, or all gone');
  return `${pieces.length} pieces of road; the barrier stands ${gap(s).toFixed(1)} m back from the gateway`;
});

// ----------------------------------------------------------------------------- buildings, gantries, cranes

await test('scenery: buildings, gantries and cranes in every style', () => {
  const base = () => { const p = sampleProject(); p.pit.garages = false; return p; };
  const bare = buildScene(base(), deriveTrack(base()), { maxTerrainVerts: 4000 });
  const X = 0, Z = 0, ROT = 30, r = ROT * Math.PI / 180, f = [Math.cos(r), Math.sin(r)], a = [-f[1], f[0]], ground = heightOver(bare, /^1GRASS/, X, Z);
  const made = extra => {
    const p = base(), it = { ...makeItem(extra.kind, X, Z, ROT), ...extra }; p.items.push(it);
    const s = buildScene(p, deriveTrack(p), { maxTerrainVerts: 4000 }); checkMeshes(s);
    // what the item added: for every mesh, the vertices past those that were there without it
    const pts = [];
    for (const m of s.meshes) {
      const was = bare.meshes.find(b => b.name === m.name);
      if (/^(1GRASS|grass|1ROAD_main|1KERB|trees)/.test(m.name) || (was && was.pos.length === m.pos.length)) continue;
      for (let v = was ? was.pos.length : 0; v < m.pos.length; v += 3) pts.push({ u: (m.pos[v] - X) * a[0] + (m.pos[v + 2] - Z) * a[1], v: (m.pos[v] - X) * f[0] + (m.pos[v + 2] - Z) * f[1], y: m.pos[v + 1] - ground, mesh: m.name });
    }
    const span = k => [Math.min(...pts.map(q => q[k])), Math.max(...pts.map(q => q[k]))];
    return { s, it, pts, u: span('u'), v: span('v'), y: span('y'), has: re => s.meshes.some(m => re.test(m.name)) };
  };
  // defaults and limits
  const d = makeItem('building', 0, 0);
  assert(d.style === 'office' && d.depth === 12 && d.height === 7 && d.size === 24 && makeItem('gantry', 0, 0).height === 6 && makeItem('crane', 0, 0).style === 'mobile' && makeItem('tree', 0, 0).style === undefined, `defaults ${JSON.stringify(d)}`);
  const lim = parseProject(JSON.stringify({ format: 'ac-track-builder', version: 5, items: [{ kind: 'building', x: 1, z: 2, style: 'castle', depth: 500, height: 1, size: 1 }, { kind: 'crane', x: 0, z: 0, style: 'tower', height: 900 }, { kind: 'gantry', x: 0, z: 0, style: 'lights', height: 2 }] })).items;
  assert(lim[0].style === 'office' && lim[0].depth === 120 && lim[0].height === 2.5 && lim[0].size === 4 && lim[1].style === 'tower' && lim[1].height === 70 && lim[2].style === 'lights' && lim[2].height === 4.5, `limits ${JSON.stringify(lim)}`);
  const fp = (kind, more) => itemFootprint({ ...makeItem(kind, 0, 0), ...more });
  assert(fp('building', { size: 30, depth: 14 }).w === 30 && fp('building', { size: 30, depth: 14 }).d === 14 && fp('crane', { style: 'tower' }).w === 4 && fp('crane', { style: 'mobile' }).d === 8, 'footprints');

  // buildings: as long, deep and tall as asked, on a footing in the ground, walls that can be hit
  const tops = {};
  for (const style of Object.keys(ITEM_KINDS.building.styles)) {
    const b = made({ kind: 'building', style, size: 20, depth: 10, height: 9 }), pitched = style === 'warehouse' || style === 'brick';
    assert(b.pts.length > 40, `${style}: ${b.pts.length} vertices`);
    assert(b.u[0] > -11 && b.u[0] < -9.9 && b.u[1] < 11 && b.u[1] > 9.9 && b.v[0] > -6 && b.v[0] < -4.9 && b.v[1] < 6 && b.v[1] > 4.9, `${style}: plan ${b.u.map(n => n.toFixed(1))} by ${b.v.map(n => n.toFixed(1))}`);
    assert(b.y[0] < -0.5 && b.y[0] > -3 && b.y[1] > 9 + (pitched ? 1 : 0.2) - 0.6 && b.y[1] < 9 + (pitched ? 4.7 : 2.7) + 0.6, `${style}: from ${b.y[0].toFixed(1)} to ${b.y[1].toFixed(1)} m`);
    for (const other of ['office', 'brick', 'glass']) assert(b.has(new RegExp(`^1WALL_${other}`)) === (other === style), `${style}: mesh 1WALL_${other}`);
    assert(b.s.meshes.filter(m => /^1WALL_(office|brick|glass|buildings)/.test(m.name)).every(m => m.physical && m.shadows), `${style}: walls`);
    tops[style] = b.y[1];
    // windows repeat once a bay and once a storey: the wall's texture runs a whole number of times each way
    const wall = b.s.meshes.find(m => new RegExp(`^1WALL_${style}`).test(m.name));
    if (wall) { let top = 0, wide = 0; for (let k = 0; k < wall.uv.length; k += 2) { wide = Math.max(wide, wall.uv[k]); top = Math.max(top, wall.uv[k + 1]); } assert(top === 3 && wide === 7, `${style}: ${wide} bays, ${top} storeys`); }
  }
  assert(tops.brick > tops.office + 1 && tops.brick > tops.warehouse + 1 && Math.abs(tops.office - tops.glass) < 0.01, `roofs: ${JSON.stringify(tops)}`);      // a steep roof on brick, a shallow one on the shed, flat ones with plant on top
  const tall = made({ kind: 'building', style: 'office', size: 20, depth: 10, height: 30 });
  assert(tall.y[1] > 30 && tall.y[1] < 33.5, `a 30 m building is ${tall.y[1].toFixed(1)} m`);

  // gantries: two posts a span apart, a beam and a board, and nothing lower than the clearance between the posts
  for (const style of Object.keys(ITEM_KINDS.gantry.styles)) {
    const g = made({ kind: 'gantry', style, size: 14, height: 6 });
    assert(g.has(/^sign_boards/) && g.u[0] < -7 && g.u[0] > -7.8 && g.u[1] > 7 && g.u[1] < 7.8 && g.v[1] - g.v[0] < 1.3, `${style}: plan ${g.u.map(n => n.toFixed(1))} by ${g.v.map(n => n.toFixed(1))}`);
    const under = g.pts.filter(q => Math.abs(q.u) < 6.5), low = Math.min(...under.map(q => q.y));
    assert(under.length >= 8 && low > 6 - 0.5 && low < 6 + 0.6 && g.y[1] > 7 && g.y[1] < 8.2 && g.y[0] < -0.3, `${style}: ${under.length} vertices over the road, ${low.toFixed(2)} m clear, from ${g.y[0].toFixed(2)} to ${g.y[1].toFixed(2)} m`);
    const board = g.s.meshes.find(m => /^sign_boards/.test(m.name)), vs = []; for (let k = 1; k < board.uv.length; k += 2) vs.push(board.uv[k]);
    assert(board.mat === 'signs' && board.pos.length / 3 === 8 && (style === 'lights' ? Math.min(...vs) > 0.5 : Math.max(...vs) < 0.5), `${style}: board uses ${Math.min(...vs)}..${Math.max(...vs)} of its picture`);
  }
  const wide = made({ kind: 'gantry', style: 'sign', size: 30, height: 9 });
  assert(wide.u[1] - wide.u[0] > 30 && Math.min(...wide.pts.filter(q => Math.abs(q.u) < 14).map(q => q.y)) > 8.5, 'a wide, high gantry');

  // cranes: as tall as asked, the jib or boom reaching as far as asked the way the crane faces, a base that can be hit
  const tower = made({ kind: 'crane', style: 'tower', size: 30, height: 32 });
  assert(tower.has(/^crane_lattice/) && tower.has(/^crane_steel/) && tower.has(/^1WALL_scenery_hit/), 'tower crane meshes');
  assert(tower.v[1] > 29.5 && tower.v[1] < 31 && tower.v[0] < -8 && tower.v[0] > -10.5 && Math.abs(tower.u[0]) < 2.6 && tower.u[1] < 2.6, `tower crane: jib from ${tower.v[0].toFixed(1)} to ${tower.v[1].toFixed(1)} m, ${tower.u.map(n => n.toFixed(1))} across`);
  assert(tower.y[1] > 38 && tower.y[1] < 41 && tower.y[0] < 0, `tower crane: ${tower.y[1].toFixed(1)} m to the peak`);
  const lat = tower.s.meshes.find(m => /^crane_lattice/.test(m.name));
  assert(lat.mat === 'lattice' && MATERIALS.lattice.cutout && !lat.physical, 'lattice');
  const mobile = made({ kind: 'crane', style: 'mobile', size: 14, height: 16 });
  assert(!mobile.has(/^crane_lattice/) && mobile.has(/^crane_steel/) && mobile.has(/^1WALL_scenery_hit/), 'mobile crane meshes');
  assert(mobile.v[1] > 13.6 && mobile.v[1] < 14.8 && mobile.y[1] > 15.4 && mobile.y[1] < 16.8 && mobile.v[0] > -4.6 && mobile.u[1] < 2.9, `mobile crane: reach ${mobile.v[1].toFixed(1)} m, ${mobile.y[1].toFixed(1)} m tall`);
  return `buildings to ${Object.entries(tops).map(([k, v]) => `${v.toFixed(1)} m (${k})`).join(', ')}`;
});

// ------------------------------------------------------------------------------------ compressed textures

await test('dds: the tree picture is stored compressed, laid out as Kunos does, and still looks the same', () => {
  const tex = getTexture('tree'), bytes = ddsDxt5(tex, { cutout: true }), d = readDxt5(bytes);
  assert(d.w === tex.w && d.h === tex.h && d.mips === 12 && d.complete, `${d.w}x${d.h}, ${d.mips} levels, ${bytes.length} bytes`);
  // the header fields Kunos' own DXT5 textures carry
  assert(d.flags === 0xA1007 && d.caps === 0x401008 && d.linear === tex.w * tex.h && bytes.length < tex.w * tex.h * 4 / 2.9, `flags ${d.flags.toString(16)}, caps ${d.caps.toString(16)}, first level ${d.linear} bytes`);
  const dv = new DataView(bytes.buffer);
  assert(dv.getUint32(4, true) === 124 && dv.getUint32(76, true) === 32 && dv.getUint32(80, true) === 4 && dv.getUint32(88, true) === 0 && dv.getUint32(92, true) === 0 && dv.getUint32(104, true) === 0, 'pixel format');
  // decoded again: what is leaf stays leaf, what is clear stays clear, and the colour is close
  let n = 0, flips = 0, err = 0, worst = 0;
  for (let y = 3; y < tex.h; y += 7) for (let x = 2; x < tex.w; x += 7) {
    const o = (y * tex.w + x) * 4, px = d.pixel(x, y), a = tex.data[o + 3];
    if ((a >= 128) !== (px[3] >= 127.5)) flips++;
    if (a < 128) continue;
    const e = (Math.abs(px[0] - tex.data[o]) + Math.abs(px[1] - tex.data[o + 1]) + Math.abs(px[2] - tex.data[o + 2])) / 3;
    n++; err += e; worst = Math.max(worst, e);
  }
  assert(n > 15000 && flips === 0 && err / n < 7 && worst < 60, `${flips} texels changed between leaf and clear; colour off by ${(err / n).toFixed(1)} on average, ${worst.toFixed(0)} at worst`);
  // smaller copies keep as much of the picture solid, so that far-off trees do not thin out
  const share = level => { const L = d.levels[level]; let c = 0; for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (d.pixel(x, y, level)[3] >= 127.5) c++; return c / (L.w * L.h); };
  let full = 0; for (let i = 3; i < tex.data.length; i += 4) if (tex.data[i] >= 128) full++; full /= tex.w * tex.h;
  for (const level of [2, 4, 6]) near(share(level), full, full * 0.06, `level ${level}: share of solid texels`);
  // plain averaging does not keep it: the check above is not met by accident
  const plain = readDxt5(ddsDxt5(tex));
  const sharePlain = (() => { const L = plain.levels[4]; let c = 0; for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (plain.pixel(x, y, 4)[3] >= 127.5) c++; return c / (L.w * L.h); })();
  assert(Math.abs(sharePlain - full) > full * 0.06 && Math.abs(sharePlain - full) > Math.abs(share(4) - full), `at level 4 ${(sharePlain * 100).toFixed(1)}% is solid without the correction, ${(share(4) * 100).toFixed(1)}% with it, ${(full * 100).toFixed(1)}% at full size`);
  // a block of one colour and alpha comes back exactly; a ramp of alpha within one step
  const flat = { w: 4, h: 4, data: new Uint8ClampedArray(64) }; for (let i = 0; i < 16; i++) flat.data.set([255, 0, 255, i < 8 ? 0 : 255], i * 4);
  const f = readDxt5(ddsDxt5(flat));
  assert(f.mips === 3 && f.complete && f.pixel(0, 0)[3] === 0 && f.pixel(3, 3)[3] === 255 && f.pixel(3, 3)[0] === 255 && f.pixel(3, 3)[1] === 0, `a small block: ${f.pixel(3, 3)}`);
  const ramp = { w: 4, h: 4, data: new Uint8ClampedArray(64) }; for (let i = 0; i < 16; i++) ramp.data.set([40, 200, 90, i * 17], i * 4);
  const rp = readDxt5(ddsDxt5(ramp)); for (let i = 0; i < 16; i++) near(rp.pixel(i % 4, i >> 2)[3], i * 17, 19, `alpha ${i}`);
  // and it is what goes into the game's model
  const p = sampleProject(); p.items.push(makeItem('tree', 100, 20, 0));
  const D = deriveTrack(p), kn = readKn5(sceneToKn5(buildScene(p, D, { maxTerrainVerts: 2000 }), 'x', {}));
  const inside = kn.textures.find(t => t.name === 'tb_tree.dds');
  assert(inside && inside.size === bytes.length, `tb_tree.dds in the model: ${inside && inside.size} bytes`);
  assert(!kn.textures.some(t => t.name === 'tb_treeAu.dds'), 'the Australian trees are left out of a track without any');
  // the Australian trees the same way, with their own material, and only in a track that has some
  const pa = sampleProject(); pa.areas.push({ kind: 'trees', points: [{ x: 300, z: -200 }, { x: 420, z: -200 }, { x: 420, z: -80 }, { x: 300, z: -80 }], density: 30, tree: 'bush', height: 10, edge: true });
  const Da = deriveTrack(pa), sa = buildScene(pa, Da, { maxTerrainVerts: 2000 }), ka = readKn5(sceneToKn5(sa, 'x', {}));
  const au = getTexture('treeAu'), auIn = ka.textures.find(t => t.name === 'tb_treeAu.dds'), auMat = ka.materials.find(m => m.name === 'tb_treeAu');
  assert(auIn && auIn.size < au.w * au.h * 4 / 2.9 && auIn.size > au.w * au.h, `tb_treeAu.dds in the model: ${auIn && auIn.size} bytes`);
  assert(auMat && auMat.shader === 'ksPerPixelAT' && auMat.alphaTested === 1 && auMat.textures.txDiffuse === 'tb_treeAu.dds' && !ka.textures.some(t => t.name === 'tb_tree.dds'), `material ${JSON.stringify(auMat)}`);
  assert(ka.meshes.some(m => /^trees_treeAu/.test(m.name) && ka.materials[m.material].name === 'tb_treeAu'), 'bushland meshes in the model');
  return `${(bytes.length / 1048576).toFixed(1)} MB instead of ${(tex.w * tex.h * 4 * 4 / 3 / 1048576).toFixed(1)}; colour off by ${(err / n).toFixed(1)} of 255 on average`;
});

await test('trees: an area is thick at its edges and along the track, and thin inside', () => {
  const square = (size, more = {}) => ({ kind: 'trees', points: [{ x: 2000, z: 2000 }, { x: 2000 + size, z: 2000 }, { x: 2000 + size, z: 2000 + size }, { x: 2000, z: 2000 + size }], density: 30, tree: 'mixed', height: 10, ...more });
  // the saved form: on unless switched off, and new areas start with it on
  const n = normalize({ areas: [square(100), square(100, { edge: false }), square(100, { edge: 'yes' })] });
  assert(n.areas[0].edge === true && n.areas[1].edge === false && n.areas[2].edge === true && TREE_DEFAULTS.edge === true, 'on unless switched off');
  assert(edgeShare(0) === 1 && edgeShare(EDGE_BAND) === 1 && Math.abs(edgeShare(EDGE_BAND + EDGE_FADE) - EDGE_CORE) < 1e-12 && Math.abs(edgeShare(1e6) - EDGE_CORE) < 1e-12 && edgeShare(EDGE_BAND + EDGE_FADE / 2) > EDGE_CORE && edgeShare(EDGE_BAND + EDGE_FADE / 2) < 1, 'full in the band, a few in the middle, easing between');

  // away from any track: full density for 30 m in from the outline, 15% of it beyond 60 m
  const size = 700, even = scatterTrees(square(size, { edge: false })), thin = scatterTrees(square(size));
  const depth = t => Math.min(t.x - 2000, t.z - 2000, 2000 + size - t.x, 2000 + size - t.z);
  const inBand = l => l.filter(t => depth(t) < EDGE_BAND).length, inCore = l => l.filter(t => depth(t) > EDGE_BAND + EDGE_FADE).length;
  assert(inBand(thin) === inBand(even) && inBand(even) > 2500, `the edge band: ${inBand(thin)} of ${inBand(even)} trees`);
  near(inCore(thin) / inCore(even), EDGE_CORE, 0.02, 'share of the trees left in the middle');
  assert(thin.length < even.length * 0.45, `${thin.length} trees instead of ${even.length}`);
  // the ones that stay are trees of the full wood, exactly as they were
  const all = new Map(even.map(t => [`${t.x},${t.z}`, t]));
  assert(thin.every(t => { const o = all.get(`${t.x},${t.z}`); return o && o.type === t.type && o.h === t.h && o.variant === t.variant; }), 'a thinned wood is the full wood with trees left out');
  // the middle is thinned evenly, not in a pattern: every 100 m square of it still has trees
  for (let gx = 0; gx < 5; gx++) for (let gz = 0; gz < 5; gz++) {
    const c = thin.filter(t => t.x >= 2100 + gx * 100 && t.x < 2200 + gx * 100 && t.z >= 2100 + gz * 100 && t.z < 2200 + gz * 100).length;
    assert(c > 20 && c < 110, `${c} trees in a 100 m square of the middle`);
  }
  // the count shown before anything is built
  near(treeEstimate(square(size)), thin.length, thin.length * 0.06, 'estimate of a thinned area');
  near(treeEstimate(square(size, { edge: false })), even.length, even.length * 0.02, 'estimate of an even area');
  // a small wood is all edge: nothing is left out
  assert(scatterTrees(square(55)).length === scatterTrees(square(55, { edge: false })).length, 'a wood 55 m across is thinned');

  // round the track: the trees along the road are an edge too, so they all stay; the hidden ground beyond thins out
  // (sparse enough that the even wood stays under the most trees a track gets, so the two can be compared tree for tree)
  const wood = edge => ({ kind: 'trees', points: [{ x: -900, z: -700 }, { x: 900, z: -700 }, { x: 900, z: 700 }, { x: -900, z: 700 }], density: 8, tree: 'mixed', height: 10, edge });
  const build = edge => { const p = sampleProject(); p.areas.push(wood(edge)); const D = deriveTrack(p); return { p, D, s: buildScene(p, D, { maxTerrainVerts: 4000 }) }; };
  const spots = s => Object.values(s.overlay.trees).flatMap(l => { const o = []; for (let k = 0; k < l.length; k += 3) o.push([l[k], l[k + 1]]); return o; });
  const a = build(true), b = build(false), sa = spots(a.s), sb = spots(b.s);
  const fromRoad = (D, [x, z]) => { const pr = projectToPath(D.path, x, z); return Math.abs(pr.d) - sampleAt(D.path, D.half, pr.s); };
  const clear = Math.max(6, a.p.extras.barrierDist + 2.5);
  const lining = l => l.filter(q => fromRoad(a.D, q) < clear + 15).length;
  assert(sb.length < MAX_TREES && lining(sa) === lining(sb) && lining(sa) > 250, `${lining(sa)} of ${lining(sb)} trees line the track (${sb.length} in all)`);
  const hidden = l => l.filter(q => fromRoad(a.D, q) > clear + 90 && Math.abs(q[0]) < 800 && Math.abs(q[1]) < 600).length;
  near(hidden(sa) / hidden(sb), EDGE_CORE, 0.03, 'share of the trees left out of sight');
  assert(sa.length < sb.length * 0.6 && a.s.overlay.treeCounts[a.p.areas.length - 1] === sa.length && b.s.overlay.treeCounts[b.p.areas.length - 1] === sb.length, `${sa.length} trees instead of ${sb.length}; counted ${a.s.overlay.treeCounts}`);
  checkMeshes(a.s);
  return `${sa.length.toLocaleString('en')} trees round the example circuit instead of ${sb.length.toLocaleString('en')}, with all ${lining(sa).toLocaleString('en')} along the track kept`;
});

await test('drive view: the camera follows the racing line, or the middle of the road', () => {
  const D = fullD, P = D.path, line = racingLine(D);
  // only the two methods are used: they need the track and the choice, not a canvas
  const cam = { D, onLine: true, asCar: false, speed: 120 / 3.6, lineOffset: View3D.prototype.lineOffset, driveSpeed: View3D.prototype.driveSpeed, mode: 'drive', driveS: 0, camera: View3D.prototype.camera };
  let worst = 0, widest = 0, offRoad = 0;
  for (let i = 0; i < P.n; i += 3) {
    const s = i * P.ds; cam.driveS = s;
    cam.onLine = true;
    const eye = cam.camera(1.6).eye, pr = projectToPath(P, eye[0], eye[2]);
    worst = Math.max(worst, Math.abs(pr.d - line.off[i])); widest = Math.max(widest, Math.abs(pr.d));
    if (Math.abs(pr.d) > sampleAt(P, D.half, s) - 0.5) offRoad++;
    near(eye[1] - (sampleAt(P, D.Y, s) + pr.d * sampleAt(P, D.tanB, s)), 1.15, 0.06, `eye height at ${Math.round(s)} m`);
    cam.onLine = false;
    const mid = cam.camera(1.6).eye;
    assert(Math.abs(projectToPath(P, mid[0], mid[2]).d) < 0.02, `not on the middle of the road at ${Math.round(s)} m`);
  }
  assert(worst < 0.05 && widest > 2 && offRoad === 0, `${worst.toFixed(3)} m off the line at worst, ${widest.toFixed(1)} m from the middle at most, ${offRoad} places off the road`);
  // "as a car would": slow in the corners, fast down the straights; otherwise the speed picked
  const sp = lineSpeeds(D, line);
  cam.onLine = true; cam.asCar = false;
  assert(cam.driveSpeed(0) === 120 / 3.6 && cam.driveSpeed(500) === 120 / 3.6, 'a set speed');
  cam.asCar = true;
  let lo = Infinity, hi = 0;
  for (let i = 0; i < P.n; i++) { const v = cam.driveSpeed(i * P.ds); near(v, Math.max(8, sp.v[i]), 1e-6, `speed at sample ${i}`); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert(hi > lo * 2, `${lo.toFixed(0)} to ${hi.toFixed(0)} m/s`);
  // an open track has no racing line: the camera stays in the middle
  const open = sampleProject(); open.track.closed = false;
  const Do = deriveTrack(open), co = { ...cam, D: Do, onLine: true, asCar: true };
  assert(co.lineOffset(100) === 0 && co.driveSpeed(100) === cam.speed, 'open track');
  return `within ${(worst * 100).toFixed(1)} cm of the line all the way round, up to ${widest.toFixed(1)} m from the middle; ${Math.round(lo * 3.6)} to ${Math.round(hi * 3.6)} km/h as a car would`;
});

await test('kerbs: four kinds, each with its own shape and surface', async () => {
  assert(KERB_KEYS.join() === 'painted,normal,raised,sausage' && Object.keys(KERB_TYPES).join() === KERB_KEYS.join(), `kinds ${KERB_KEYS}`);
  assert(normalize({}).extras.kerbType === 'normal' && normalize({ extras: { kerbType: 'spiky' } }).extras.kerbType === 'normal' && normalize({ extras: { kerbType: 'raised' } }).extras.kerbType === 'raised', 'the kind in the settings');
  const build = type => { const p = sampleProject(); p.extras.kerbType = type; const D = deriveTrack(p); return { p, D, s: buildScene(p, D, { maxTerrainVerts: 3000 }) }; };
  // how far each vertex stands above the road surface carried on outwards, and how far out from the road edge it is
  const measure = (D, meshes) => {
    const P = D.path; let top = -Infinity, low = Infinity, far = -Infinity, nearEdge = Infinity;
    for (const m of meshes) for (let v = 0; v < m.pos.length / 3; v++) {
      const pr = projectToPath(P, m.pos[v * 3], m.pos[v * 3 + 2]);
      const lift = m.pos[v * 3 + 1] - (sampleAt(P, D.Y, pr.s) + pr.d * sampleAt(P, D.tanB, pr.s)), out = Math.abs(pr.d) - sampleAt(P, D.half, pr.s);
      top = Math.max(top, lift); low = Math.min(low, lift); far = Math.max(far, out); nearEdge = Math.min(nearEdge, out);
    }
    return { top, low, far, nearEdge };
  };
  const notes = [];
  for (const type of KERB_KEYS) {
    const { p, D, s } = build(type), W = p.extras.kerbWidth;
    checkMeshes(s); checkEdgesMeet(s);
    const body = s.meshes.filter(m => /^1(KERB_[LR]|PAINT)/.test(m.name)), hump = s.meshes.filter(m => /^1KERB_sausage/.test(m.name));
    assert(body.length >= 2 && body.every(m => m.mat === 'kerb' && m.physical), `${type}: kerb meshes ${body.map(m => m.name)}`);
    // painted kerbs are their own surface (flat, grips like the road); the others are the game's KERB
    assert(body.every(m => /^1PAINT_[LR]/.test(m.name)) === (type === 'painted') && body.some(m => /^1KERB_/.test(m.name)) === (type !== 'painted'), `${type}: surfaces ${body.map(m => m.name)}`);
    assert((hump.length > 0) === (type === 'sausage') && hump.every(m => m.mat === 'sausage' && m.physical), `${type}: ${hump.length} hump meshes`);
    assert(s.overlay.kerbs.length > 8 && s.overlay.kerbs.every(k => k.type === type && k.auto && k.width === W), `${type}: the kerbs listed`);
    const b = measure(D, body), tall = Math.max(...KERB_PROFILE[type].map(q => q[1]));
    near(b.top, tall, 0.006, `${type}: tallest point of the kerb`);
    assert(b.low > -0.006 && b.far < W + 0.02 && b.nearEdge > -0.02, `${type}: lowest ${b.low.toFixed(3)}, from ${b.nearEdge.toFixed(2)} to ${b.far.toFixed(2)} m out`);
    assert(minFaceUp(s, /^1(KERB_[LR]|PAINT)/).min > 0.5, `${type}: a kerb face is steep or upside down`);
    if (type === 'sausage') {
      const h = measure(D, hump);
      near(h.top, kerbHeight('sausage'), 0.012, 'top of the hump');
      near(kerbHeight('sausage'), 0.035 + SAUSAGE.height, 1e-9, 'height of a sausage kerb');
      // it stays on the kerb all the way, and where it stands tall it is on the outer part of it
      assert(h.nearEdge > 0.05 && h.far < W - SAUSAGE.inset + 0.02 && h.low > 0, `the hump stays on the kerb: ${h.nearEdge.toFixed(2)} to ${h.far.toFixed(2)} m out, lowest ${h.low.toFixed(3)}`);
      let tallIn = Infinity;
      for (const m of hump) for (let v = 0; v < m.pos.length / 3; v++) {
        const pr = projectToPath(D.path, m.pos[v * 3], m.pos[v * 3 + 2]);
        if (m.pos[v * 3 + 1] - (sampleAt(D.path, D.Y, pr.s) + pr.d * sampleAt(D.path, D.tanB, pr.s)) > 0.1) tallIn = Math.min(tallIn, Math.abs(pr.d) - sampleAt(D.path, D.half, pr.s));
      }
      assert(tallIn > W * 0.5 && tallIn < W, `the tall part of the hump starts ${tallIn.toFixed(2)} m out on a kerb ${W} m wide`);
      assert(minFaceUp(s, /^1KERB_sausage/).min > 0, 'a hump face is upside down');
      const tex = getTexture('sausage');
      let r = 0, g = 0, bl = 0; for (let i = 0; i < tex.data.length; i += 4) { r += tex.data[i]; g += tex.data[i + 1]; bl += tex.data[i + 2]; }
      assert(MATERIALS.sausage && r > g && g > bl * 2.5, `the hump is yellow: ${r} ${g} ${bl}`);
    }
    notes.push(`${type} ${(b.top * 100).toFixed(1)} cm`);
  }
  assert(profileHeight('raised', 0.85) === 0.085 && profileHeight('normal', 0.25) === 0.0175 && profileHeight('painted', 0.5) === 0, 'cross-sections');

  // in the game: painted kerbs get a surface of their own, the hump its own texture
  const p = sampleProject(); p.kerbs = [kerbFromRange(deriveTrack(p), 1, 'painted', 1.5, 100, 40), kerbFromRange(deriveTrack(p), -1, 'sausage', 1.2, 300, 40)];
  const ex = await buildAcExport(p, { maxTerrainVerts: 2000 }), by = Object.fromEntries(ex.files.map(f => [f.path, f.data]));
  const surf = by['data/surfaces.ini'];
  assert(/KEY=PAINT\r?\n(.*\r?\n)*?IS_VALID_TRACK=1/.test(surf) && (surf.match(/^\[SURFACE_\d+\]/gm) || []).length === 4 && /\[SURFACE_3\]\r?\nKEY=PAINT/.test(surf), 'surfaces.ini has the painted kerb');
  const kn = readKn5(by[ex.layouts[0].model]), names = kn.meshes.map(m => m.name);
  assert(names.some(q => /^1PAINT_L/.test(q)) && names.some(q => /^1KERB_sausage_R/.test(q)) && names.some(q => /^1KERB_R/.test(q)) && !names.some(q => /^1KERB_L/.test(q)), `kerb meshes in the model: ${names.filter(q => /KERB|PAINT/.test(q))}`);
  assert(kn.textures.some(t => t.name === 'tb_sausage.dds') && kn.bytesLeft === 0, 'the hump texture is in the model');
  return notes.join(', ');
});

await test('kerbs: kept by hand they stay where they were put, and are saved', () => {
  const p = sampleProject(), D = deriveTrack(p), L = D.length;
  // automatic to begin with: the layout holds no list
  assert(p.kerbs === null && p.layouts[0].kerbs === null && JSON.parse(serialize(p)).layouts[0].kerbs === null && normalize({}).kerbs === null, 'automatic to begin with');
  const auto = buildScene(p, D, { maxTerrainVerts: 2000 }).overlay.kerbs;

  // taking the automatic ones over leaves every kerb exactly where it was
  p.kerbs = auto.map(k => kerbFromRange(D, k.side, k.type, k.width, k.from, k.len));
  const own = buildScene(p, D, { maxTerrainVerts: 2000 }).overlay.kerbs;
  assert(own.length === auto.length && own.every((k, i) => !k.auto && k.index === i && k.side === auto[i].side && k.type === auto[i].type && Math.abs(k.from - auto[i].from) < 0.05 && Math.abs(k.len - auto[i].len) < 0.05), 'taking over the automatic kerbs moved one');
  assert(own.every((k, i) => k.inner.length === auto[i].inner.length && k.inner.every((v, j) => Math.abs(v - auto[i].inner[j]) < 1e-6) && k.outer.every((v, j) => Math.abs(v - auto[i].outer[j]) < 0.02)), 'taking over the automatic kerbs changed a shape');

  // three of my own, and no others
  const mine = [[1, 'raised', 1.5, 100, 40], [-1, 'sausage', 1.0, 300, 30], [1, 'painted', 2, 600, 50]];
  p.kerbs = mine.map(q => kerbFromRange(D, ...q));
  mine.forEach((q, i) => { const r = kerbRange(D, p.kerbs[i]); assert(Math.abs(r.from - q[3]) < 0.02 && Math.abs(r.len - q[4]) < 0.03 && p.kerbs[i].side === (q[0] > 0 ? 'left' : 'right'), `kerb ${i} lies at ${r.from.toFixed(2)} for ${r.len.toFixed(2)} m`); });
  const s = buildScene(p, D, { maxTerrainVerts: 2000 });
  checkMeshes(s); checkEdgesMeet(s);
  assert(s.overlay.kerbs.length === 3 && s.overlay.kerbs.every((k, i) => k.type === mine[i][1] && k.width === mine[i][2] && k.index === i), 'the list');
  const P = D.path;
  for (const m of s.meshes.filter(q => /^1(KERB|PAINT)/.test(q.name))) {
    for (let v = 0; v < m.pos.length / 3; v++) {
      const pr = projectToPath(P, m.pos[v * 3], m.pos[v * 3 + 2]), side = pr.d > 0 ? 1 : -1;
      const k = mine.find(q => q[0] === side && pr.s > q[3] - P.ds && pr.s < q[3] + q[4] + P.ds);
      assert(k && Math.abs(pr.d) - sampleAt(P, D.half, pr.s) < k[2] + 0.02, `${m.name}: a kerb vertex at ${pr.s.toFixed(0)} m on the ${side > 0 ? 'left' : 'right'} belongs to no kerb`);
      assert(/^1PAINT/.test(m.name) === (k[1] === 'painted') && (/sausage/.test(m.name) ? k[1] === 'sausage' : true), `${m.name} holds a ${k[1]} kerb`);
    }
  }
  // it tapers in at both ends and has its full width in between
  const edge = s.overlay.kerbs[0], wAt = j => Math.hypot(edge.outer[j * 2] - edge.inner[j * 2], edge.outer[j * 2 + 1] - edge.inner[j * 2 + 1]), mid = Math.floor(edge.inner.length / 4);
  assert(wAt(0) < 0.5 && wAt(edge.inner.length / 2 - 1) < 0.5 && Math.abs(wAt(mid) - 1.5) < 0.05, `width ${wAt(0).toFixed(2)} at the start, ${wAt(mid).toFixed(2)} in the middle`);

  // saved and loaded; kept within what a kerb may be
  const q = parseProject(serialize(p));
  assert(JSON.stringify(q.kerbs) === JSON.stringify(p.kerbs) && q.kerbs !== p.kerbs, 'save and load');
  const odd = normalize({ layouts: [{ kerbs: [{ side: 'up', type: 'spiky', width: 99, a: { x: 1, z: 2 }, b: { x: 3, z: 4 } }, { a: { x: 1 } }, null, { side: 'right', type: 'sausage', width: 0.1, a: { x: 0, z: 0 }, b: { x: 9, z: 9 } }] }] }).kerbs;
  assert(odd.length === 2 && odd[0].side === 'left' && odd[0].type === 'normal' && odd[0].width === 3 && odd[1].side === 'right' && odd[1].type === 'sausage' && odd[1].width === 0.4, `limits ${JSON.stringify(odd)}`);
  assert(normalize({ layouts: [{ kerbs: Array.from({ length: MAX_KERBS + 50 }, () => ({ a: { x: 0, z: 0 }, b: { x: 1, z: 1 } })) }] }).kerbs.length === MAX_KERBS && normalize({ layouts: [{ kerbs: [] }] }).kerbs.length === 0, 'how many, and none at all');

  // reshaping the track somewhere else leaves a kerb at its corner
  const where = sc => { const k = sc.overlay.kerbs[0], j = Math.floor(k.outer.length / 4) * 2; return [k.outer[j], k.outer[j + 1]]; };
  const before = where(s), far = p.track.nodes.map((nd, i) => [Math.hypot(nd.x - before[0], nd.z - before[1]), i]).sort((a2, b2) => b2[0] - a2[0])[0][1];
  const moved = parseProject(serialize(p)); moved.track.nodes[far].x += 40; moved.track.nodes[far].z -= 25;
  const Dm = deriveTrack(moved), after = where(buildScene(moved, Dm, { maxTerrainVerts: 2000 }));
  assert(Math.abs(Dm.length - L) > 5 && Math.hypot(after[0] - before[0], after[1] - before[1]) < 0.5, `the kerb moved ${Math.hypot(after[0] - before[0], after[1] - before[1]).toFixed(2)} m when the lap changed by ${(Dm.length - L).toFixed(1)} m`);

  // driving the other way round: the same kerbs, on the other hand
  const rev = parseProject(serialize(p));
  rev.track.nodes.reverse(); rev.kerbs = reverseKerbs(rev.kerbs);
  const Dr = deriveTrack(rev), sr = buildScene(rev, Dr, { maxTerrainVerts: 2000 });
  sr.overlay.kerbs.forEach((k, i) => {
    const o = s.overlay.kerbs[i], c = l => { let x = 0, z = 0; for (let j = 0; j < l.length; j += 2) { x += l[j]; z += l[j + 1]; } return [x / (l.length / 2), z / (l.length / 2)]; };
    const a2 = c(k.outer), b2 = c(o.outer);
    assert(k.side === -o.side && k.type === o.type && Math.abs(k.len - o.len) < 0.1 && Math.hypot(a2[0] - b2[0], a2[1] - b2[1]) < 0.6, `reversed kerb ${i}: side ${k.side}, ${k.len.toFixed(1)} m, ${Math.hypot(a2[0] - b2[0], a2[1] - b2[1]).toFixed(2)} m away`);
  });

  // where two overlap the wider one shows; none at all with kerbs switched off
  p.kerbs = [kerbFromRange(D, 1, 'normal', 1, 100, 60), kerbFromRange(D, 1, 'raised', 2, 120, 20)];
  const both = buildScene(p, D, { maxTerrainVerts: 2000 });
  checkMeshes(both);
  let widest = 0; for (const m of both.meshes.filter(q2 => /^1KERB/.test(q2.name))) for (let v = 0; v < m.pos.length / 3; v++) { const pr = projectToPath(P, m.pos[v * 3], m.pos[v * 3 + 2]); widest = Math.max(widest, Math.abs(pr.d) - sampleAt(P, D.half, pr.s)); }
  near(widest, 2, 0.03, 'widest point of two overlapping kerbs');
  p.extras.kerbs = false;
  const none = buildScene(p, D, { maxTerrainVerts: 2000 });
  assert(none.overlay.kerbs.length === 0 && !none.meshes.some(m => /^1(KERB|PAINT)/.test(m.name)), 'kerbs switched off');

  // each layout keeps its own
  const two = sampleProject(); two.kerbs = mine.map(q2 => kerbFromRange(D, ...q2));
  two.layouts.push(copyLayout(two, 0, 'Short'));
  two.layouts[1].kerbs.pop();
  assert(two.layouts[0].kerbs.length === 3 && two.layouts[1].kerbs.length === 2 && layoutView(two, 1).kerbs.length === 2 && two.kerbs.length === 3, 'layouts');
  // the ends of a kerb on a closed lap can lie either side of the start of the lap
  const over = kerbFromRange(D, 1, 'normal', 1.2, L - 15, 40), r = kerbRange(D, over);
  assert(Math.abs(r.from - (L - 15)) < 0.02 && Math.abs(r.len - 40) < 0.03, `across the start of the lap: ${r.from.toFixed(1)} for ${r.len.toFixed(1)} m`);
  p.extras.kerbs = true; p.kerbs = [over];
  const wrapScene = buildScene(p, D, { maxTerrainVerts: 2000 });
  checkMeshes(wrapScene);
  assert(wrapScene.overlay.kerbs[0].inner.length / 2 >= Math.floor(40 / P.ds), 'a kerb across the start of the lap is cut short');
  return `${auto.length} automatic kerbs taken over in place; a kerb held its corner to ${(Math.hypot(after[0] - before[0], after[1] - before[1]) * 100).toFixed(0)} cm when the lap changed by ${Math.abs(Dm.length - L).toFixed(0)} m`;
});

await test('ground: green, dry or sandy grass, sand or red dirt: the same meshes with other pictures', async () => {
  // the saved form
  assert(newProject().terrain.ground === 'lush' && Object.keys(GROUND_TYPES).join() === 'lush,dry,sandy,sand,reddirt' && Object.keys(GROUND_STYLES).join() === Object.keys(GROUND_TYPES).join(), 'the kinds on offer');
  assert(normalize({ terrain: { ground: 'moon' } }).terrain.ground === 'lush' && normalize({ terrain: {} }).terrain.ground === 'lush', 'an unknown ground is green grass');
  const p = sampleProject(); p.terrain.ground = 'sandy';
  assert(parseProject(serialize(p)).terrain.ground === 'sandy', 'saved and loaded');
  assert(parseProject(JSON.stringify({ format: 'ac-track-builder', version: 6, terrain: { margin: 200 } })).terrain.ground === 'lush', 'an older file keeps its green grass');

  // which pictures stand in
  assert(Object.keys(groundSkin('lush')).length === 0 && Object.keys(groundSkin('moon')).length === 0, 'green grass uses the usual pictures');
  for (const g of Object.keys(GROUND_STYLES).filter(k => k !== 'lush')) {
    const skin = groundSkin(g);
    assert(skin.grass === `grass_${g}` && skin.tint === `tint_${g}` && skin.wear === `wear_${g}`, `${g}: ${JSON.stringify(skin)}`);
    for (const n of Object.values(skin)) assert(textureNames().includes(n), `${n} is not a texture`);
  }
  assert(texOf({ skin: groundSkin('sandy') }, 'grass') === 'grass_sandy' && texOf({ skin: {} }, 'grass') === 'grass' && texOf({ skin: groundSkin('sandy') }, 'asphalt') === 'asphalt' && texOf(null, 'tint') === 'tint', 'texOf');

  // what they look like: average colour, and how much they vary
  const look = name => {
    const t = getTexture(name); let r = 0, g = 0, b = 0, n = 0, a = 0;
    for (let i = 0; i < t.data.length; i += 4) { const w = t.data[i + 3]; r += t.data[i] * w; g += t.data[i + 1] * w; b += t.data[i + 2] * w; a += w; n++; }
    return { r: r / a, g: g / a, b: b / a, bright: (r + g + b) / a / 3, w: t.w, h: t.h };
  };
  const L = Object.fromEntries(['grass', 'grass_dry', 'grass_sandy', 'grass_sand', 'grass_reddirt'].map(n => [n, look(n)]));
  const say = JSON.stringify(Object.fromEntries(Object.entries(L).map(([k, v]) => [k, [v.r, v.g, v.b].map(Math.round)])));
  for (const v of Object.values(L)) assert(v.w === 1024 && v.h === 1024, 'ground pictures are 1024 square');
  assert(L.grass.g > L.grass.r + 10, `green grass is green: ${say}`);
  assert(L.grass_dry.r > L.grass_dry.g && L.grass_dry.g > L.grass_dry.b + 30 && L.grass_dry.bright > L.grass.bright + 20, `dry grass is straw coloured: ${say}`);
  assert(L.grass_sandy.r > L.grass_sandy.g && L.grass_sandy.bright > L.grass_dry.bright + 10 && L.grass_sand.bright > L.grass_sandy.bright + 10, `sandy grass is paler than dry grass, sand paler still: ${say}`);
  assert(L.grass_sand.r - L.grass_sand.b < 70 && L.grass_sand.bright > 150, `sand is pale: ${say}`);
  assert(L.grass_reddirt.r > L.grass_reddirt.g + 45 && L.grass_reddirt.g > L.grass_reddirt.b + 15, `red dirt is red: ${say}`);
  // sandy grass is sand with grass on about half of it: a texel is one or the other
  const ts = getTexture('grass_sandy'); let pale = 0;
  for (let i = 0; i < ts.data.length; i += 4) if (ts.data[i] + ts.data[i + 1] + ts.data[i + 2] > 3 * 160) pale++;
  assert(pale / (ts.w * ts.h) > 0.25 && pale / (ts.w * ts.h) < 0.75, `${(100 * pale / (ts.w * ts.h)).toFixed(0)}% of sandy grass is bare sand`);
  // every ground repeats without a seam: the left edge matches the right as well as neighbours inside do
  for (const n of Object.keys(L)) {
    const t = getTexture(n), d = (x0, x1) => { let s = 0; for (let y = 0; y < t.h; y++) for (let c = 0; c < 3; c++) s += Math.abs(t.data[(y * t.w + x0) * 4 + c] - t.data[(y * t.w + x1) * 4 + c]); return s / t.h / 3; };
    assert(d(t.w - 1, 0) < d(300, 301) * 1.5 + 2, `${n}: seam ${d(t.w - 1, 0).toFixed(1)} against ${d(300, 301).toFixed(1)} inside`);
  }
  // the patches of colour and the worn strip lie in the same places whatever the ground: only their colour differs
  for (const g of ['dry', 'sandy', 'sand', 'reddirt']) for (const part of ['tint', 'wear']) {
    const a = getTexture(part), b = getTexture(`${part}_${g}`);
    assert(a.w === b.w && a.h === b.h, `${part}_${g}: size`);
    let same = true, differs = false;
    for (let i = 0; i < a.data.length; i += 4) { if (a.data[i + 3] !== b.data[i + 3]) same = false; if (a.data[i + 3] > 40 && Math.abs(a.data[i] - b.data[i]) > 12) differs = true; }
    assert(same && differs, `${part}_${g}: ${same ? 'the same colour as on green grass' : 'covers other places than on green grass'}`);
  }
  assert(alphaAt(getTexture('tint_sandy'), 0.3, 0.7) === alphaAt(getTexture('tint'), 0.3, 0.7), 'tint alpha');

  // the scene: the same meshes and materials; only scene.skin differs
  const D = deriveTrack(p), sandy = buildScene(p, D, { maxTerrainVerts: 2000 });
  const q = sampleProject(), green = buildScene(q, deriveTrack(q), { maxTerrainVerts: 2000 });
  assert(sandy.skin.grass === 'grass_sandy' && Object.keys(green.skin).length === 0, 'scene.skin');
  assert(sandy.meshes.length === green.meshes.length && sandy.meshes.every((m, i) => m.name === green.meshes[i].name && m.mat === green.meshes[i].mat && m.idx.length === green.meshes[i].idx.length), 'the meshes do not depend on the ground');
  assert(sandy.meshes.filter(m => /^1GRASS/.test(m.name)).every(m => m.mat === 'grass' && m.physical), 'it drives as grass');

  // in the game's model: material tb_grass with the sandy picture; the green one is not packed
  const kn = readKn5(sceneToKn5(sandy, 'x', {})), tex = kn.textures.map(t => t.name), mat = name => kn.materials.find(m => m.name === name);
  assert(tex.includes('tb_grass_sandy.dds') && tex.includes('tb_tint_sandy.dds') && tex.includes('tb_wear_sandy.dds') && !tex.includes('tb_grass.dds') && !tex.includes('tb_tint.dds') && !tex.includes('tb_wear.dds'), `textures ${tex}`);
  assert(mat('tb_grass').textures.txDiffuse === 'tb_grass_sandy.dds' && mat('tb_tint').textures.txDiffuse === 'tb_tint_sandy.dds' && mat('tb_wear').textures.txDiffuse === 'tb_wear_sandy.dds' && mat('tb_asphalt').textures.txDiffuse === 'tb_asphalt.dds', 'materials');
  for (const m of kn.materials) assert(!m.textures.txDiffuse || tex.includes(m.textures.txDiffuse), `${m.name} wants ${m.textures.txDiffuse}, which is not in the model`);
  const kg = readKn5(sceneToKn5(green, 'x', {}));
  assert(kg.textures.some(t => t.name === 'tb_grass.dds') && !kg.textures.some(t => /sandy/.test(t.name)) && kg.materials.find(m => m.name === 'tb_grass').textures.txDiffuse === 'tb_grass.dds', 'green grass as before');
  // 3D grass: asked for on grass of any kind, not on bare sand or dirt
  const ext = async ground => { const pp = sampleProject(); pp.terrain.ground = ground; const DD = deriveTrack(pp); return Object.fromEntries((await buildAcFiles(pp, DD, buildScene(pp, DD, { maxTerrainVerts: 2000 }))).files.map(f => [f.path, f.data]))['extension/ext_config.ini']; };
  for (const g of ['lush', 'dry', 'sandy']) assert((await ext(g)).includes('GRASS_MATERIALS = tb_grass'), `${g}: 3D grass`);
  for (const g of ['sand', 'reddirt']) { assert(GROUND_STYLES[g].bare && !(await ext(g)).includes('[GRASS_FX]'), `${g}: no 3D grass`); }
  // and in the Blender file
  const j = readGlb(await sceneToGlb(p, sandy)).json, gm = j.materials.find(m => m.name === 'tb_grass');
  const img = j.images[j.textures[gm.pbrMetallicRoughness.baseColorTexture.index].source];
  assert(img.name === 'tb_grass_sandy' && !j.images.some(i => i.name === 'tb_grass'), `glb grass image ${img.name}`);
  return say;
});

lines.push('', failed ? `<span class="bad">${failed} failed</span>, ${passed} passed` : `<span class="ok">all ${passed} passed</span>`);
out.innerHTML = lines.join('\n');
window.__tools = { grassOnPaving, checkMeshes };          // for checking a particular project from the console
window.__results = { passed, failed, done: true };
