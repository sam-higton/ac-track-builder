// Turns a project into a Scene: named triangle meshes plus the spawn / timing points.
// The same Scene feeds the 3D preview, the kn5 writer and the glb writer.

import { PavedField, BaseHeight } from './field.js';
import { buildRoad, buildEdgeLines, computeKerbs, buildKerbs, mainEdges, buildStart, pitExtents, buildPit, buildVerge, autoBarrierRuns,
  buildRubber, buildWear, tintOverlay, armcoRails } from './road.js';
import { racingLine } from './line.js';
import { buildTerrain } from './terrain.js';
import { makeGround } from './ground.js';
import { areaIndex, buildAreas } from './areas.js';
import { manualBarrierRuns, buildBarrierMeshes, BARRIER_HEIGHT } from './barriers.js';
import { buildItems, buildPitGarages } from './scenery.js';
import { buildCar } from './car.js';
import { MeshBuilder, meshBounds } from './mesh.js';
import { projectToPath, sampleAt, pathAt } from './spline.js';
import { roadPoint } from './track.js';
import { paintedAreas } from './model.js';
import { serviceAreas, otherLayoutAreas, gateRuns } from './roads.js';
import { EDGE_BAND, EDGE_FADE, edgeThinned } from './trees.js';
import { groundSkin } from './textures.js';

export { deriveTrack } from './track.js';

/**
 * @param project  the model
 * @param D        deriveTrack(project)
 * @param opts     { maxTerrainVerts } — the live preview caps terrain detail; exports leave it unset
 */
export function buildScene(project, D, opts = {}) {
  const scene = {
    meshes: [], dummies: [],
    // barriers: the automatic ones, [{ type, loop, line: [x, z, ...] }]; garage: outline of the pit building [x, z, ...]
    overlay: { kerbs: [], barriers: [], grid: [], boxes: [], terrain: null, garage: null, trees: {}, treeCounts: [] },      // treeCounts[i]: trees planted in project.areas[i]
    info: { length: 0, width: 0, pitboxes: 0, clockwise: true, tris: 0, verts: 0, rails: 0 },
    warnings: [...D.warnings],
    bounds: { min: [-50, 0, -50], max: [50, 0, 50] },
    // which pictures the ground's materials (grass, tint, wear) show: {} for green grass (see groundSkin)
    skin: groundSkin(project.terrain.ground)
  };
  let base = null;
  // Alpha-blended meshes, bottom layer first: grass tint, worn verge, rubber, then what you see through
  // (catch fences). They go after every solid mesh: nothing sorts them later.
  const tints = [], wear = new MeshBuilder(), rubber = [], see = [];

  if (D.ok) {
    const P = D.path;
    scene.meshes.push(...buildRoad(D));
    if (D.closed && project.extras.groove) { const r = buildRubber(project, D, racingLine(D)); rubber.push(...r.meshes, ...r.skids); }
    if (project.extras.lines) scene.meshes.push(...buildEdgeLines(D));

    let pitExt = null, pitField = null;
    if (D.pit) {
      pitExt = pitExtents(D.pit);
      pitField = new PavedField();
      pitField.addRibbon(D.pit.path, pitExt.extL, pitExt.extR);
    }
    const kerbs = computeKerbs(project, D, pitField);
    const edges = mainEdges(D, kerbs);
    const kerbGeo = buildKerbs(D, kerbs);
    scene.meshes.push(...kerbGeo.meshes);
    scene.overlay.kerbs = kerbGeo.overlay;

    const fieldMain = new PavedField();
    fieldMain.addRibbon(P, edges.L.ext, edges.R.ext);
    const field = new PavedField();
    field.addRibbon(P, edges.L.ext, edges.R.ext);
    if (D.pit) field.addRibbon(D.pit.path, pitExt.extL, pitExt.extR);
    base = new BaseHeight(D, 4);
    // Painted ground: the runoff and gravel drawn by hand, then service roads and the other layouts' roads.
    const runoff = paintedAreas(project);
    const painted = [...runoff, ...otherLayoutAreas(project), ...serviceAreas(project)];
    const sink = areaIndex(painted);                          // is a point on painted ground?
    // (barriers go round runoff and gravel only: a road that leaves the track passes through them)
    const ctx = { field, fieldMain, base, edges, pitGeo: null, sink, runoff: runoff.length === painted.length ? sink : areaIndex(runoff) };

    if (D.closed) {
      const st = buildStart(project, D);
      scene.meshes.push(...st.meshes);
      scene.dummies.push(...st.dummies);
      scene.overlay.grid = st.grid;
    }
    if (D.pit) {
      const pg = buildPit(project, D, ctx);
      ctx.pitGeo = pg;
      scene.meshes.push(...pg.meshes);
      scene.dummies.push(...pg.dummies);
      scene.overlay.boxes = pg.boxes;
    }
    // AC puts the car in a pit box for Practice, so there must always be some: fall back to the grid slots.
    if (D.closed && !scene.dummies.some(d => d.name.startsWith('AC_PIT_'))) {
      for (const d of scene.dummies.filter(q => q.name.startsWith('AC_START_'))) {
        scene.dummies.push({ ...d, name: d.name.replace('AC_START_', 'AC_PIT_') });
      }
      if (project.pit.enabled) scene.warnings.push('No pit boxes fit in the pit lane, so cars will leave the pits from the grid slots.');
    }

    let terrain = null;
    if (project.terrain.enabled) {
      const mb = new MeshBuilder(), V = project.terrain.verge;
      for (const edge of [edges.L, edges.R]) buildWear(wear, edge, buildVerge(mb, edge, V, field, base, pitField, sink), P.ds, D.length);
      if (ctx.pitGeo) { buildVerge(mb, ctx.pitGeo.inner, V, field, base, null, sink); buildVerge(mb, ctx.pitGeo.outer, V, field, base, null, sink); }
      const verges = mb.build('1GRASS_verge', 'grass', { physical: true, maxTris: 3000 });
      scene.meshes.push(...verges);
      verges.forEach((m, k) => { const t = tintOverlay(`grass_tint_verge_${k}`, m, sink); if (t) tints.push(t); });

      terrain = buildTerrain(project, D, ctx, { maxVerts: opts.maxTerrainVerts });
      scene.meshes.push(...terrain.meshes);
      tints.push(...terrain.tints);
      scene.overlay.terrain = terrain.bounds;
      scene.info.terrainCell = terrain.cell;    // larger than asked for when the area was too big for the vertex budget
    }
    // Everything below stands on the ground as it now is.
    ctx.ground = makeGround(project, D, ctx, terrain ? terrain.heightAt : null);
    if (painted.length) scene.meshes.push(...buildAreas(project, painted, ctx, terrain ? terrain.grid : null));

    let runs = project.extras.barriers ? autoBarrierRuns(project, D, ctx) : [];
    // a service road gets a way through the automatic barriers (ones drawn by hand stay as drawn)
    const gate = runs.length && project.roads.length ? areaIndex(serviceAreas(project, 2)) : null;
    if (gate) runs = gateRuns(runs, gate);
    for (const r of runs) for (const p of r.pts) p.g = ctx.ground.at(p.x, p.z);
    scene.overlay.barriers = runs.map(r => ({ type: r.type, loop: r.loop, line: r.pts.flatMap(p => [p.x, p.z]) }));
    runs.push(...manualBarrierRuns(project, D, ctx));
    if (runs.length) {
      const bar = buildBarrierMeshes(runs, project.extras.barrierHeight);
      scene.meshes.push(...bar.solid);
      see.push(...bar.see);
      if (runs.some(r => !BARRIER_HEIGHT[r.type])) scene.info.rails = armcoRails(project.extras.barrierHeight);
    }
    if (D.pit && D.pit.garage && ctx.pitGeo) {
      const g = buildPitGarages(D, ctx.pitGeo, fieldMain);
      scene.meshes.push(...g.meshes);
      scene.overlay.garage = g.outline;
      if (g.warning) scene.warnings.push(g.warning);
    }
    if (project.items.length || project.areas.length > runoff.length) {
      // woods that are thin inside need to know how far each tree is from the track, well beyond what ctx.field sees
      const reach = Math.max(6, project.extras.barrierDist + 2.5) + EDGE_BAND + EDGE_FADE + 4;
      const paving = project.areas.some(a => a.kind === 'trees' && edgeThinned(a)) ? pavingDistance(P, edges, D.pit, pitExt, reach) : null;
      scene.meshes.push(...buildItems(project, ctx.ground, { painted: sink, planted: scene.overlay.trees, counts: scene.overlay.treeCounts, paving, warn: text => scene.warnings.push(text) }));
    }
    scene.meshes.push(...tints, ...wear.build('edge_wear', 'wear', { decal: true, alpha: true, maxTris: 6000 }), ...rubber, ...see);

    let wsum = 0;
    for (let i = 0; i < P.n; i++) wsum += D.W[i];
    scene.info.length = D.length;
    scene.info.width = wsum / P.n;
    scene.info.clockwise = D.clockwise;
    const starts = scene.dummies.filter(d => d.name.startsWith('AC_START_')).length;
    const pits = scene.dummies.filter(d => d.name.startsWith('AC_PIT_')).length;
    scene.info.pitboxes = Math.min(starts, pits);
  }

  if (scene.meshes.length) scene.bounds = meshBounds(scene.meshes);
  if (project.car.visible) scene.meshes.push(...buildCar(project.car.preset, carPose(project, D, base)));

  // Unique names (AC and Blender both cope better), then totals.
  const seen = new Map();
  for (const m of scene.meshes) {
    const c = seen.get(m.name) || 0;
    seen.set(m.name, c + 1);
    if (c) m.name = `${m.name}_${c}`;
    scene.info.tris += m.idx.length / 3;
    scene.info.verts += m.pos.length / 3;
  }
  return scene;
}

/** Where the reference car sits: on the road surface (pitched and rolled with it) or level on the ground. */
/**
 * (x, z) -> metres outside the paving of the track and pit lane, right for points up to `reach`
 * metres away (further off it may say Infinity). The centre lines are taken every 6 m or so: this
 * is for placing trees, not for anything that has to meet the road.
 */
function pavingDistance(P, edges, pit, pitExt, reach) {
  const field = new PavedField(reach);
  const add = (path, extL, extR) => {
    const step = Math.max(1, Math.round(6 / path.ds)), at = [];
    for (let i = 0; i < path.n; i += step) at.push(i);
    if (!path.closed && at[at.length - 1] !== path.n - 1) at.push(path.n - 1);
    const pick = arr => Float64Array.from(at, i => arr[i]);
    field.addRibbon({ n: at.length, closed: path.closed, x: pick(path.x), z: pick(path.z) }, pick(extL), pick(extR));
  };
  add(P, edges.L.ext, edges.R.ext);
  if (pit) add(pit.path, pitExt.extL, pitExt.extR);
  return (x, z) => field.dist(x, z);
}

export function carPose(project, D, base) {
  const car = project.car;
  const flat = [Math.cos(car.heading), 0, Math.sin(car.heading)];
  let pos = [car.x, 0, car.z], up = [0, 1, 0];
  if (D.ok) {
    const P = D.path, pr = projectToPath(P, car.x, car.z);
    const half = sampleAt(P, D.half, pr.s);
    if (Math.abs(pr.d) <= half + 0.5) {
      const q = pathAt(P, pr.s);
      const lerp = arr => arr[q.i] + (arr[q.b] - arr[q.i]) * q.f;
      const cosB = lerp(D.cosB), sinB = lerp(D.sinB), slope = lerp(D.slope);
      pos = roadPoint(D, pr.s, pr.d / (cosB || 1));
      const tl = Math.hypot(1, slope), T = [q.tx / tl, slope / tl, q.tz / tl], Lv = [q.nx * cosB, sinB, q.nz * cosB];
      up = norm(cross(T, Lv));
    } else if (base) {
      pos[1] = base.eval(car.x, car.z);
    }
  }
  const dot = flat[0] * up[0] + flat[1] * up[1] + flat[2] * up[2];
  const fwd = norm([flat[0] - up[0] * dot, flat[1] - up[1] * dot, flat[2] - up[2] * dot]);
  const left = norm(cross(up, fwd));
  return { pos, fwd, left, up };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
