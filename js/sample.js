// A small example circuit (about 1.6 km, clockwise, with elevation, banking and a pit lane).
// Used by "Open example" and by the tests.

import { newProject, normalize } from './model.js';
import { deriveTrack, generatePitNodes } from './track.js';
import { projectToPath } from './spline.js';

export function sampleProject() {
  const p = newProject();
  p.meta.name = 'Example Circuit';
  p.meta.description = 'Example made with AC Track Builder';
  p.meta.country = 'Nowhere';
  p.meta.city = 'Test Town';
  const nodes = [
    [-200, -120, 12, 0, 0], [0, -120, 12, 0, 0], [200, -120, 12, 0, 1],
    [300, -60, 11, 4, 3], [300, 60, 11, 4, 6], [200, 130, 10, 2, 8],
    [60, 90, 10, -3, 6], [-60, 150, 10, 2, 4], [-200, 140, 10, 0, 2],
    [-300, 60, 11, 3, 1], [-300, -50, 11, 3, 0]
  ];
  p.track.nodes = nodes.map(([x, z, width, camber, elevation]) => ({ x, z, width, camber, elevation, kerb: 'auto' }));
  p.track.closed = true;
  p.track.defaultWidth = 11;
  p.start.x = 0; p.start.z = -120;
  p.pit.side = 'right';
  const D = deriveTrack(p);
  const sEntry = projectToPath(D.path, -230, -120).s, sExit = projectToPath(D.path, 190, -120).s;
  p.pit.nodes = generatePitNodes(p, D, sEntry, sExit);
  p.pit.enabled = true;
  p.car.x = 40; p.car.z = -118; p.car.heading = 0;
  return normalize(p);
}
