// Map reference: coordinates pasted from the Google Maps website, Web Mercator tile maths, and the two
// things fetched from the internet on request: a satellite picture to trace over and terrain heights.
//
// Google's own pictures and heights are not used: its terms do not allow copying them into another
// program or tracing from them. The picture comes from Esri World Imagery and the heights from the
// open Terrain Tiles data set; both are fetched only when the user presses the button for them, and
// the only thing sent is which map tiles are wanted (that is, where the track is).

import { sampleAt } from './spline.js';

export const IMAGERY = {
  name: 'Esri World Imagery',
  // blankTile=false: answer "not found" rather than a "map data not yet available" picture
  url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`,
  maxZoom: 19,
  credit: 'Imagery © Esri and its data providers'
};
export const TERRAIN = {
  name: 'Terrain Tiles',
  url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
  maxZoom: 15,
  credit: 'Heights: Terrain Tiles (Mapzen, hosted by AWS Open Data)'
};
export const MAP_MAX_PX = 4096;
const TILE = 256;

// ------------------------------------------------------------------ reading pasted coordinates
const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
const valid = (lat, lng, zoom = null) => (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180 ? { lat, lng, zoom } : null);

/**
 * Coordinates as the Google Maps website gives them: "52.0733, -1.0147" (right-click, copy), a link
 * from the address bar (…/@52.0733,-1.0147,16z or …!3d52.0733!4d-1.0147), or degrees-minutes-seconds
 * (52°04'23.9"N 1°00'52.9"W). -> { lat, lng, zoom } (zoom only from links that carry one) or null.
 */
export function parseCoordinates(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  let m;
  if (/https?:\/\/|google\.[a-z.]+\/maps|maps\.google\./i.test(s)) {
    // the middle of the view, as shown in the address bar
    if ((m = new RegExp(`@${NUM},${NUM}(?:,(\\d+(?:\\.\\d+)?)z)?`).exec(s))) return valid(+m[1], +m[2], m[3] ? +m[3] : null);
    // the pin of a place
    if ((m = new RegExp(`!3d${NUM}!4d${NUM}`).exec(s))) return valid(+m[1], +m[2]);
    if ((m = new RegExp(`[?&](?:q|query|ll|sll|center|destination|daddr)=(?:loc:)?${NUM}(?:,|%2C)(?:\\+|%20)?${NUM}`, 'i').exec(s))) return valid(+m[1], +m[2]);
    return null;
  }
  // degrees, minutes and (optionally) seconds with a compass letter, in either order
  const dms = [...s.matchAll(/(\d{1,3})\s*[°º]\s*(\d{1,2}(?:\.\d+)?)\s*['′’]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:"|″|”|''))?\s*([NSEW])/gi)];
  if (dms.length === 2) {
    let lat = null, lng = null;
    for (const d of dms) {
      const v = +d[1] + +d[2] / 60 + (d[3] ? +d[3] / 3600 : 0), letter = d[4].toUpperCase();
      if (letter === 'N' || letter === 'S') lat = letter === 'S' ? -v : v; else lng = letter === 'W' ? -v : v;
    }
    return lat == null || lng == null ? null : valid(lat, lng);
  }
  // decimal degrees with compass letters: "52.0733° N, 1.0147° W" or "N 52.0733, W 1.0147"
  const after = [...s.matchAll(/(\d{1,3}(?:\.\d+)?)\s*[°º]?\s*([NSEW])\b/gi)], before = [...s.matchAll(/\b([NSEW])\s*(\d{1,3}(?:\.\d+)?)/gi)];
  const lettered = after.length === 2 ? after.map(d => [+d[1], d[2]]) : before.length === 2 ? before.map(d => [+d[2], d[1]]) : null;
  if (lettered) {
    let lat = null, lng = null;
    for (const [v, l] of lettered) { const letter = l.toUpperCase(); if (letter === 'N' || letter === 'S') lat = letter === 'S' ? -v : v; else lng = letter === 'W' ? -v : v; }
    return lat == null || lng == null ? null : valid(lat, lng);
  }
  // a plain pair, latitude first
  if ((m = new RegExp(`^[\\s(\\[]*${NUM}\\s*°?\\s*[,;\\s]\\s*${NUM}\\s*°?[\\s)\\]]*$`).exec(s))) return valid(+m[1], +m[2]);
  return null;
}

// ------------------------------------------------------------------ Web Mercator
const EQUATOR = 2 * Math.PI * 6378137;          // metres round the equator
/** Metres on the ground per map pixel at this latitude and zoom. */
export const groundRes = (lat, z) => EQUATOR * Math.cos(lat * Math.PI / 180) / (TILE * 2 ** z);
/** Position in the world-wide pixel grid of a zoom level (x right from 180°W, y down from 85°N). */
export function worldPx(lat, lng, z) {
  const n = TILE * 2 ** z, sin = Math.sin(lat * Math.PI / 180);
  return [(lng + 180) / 360 * n, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n];
}
export function pxToLatLng(px, py, z) {
  const n = TILE * 2 ** z;
  return [Math.atan(Math.sinh(Math.PI * (1 - 2 * py / n))) * 180 / Math.PI, px / n * 360 - 180];
}

/** The most detailed zoom at which `size` metres still fits in `maxPx` pixels. */
export function imageryZoom(lat, size, maxPx = MAP_MAX_PX, maxZoom = IMAGERY.maxZoom) {
  let z = maxZoom;
  while (z > 1 && size / groundRes(lat, z) > maxPx) z--;
  return z;
}

/** Which tiles make a square picture `size` metres across centred on a place, and where it sits in the pixel grid. */
export function planMap(lat, lng, size, z = imageryZoom(lat, size)) {
  const res = groundRes(lat, z), [cx, cy] = worldPx(lat, lng, z);
  const w = Math.max(TILE, Math.min(MAP_MAX_PX, Math.round(size / res))), x0 = Math.round(cx - w / 2), y0 = Math.round(cy - w / 2);
  const tiles = [], n = 2 ** z;
  for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + w - 1) / TILE); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + w - 1) / TILE); tx++) tiles.push({ x: ((tx % n) + n) % n, y: ty, px: tx * TILE - x0, py: ty * TILE - y0 });
  }
  const [clat, clng] = pxToLatLng(x0 + w / 2, y0 + w / 2, z);      // the middle of the picture after rounding to whole pixels
  return { z, x0, y0, width: w, height: w, tiles, lat: clat, lng: clng, mpp: groundRes(clat, z) };
}

// ------------------------------------------------------------------ where the editor's metres are on the Earth
// A map reference carries geo = { lat, lng, mpp }: where the middle of the picture is, and how many real
// metres one of its pixels covers. The picture may since have been moved, turned or rescaled in the editor;
// reference.mpp / geo.mpp is the map scale (1 = life size).
const GEO_Z = 20;
export const mapScale = ref => (ref && ref.geo ? ref.mpp / ref.geo.mpp : 1);

export function worldToLatLng(ref, x, z) {
  const k = mapScale(ref), a = -ref.rotation * Math.PI / 180, dx = x - ref.x, dz = z - ref.z;
  const east = (dx * Math.cos(a) - dz * Math.sin(a)) / k, south = (dx * Math.sin(a) + dz * Math.cos(a)) / k;
  const [cx, cy] = worldPx(ref.geo.lat, ref.geo.lng, GEO_Z), r = groundRes(ref.geo.lat, GEO_Z);
  return pxToLatLng(cx + east / r, cy + south / r, GEO_Z);
}
export function latLngToWorld(ref, lat, lng) {
  const k = mapScale(ref), a = ref.rotation * Math.PI / 180;
  const [cx, cy] = worldPx(ref.geo.lat, ref.geo.lng, GEO_Z), [px, py] = worldPx(lat, lng, GEO_Z), r = groundRes(ref.geo.lat, GEO_Z);
  const east = (px - cx) * r * k, south = (py - cy) * r * k;
  return [ref.x + east * Math.cos(a) - south * Math.sin(a), ref.z + east * Math.sin(a) + south * Math.cos(a)];
}

// ------------------------------------------------------------------ fetching tiles
async function fetchBlob(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.status === 404) return null;                       // no such tile: not worth asking again
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.blob();
    } catch (err) {
      if (attempt >= 1) throw err;
      await new Promise(done => setTimeout(done, 400));
    }
  }
}
async function pool(items, limit, worker) {
  let next = 0;
  const run = async () => { while (next < items.length) { const i = next++; await worker(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}
const offline = () => new Error('The map server could not be reached. Check the internet connection and try again.');

/**
 * Fetch and stitch a satellite picture. -> { dataUrl, width, height, lat, lng, mpp, zoom, missing }
 * Where the most detailed zoom has no pictures (it happens away from towns) it steps out and tries again.
 */
export async function loadSatellite({ lat, lng, size, onProgress }) {
  let z = imageryZoom(lat, size), last = null;
  for (let attempt = 0; attempt < 4 && z >= 3; attempt++, z--) {
    const plan = planMap(lat, lng, size, z), blobs = new Array(plan.tiles.length).fill(null);
    let done = 0, errors = 0;
    await pool(plan.tiles, 6, async (t, i) => {
      try { blobs[i] = await fetchBlob(IMAGERY.url(z, t.x, t.y)); } catch (err) { errors++; }
      if (onProgress) onProgress(++done, plan.tiles.length);
    });
    if (errors === plan.tiles.length) throw offline();
    const got = blobs.filter(Boolean), sizes = new Map();
    for (const b of got) sizes.set(b.size, (sizes.get(b.size) || 0) + 1);
    const same = Math.max(0, ...sizes.values());               // "no data" pictures are all the same file
    const empty = got.length < plan.tiles.length * 0.6 || (got.length >= 9 && same >= got.length * 0.4);
    last = { plan, blobs, missing: plan.tiles.length - got.length };
    if (!empty || !got.length) break;
  }
  if (!last || last.missing === last.plan.tiles.length) throw new Error('There is no satellite picture for that place.');
  const { plan, blobs } = last;
  const canvas = document.createElement('canvas');
  canvas.width = plan.width; canvas.height = plan.height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#6b6f76'; g.fillRect(0, 0, plan.width, plan.height);
  for (let i = 0; i < plan.tiles.length; i++) {
    if (!blobs[i]) continue;
    try { const bmp = await createImageBitmap(blobs[i]); g.drawImage(bmp, plan.tiles[i].px, plan.tiles[i].py); if (bmp.close) bmp.close(); }
    catch (err) { last.missing++; }
  }
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.86), width: plan.width, height: plan.height, lat: plan.lat, lng: plan.lng, mpp: plan.mpp, zoom: plan.z, missing: last.missing };
}

/** Height in metres from one Terrarium pixel. */
export const terrariumHeight = (r, g, b) => r * 256 + g + b / 256 - 32768;

async function decodeTerrarium(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas'); c.width = TILE; c.height = TILE;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  const d = g.getImageData(0, 0, TILE, TILE).data, out = new Float32Array(TILE * TILE);
  for (let i = 0; i < out.length; i++) out[i] = terrariumHeight(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
  return out;
}

/** Which terrain tiles cover a list of places (flat [lat, lng, lat, lng…]) and at which zoom. */
export function planHeights(pts, maxTiles = 60) {
  const count = pts.length / 2;
  for (let z = TERRAIN.maxZoom; ; z--) {
    const need = new Map(), n = 2 ** z;
    for (let i = 0; i < count; i++) {
      const [gx, gy] = worldPx(pts[i * 2], pts[i * 2 + 1], z), u = Math.floor(gx - 0.5), v = Math.floor(gy - 0.5);
      for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
        const tx = Math.floor((u + a) / TILE), ty = Math.max(0, Math.min(n - 1, Math.floor((v + b) / TILE)));
        need.set(`${tx}/${ty}`, { x: ((tx % n) + n) % n, y: ty, key: `${tx}/${ty}` });
      }
    }
    if (need.size <= maxTiles || z <= 8) return { z, tiles: [...need.values()] };
  }
}

/** Heights at a list of places from a function giving the height of one pixel of the world grid at zoom z. */
export function sampleHeights(pts, z, pixel) {
  const count = pts.length / 2, out = new Float64Array(count), top = TILE * 2 ** z - 1;
  for (let i = 0; i < count; i++) {
    const [gx, gy] = worldPx(pts[i * 2], pts[i * 2 + 1], z), u = gx - 0.5, v = gy - 0.5;       // pixel centres
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    const y = k => Math.max(0, Math.min(top, y0 + k));
    const h00 = pixel(x0, y(0)), h10 = pixel(x0 + 1, y(0)), h01 = pixel(x0, y(1)), h11 = pixel(x0 + 1, y(1));
    out[i] = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
  }
  return out;
}

/** Real heights above sea level at a list of places. -> { heights, zoom, res (metres per height sample) } */
export async function loadHeights(pts, onProgress) {
  const plan = planHeights(pts), tiles = new Map();
  let done = 0, failed = 0;
  await pool(plan.tiles, 6, async t => {
    try {
      const blob = await fetchBlob(TERRAIN.url(plan.z, t.x, t.y));
      if (blob) tiles.set(t.key, await decodeTerrarium(blob)); else failed++;
    } catch (err) { failed++; }
    if (onProgress) onProgress(++done, plan.tiles.length);
  });
  if (failed === plan.tiles.length) throw offline();
  if (failed) throw new Error('Some of the terrain heights could not be downloaded. Try again.');
  const pixel = (px, py) => tiles.get(`${Math.floor(px / TILE)}/${Math.floor(py / TILE)}`)[(py & 255) * TILE + (px & 255)];
  return { heights: sampleHeights(pts, plan.z, pixel), zoom: plan.z, res: groundRes(pts[0], plan.z) };
}

// ------------------------------------------------------------------ heights -> the track's nodes
function average(arr, closed, half) {
  const n = arr.length, out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0, c = 0;
    for (let k = -half; k <= half; k++) {
      let j = i + k;
      if (closed) j = ((j % n) + n) % n; else if (j < 0 || j >= n) continue;
      sum += arr[j]; c++;
    }
    out[i] = sum / c;
  }
  return out;
}

/**
 * Node elevations from real heights at every sample of the path. Terrain data is coarse and noisy, so the
 * profile is smoothed over `smooth` metres either way first; the lowest point of the lap becomes 0 and the
 * rest is multiplied by `scale` so that slopes stay as steep as they really are on a scaled track.
 * -> { nodes: [elevation per node], rise }
 */
export function nodeElevations(P, heights, scale = 1, smooth = 20) {
  const half = Math.max(1, Math.round(smooth / P.ds));
  const h = average(average(heights, P.closed, half), P.closed, half);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < h.length; i++) { if (h[i] < lo) lo = h[i]; if (h[i] > hi) hi = h[i]; }
  const nodes = [];
  for (let j = 0; j < P.nodeCount; j++) nodes.push(Math.round((sampleAt(P, h, P.nodeS[j]) - lo) * scale * 100) / 100);
  return { nodes, rise: (hi - lo) * scale, lowest: lo };
}
