// Assetto Corsa .kn5 model writer (and a reader, used by the tests).
//
// Layout, checked against Kunos' own tracks and the AcTools / Blender-exporter sources:
//   "sc6969", int32 version (5; version 6 adds one extra int32)
//   textures:  int32 count, then { int32 active, string name, int32 size, bytes }
//   materials: int32 count, then { string name, string shader, u8 blend, u8 alphaTested, int32 depthMode,
//              int32 n, n x { string name, float A, 36 bytes B/C/D }, int32 n, n x { string slot, int32 index, string texture } }
//   nodes (depth first): int32 class (1 dummy, 2 mesh), string name, int32 children, u8 active, then
//     dummy: 16 floats, rows = local X, Y, Z axes then translation
//     mesh:  u8 castShadows, u8 visible, u8 transparent, int32 vertexCount, vertices (pos3 normal3 uv2 tangent3),
//            int32 indexCount, uint16 indices, int32 material, int32 layer, float lodIn, float lodOut,
//            bounding sphere (centre3, radius), u8 renderable
// Strings are an int32 byte length followed by UTF-8. Everything is little-endian.
// Space is right-handed, Y up, counter-clockwise front faces, UV origin top-left.

class BinWriter {
  constructor(cap = 1 << 20) {
    this.buf = new ArrayBuffer(cap); this.dv = new DataView(this.buf); this.u8a = new Uint8Array(this.buf); this.pos = 0;
    this.enc = new TextEncoder();
  }
  need(n) {
    if (this.pos + n <= this.buf.byteLength) return;
    let cap = this.buf.byteLength * 2;
    while (cap < this.pos + n) cap *= 2;
    const nb = new ArrayBuffer(cap);
    new Uint8Array(nb).set(this.u8a.subarray(0, this.pos));
    this.buf = nb; this.dv = new DataView(nb); this.u8a = new Uint8Array(nb);
  }
  u8(v) { this.need(1); this.dv.setUint8(this.pos, v); this.pos += 1; }
  u16(v) { this.need(2); this.dv.setUint16(this.pos, v, true); this.pos += 2; }
  i32(v) { this.need(4); this.dv.setInt32(this.pos, v, true); this.pos += 4; }
  f32(v) { this.need(4); this.dv.setFloat32(this.pos, v, true); this.pos += 4; }
  bytes(b) { this.need(b.length); this.u8a.set(b, this.pos); this.pos += b.length; }
  str(s) { const b = this.enc.encode(s); this.i32(b.length); this.bytes(b); }
  finish() { return this.u8a.slice(0, this.pos); }
}

const SHADER_PROPS = [['ksAmbient', 0.35], ['ksDiffuse', 0.4], ['ksSpecular', 0.05], ['ksSpecularEXP', 15], ['ksEmissive', 0], ['ksAlphaRef', 0]];

/**
 * @param model {
 *   root: string,
 *   textures:  [{ name, data: Uint8Array }],
 *   materials: [{ name, shader?, texture: string | null, props?: [[name, value]],
 *                 blend?: 0 opaque | 1 alpha blend, alphaTested?: texels below ksAlphaRef are cut out,
 *                 depth?: 0 normal | 1 test but do not write }],
 *   meshes:    [{ name, material: index, pos, nrm, uv, idx, shadows, renderable? (false = collision only),
 *                 transparent? (drawn after the solid meshes, sorted: for things you see through) }],
 *   dummies:   [{ name, pos, fwd, left }]            // level frames: up = +Y
 * }
 * Alpha-blended decals follow what Kunos' tracks do for their rubber grooves: shader ksPerPixelAlpha,
 * blend 1, depth 1, listed after every solid mesh. See-through objects (catch fences) are ksPerPixel, blend 1, on meshes
 * flagged transparent; cut-outs (trees) are ksPerPixelAT, alpha tested, ksAlphaRef 0.5. Collision-only walls are meshes with renderable 0.
 * If info is given, info.rootNameAt receives the byte offset of the root node's name in the result.
 */
export function writeKn5(model, info) {
  const w = new BinWriter();
  w.bytes(new TextEncoder().encode('sc6969'));
  w.i32(5);

  w.i32(model.textures.length);
  for (const t of model.textures) { w.i32(1); w.str(t.name); w.i32(t.data.length); w.bytes(t.data); }

  w.i32(model.materials.length);
  for (const m of model.materials) {
    w.str(m.name);
    w.str(m.shader || 'ksPerPixel');
    w.u8(m.blend ? 1 : 0);
    w.u8(m.alphaTested ? 1 : 0);
    w.i32(m.depth ? 1 : 0);
    const props = m.props || SHADER_PROPS;
    w.i32(props.length);
    for (const [name, value] of props) { w.str(name); w.f32(value); for (let k = 0; k < 9; k++) w.f32(0); }
    if (m.texture) { w.i32(1); w.str('txDiffuse'); w.i32(0); w.str(m.texture); } else w.i32(0);
  }

  // root dummy holding every mesh and dummy
  w.i32(1); if (info) info.rootNameAt = w.pos + 4;
  w.str(model.root); w.i32(model.meshes.length + model.dummies.length); w.u8(1);
  for (const v of [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) w.f32(v);

  for (const m of model.meshes) {
    const vc = m.pos.length / 3;
    if (vc > 65535) throw new Error(`Mesh ${m.name} has ${vc} vertices; kn5 allows 65535 per mesh.`);
    w.i32(2); w.str(m.name); w.i32(0); w.u8(1);
    w.u8(m.shadows ? 1 : 0); w.u8(1); w.u8(m.transparent ? 1 : 0);
    w.i32(vc);
    w.need(vc * 44);
    const dv = w.dv, p = m.pos, nn = m.nrm, uv = m.uv;
    let o = w.pos;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < vc; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const nx = nn[i * 3], ny = nn[i * 3 + 1], nz = nn[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      // tangent: world X (or Z for faces looking along X) made perpendicular to the normal
      let tx = 1, ty = 0, tz = 0;
      if (Math.abs(nx) > 0.9) { tx = 0; tz = 1; }
      const d = tx * nx + ty * ny + tz * nz;
      tx -= nx * d; ty -= ny * d; tz -= nz * d;
      const tl = Math.hypot(tx, ty, tz) || 1;
      dv.setFloat32(o, x, true); dv.setFloat32(o + 4, y, true); dv.setFloat32(o + 8, z, true);
      dv.setFloat32(o + 12, nx, true); dv.setFloat32(o + 16, ny, true); dv.setFloat32(o + 20, nz, true);
      dv.setFloat32(o + 24, uv[i * 2], true); dv.setFloat32(o + 28, uv[i * 2 + 1], true);
      dv.setFloat32(o + 32, tx / tl, true); dv.setFloat32(o + 36, ty / tl, true); dv.setFloat32(o + 40, tz / tl, true);
      o += 44;
    }
    w.pos = o;
    w.i32(m.idx.length);
    w.need(m.idx.length * 2);
    for (let i = 0; i < m.idx.length; i++) { w.dv.setUint16(w.pos, m.idx[i], true); w.pos += 2; }
    w.i32(m.material);
    w.i32(0);                 // layer
    w.f32(0); w.f32(0);       // lodIn, lodOut
    w.f32((minX + maxX) / 2); w.f32((minY + maxY) / 2); w.f32((minZ + maxZ) / 2);
    w.f32(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2);
    w.u8(m.renderable === false ? 0 : 1);
  }

  for (const d of model.dummies) {
    w.i32(1); w.str(d.name); w.i32(0); w.u8(1);
    const l = d.left, f = d.fwd, p = d.pos;
    for (const v of [l[0], l[1], l[2], 0, 0, 1, 0, 0, f[0], f[1], f[2], 0, p[0], p[1], p[2], 1]) w.f32(v);
  }
  return w.finish();
}

/** Parse a kn5 back into a plain structure. Throws if the layout does not hold. */
export function readKn5(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder();
  let o = 0;
  const u8 = () => dv.getUint8(o++);
  const i32 = () => { const v = dv.getInt32(o, true); o += 4; return v; };
  const f32 = () => { const v = dv.getFloat32(o, true); o += 4; return v; };
  const str = () => { const n = i32(); if (n < 0 || o + n > bytes.length) throw new Error('bad string length'); const s = dec.decode(bytes.subarray(o, o + n)); o += n; return s; };
  if (dec.decode(bytes.subarray(0, 6)) !== 'sc6969') throw new Error('not a kn5 file');
  o = 6;
  const version = i32();
  if (version > 5) i32();
  const textures = [];
  for (let n = i32(), i = 0; i < n; i++) { const active = i32(), name = str(), size = i32(); textures.push({ active, name, size, head: dec.decode(bytes.subarray(o, o + 4)) }); o += size; }
  const materials = [];
  for (let n = i32(), i = 0; i < n; i++) {
    const m = { name: str(), shader: str(), blend: u8(), alphaTested: u8(), depth: i32(), props: {}, textures: {} };
    for (let pc = i32(), k = 0; k < pc; k++) { const name = str(); m.props[name] = f32(); o += 36; }
    for (let tc = i32(), k = 0; k < tc; k++) { const slot = str(); i32(); m.textures[slot] = str(); }
    materials.push(m);
  }
  const meshes = [], dummies = [];
  let root = null;
  const node = depth => {
    const cls = i32(), name = str(), children = i32(), active = u8();
    if (cls === 1) {
      const m = []; for (let k = 0; k < 16; k++) m.push(f32());
      if (depth === 0) root = name; else dummies.push({ name, matrix: m });
    } else if (cls === 2) {
      const shadows = u8(), visible = u8(), transparent = u8(), vc = i32();
      const verts = new Float32Array(bytes.buffer.slice(bytes.byteOffset + o, bytes.byteOffset + o + vc * 44)); o += vc * 44;
      const ic = i32();
      const idx = new Uint16Array(bytes.buffer.slice(bytes.byteOffset + o, bytes.byteOffset + o + ic * 2)); o += ic * 2;
      const material = i32(), layer = i32(), lodIn = f32(), lodOut = f32();
      const sphere = [f32(), f32(), f32(), f32()], renderable = u8();
      meshes.push({ name, active, shadows, visible, transparent, vertexCount: vc, verts, idx, material, layer, lodIn, lodOut, sphere, renderable, children });
    } else throw new Error(`unsupported node class ${cls} at ${name}`);
    for (let c = 0; c < children; c++) node(depth + 1);
  };
  node(0);
  return { version, textures, materials, meshes, dummies, root, bytesLeft: bytes.length - o };
}
