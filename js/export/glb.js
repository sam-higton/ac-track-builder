// Binary glTF 2.0 (.glb) writer, for Blender (File > Import > glTF 2.0).
// The scene is already in glTF's convention: right-handed, Y up, metres, counter-clockwise fronts,
// UV origin top-left - so geometry is written unchanged. Spawn and timing points become empty nodes.

const srgbToLinear = c => Math.pow(c / 255, 2.2);

function quatFromAxes(x, y, z) {
  // rotation matrix whose columns are the local X, Y, Z axes
  const m00 = x[0], m10 = x[1], m20 = x[2], m01 = y[0], m11 = y[1], m21 = y[2], m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22;
  let qx, qy, qz, qw;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; qw = s / 4; qx = (m21 - m12) / s; qy = (m02 - m20) / s; qz = (m10 - m01) / s; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; qw = (m21 - m12) / s; qx = s / 4; qy = (m01 + m10) / s; qz = (m02 + m20) / s; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; qw = (m02 - m20) / s; qx = (m01 + m10) / s; qy = s / 4; qz = (m12 + m21) / s; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; qw = (m10 - m01) / s; qx = (m02 + m20) / s; qy = (m12 + m21) / s; qz = s / 4; }
  const l = Math.hypot(qx, qy, qz, qw) || 1;
  return [qx / l, qy / l, qz / l, qw / l];
}

/**
 * @param model {
 *   name: string,
 *   materials: [{ name, color: [r,g,b] 0-255, image?: index into images }],
 *   images:    [{ name, mime: 'image/png' | 'image/jpeg', data: Uint8Array }],
 *   meshes:    [{ name, material: index, pos, nrm, uv, idx }],
 *   dummies:   [{ name, pos, fwd, left }]
 * }
 */
export function writeGlb(model) {
  const chunks = [];
  let length = 0;
  const views = [], accessors = [];
  const addView = (data, target) => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const view = { buffer: 0, byteOffset: length, byteLength: bytes.byteLength };
    if (target) view.target = target;
    chunks.push(bytes);
    length += bytes.byteLength;
    const pad = (4 - (length % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
    views.push(view);
    return views.length - 1;
  };
  const addAccessor = (acc) => { accessors.push(acc); return accessors.length - 1; };

  const json = {
    asset: { version: '2.0', generator: 'AC Track Builder' },
    scene: 0,
    scenes: [{ name: model.name, nodes: [0] }],
    nodes: [{ name: model.name, children: [] }],
    meshes: [], materials: [], accessors, bufferViews: views, buffers: [{ byteLength: 0 }]
  };

  if (model.images.length) {
    json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    json.images = model.images.map(im => ({ name: im.name, mimeType: im.mime, bufferView: addView(im.data) }));
    json.textures = model.images.map((im, i) => ({ sampler: 0, source: i, name: im.name }));
  }
  json.materials = model.materials.map(m => {
    const pbr = { metallicFactor: 0, roughnessFactor: 0.9 };
    if (m.image != null) pbr.baseColorTexture = { index: m.image };
    else pbr.baseColorFactor = [srgbToLinear(m.color[0]), srgbToLinear(m.color[1]), srgbToLinear(m.color[2]), m.opacity ?? 1];
    const out = { name: m.name, pbrMetallicRoughness: pbr };
    if (m.blend || m.opacity != null) out.alphaMode = 'BLEND';      // decals whose texture alpha carries the pattern
    else if (m.cutout) { out.alphaMode = 'MASK'; out.alphaCutoff = 0.5; }      // trees
    return out;
  });

  for (const m of model.meshes) {
    const vc = m.pos.length / 3;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = m.pos[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
    const pos = addAccessor({ bufferView: addView(m.pos, 34962), componentType: 5126, count: vc, type: 'VEC3', min, max });
    const nrm = addAccessor({ bufferView: addView(m.nrm, 34962), componentType: 5126, count: vc, type: 'VEC3' });
    const uv = addAccessor({ bufferView: addView(m.uv, 34962), componentType: 5126, count: vc, type: 'VEC2' });
    const small = vc <= 65535;
    const idxData = small ? Uint16Array.from(m.idx) : (m.idx instanceof Uint32Array ? m.idx : Uint32Array.from(m.idx));
    const idx = addAccessor({ bufferView: addView(idxData, 34963), componentType: small ? 5123 : 5125, count: m.idx.length, type: 'SCALAR' });
    json.meshes.push({ name: m.name, primitives: [{ attributes: { POSITION: pos, NORMAL: nrm, TEXCOORD_0: uv }, indices: idx, material: m.material, mode: 4 }] });
    json.nodes.push({ name: m.name, mesh: json.meshes.length - 1 });
    json.nodes[0].children.push(json.nodes.length - 1);
  }
  for (const d of model.dummies) {
    json.nodes.push({ name: d.name, translation: [d.pos[0], d.pos[1], d.pos[2]], rotation: quatFromAxes(d.left, [0, 1, 0], d.fwd) });
    json.nodes[0].children.push(json.nodes.length - 1);
  }
  json.buffers[0].byteLength = length;

  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const jsonBytes = new TextEncoder().encode(text);
  // (JSON here is plain ASCII apart from names; pad again if multi-byte characters broke the alignment)
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + length;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonBytes.length + i] = 0x20;
  let o = 20 + jsonBytes.length + jsonPad;
  dv.setUint32(o, length, true); dv.setUint32(o + 4, 0x004e4942, true);
  o += 8;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

/** Minimal reader used by the tests: returns the JSON and the binary chunk. */
export function readGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a glb file');
  const total = dv.getUint32(8, true);
  const jl = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error('first chunk is not JSON');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  const bo = 20 + jl;
  const bl = dv.getUint32(bo, true);
  if (dv.getUint32(bo + 4, true) !== 0x004e4942) throw new Error('second chunk is not BIN');
  return { json, bin: bytes.subarray(bo + 8, bo + 8 + bl), total, jsonLength: jl, binLength: bl };
}
