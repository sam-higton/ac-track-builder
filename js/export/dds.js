// Uncompressed 32-bit BGRA .dds with a full mip chain: the simplest texture format Assetto Corsa reads.

/** Halve an RGBA image. Colour is averaged weighted by alpha, so transparent texels do not darken the edges of decals. */
function halve(src, w, h) {
  const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    let r = 0, g = 0, b = 0, a = 0, pr = 0, pg = 0, pb = 0, cnt = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const sx = Math.min(w - 1, x * 2 + dx), sy = Math.min(h - 1, y * 2 + dy), o = (sy * w + sx) * 4, al = src[o + 3];
      r += src[o] * al; g += src[o + 1] * al; b += src[o + 2] * al; a += al;
      pr += src[o]; pg += src[o + 1]; pb += src[o + 2]; cnt++;
    }
    const o = (y * nw + x) * 4;
    if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; } else { out[o] = pr / cnt; out[o + 1] = pg / cnt; out[o + 2] = pb / cnt; }
    out[o + 3] = a / cnt;
  }
  return { w: nw, h: nh, data: out };
}

/** @param tex { w, h, data } straight RGBA, as textures.js makes them */
export function ddsFromPixels(tex) {
  const w = tex.w, h = tex.h;
  const levels = [tex];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const l = levels[levels.length - 1];
    levels.push(halve(l.data, l.w, l.h));
  }
  let total = 128;
  for (const l of levels) total += l.w * l.h * 4;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x20534444, true);            // 'DDS '
  dv.setUint32(4, 124, true);                   // header size
  dv.setUint32(8, 0x1 | 0x2 | 0x4 | 0x8 | 0x1000 | 0x20000, true);   // CAPS | HEIGHT | WIDTH | PITCH | PIXELFORMAT | MIPMAPCOUNT
  dv.setUint32(12, h, true);
  dv.setUint32(16, w, true);
  dv.setUint32(20, w * 4, true);                // pitch
  dv.setUint32(24, 0, true);                    // depth
  dv.setUint32(28, levels.length, true);        // mip count
  // 11 reserved dwords at 32..75
  dv.setUint32(76, 32, true);                   // pixel format size
  dv.setUint32(80, 0x40 | 0x1, true);           // RGB | ALPHAPIXELS
  dv.setUint32(84, 0, true);                    // fourCC
  dv.setUint32(88, 32, true);                   // bits per pixel
  dv.setUint32(92, 0x00ff0000, true);           // R
  dv.setUint32(96, 0x0000ff00, true);           // G
  dv.setUint32(100, 0x000000ff, true);          // B
  dv.setUint32(104, 0xff000000, true);          // A
  dv.setUint32(108, 0x1000 | 0x400000 | 0x8, true);   // TEXTURE | MIPMAP | COMPLEX
  let o = 128;
  for (const l of levels) {
    const d = l.data;
    for (let i = 0; i < d.length; i += 4) { out[o++] = d[i + 2]; out[o++] = d[i + 1]; out[o++] = d[i]; out[o++] = d[i + 3]; }
  }
  return out;
}

/** Read the size, mip count and first-level pixels back (used by the tests). */
export function readDds(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x20534444) throw new Error('not a dds file');
  const h = dv.getUint32(12, true), w = dv.getUint32(16, true), mips = dv.getUint32(28, true);
  let expect = 128;
  for (let l = 0, lw = w, lh = h; l < mips; l++, lw = Math.max(1, lw >> 1), lh = Math.max(1, lh >> 1)) expect += lw * lh * 4;
  return { w, h, mips, complete: expect === bytes.length, pixel: (x, y) => { const o = 128 + (y * w + x) * 4; return [bytes[o + 2], bytes[o + 1], bytes[o], bytes[o + 3]]; } };
}

// ---------------------------------------------------------------------------------------------- DXT5
// A large cut-out texture (the trees) is stored compressed: a quarter of the size, in the game's memory
// as well as in the file. The header is laid out as in Kunos' own DXT5 textures (checked against the
// ones inside magione.kn5): flags 0xA1007, linear size = bytes of the first level, pixel format
// flags 4 with fourCC 'DXT5' and nothing else set, caps 0x401008.

/**
 * Scale the alpha of a shrunken level so that as much of it passes the cut-out test (alpha >= half)
 * as did in the full-size image. Averaging alone changes that share (fine twigs vanish, gaps between
 * leaves close up), so a tree would change its outline as it went into the distance.
 */
function keepCoverage(level, target) {
  const d = level.data, n = d.length / 4;
  const share = s => { let c = 0; for (let i = 3; i < d.length; i += 4) if (d[i] * s >= 127.5) c++; return c / n; };
  let lo = 0.125, hi = 8;                      // the smallest scale that lets enough through lies between these
  for (let k = 0; k < 16; k++) { const m = (lo + hi) / 2; if (share(m) < target) lo = m; else hi = m; }
  for (let i = 3; i < d.length; i += 4) d[i] = Math.min(255, Math.round(d[i] * hi));
}

function dxt5Block(src, w, h, bx, by, out, o) {
  const px = new Uint8Array(64);
  let amin = 255, amax = 0, lo = [255, 255, 255], hi = [0, 0, 0], seen = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const s = (Math.min(h - 1, by + j) * w + Math.min(w - 1, bx + i)) * 4, t = (j * 4 + i) * 4;
    px[t] = src[s]; px[t + 1] = src[s + 1]; px[t + 2] = src[s + 2]; px[t + 3] = src[s + 3];
    const a = src[s + 3];
    if (a < amin) amin = a; if (a > amax) amax = a;
    if (a < 8) continue;                       // the colour of a clear texel does not show
    seen++;
    for (let c = 0; c < 3; c++) { if (src[s + c] < lo[c]) lo[c] = src[s + c]; if (src[s + c] > hi[c]) hi[c] = src[s + c]; }
  }
  if (!seen) for (let c = 0; c < 3; c++) { lo[c] = px[c]; hi[c] = px[c]; }
  // alpha: two end values and six steps between them, three bits per texel
  out[o] = amax; out[o + 1] = amin;
  if (amax > amin) {
    for (let half = 0; half < 2; half++) {
      let bits = 0;
      for (let k = 0; k < 8; k++) {
        const step = Math.round((amax - px[(half * 8 + k) * 4 + 3]) / (amax - amin) * 7);
        bits += (step === 0 ? 0 : step === 7 ? 1 : step + 1) * Math.pow(2, 3 * k);
      }
      out[o + 2 + half * 3] = bits & 255; out[o + 3 + half * 3] = (bits >>> 8) & 255; out[o + 4 + half * 3] = (bits >>> 16) & 255;
    }
  }
  // colour: the two ends of the block's range as 5:6:5, and two blends between them, two bits per texel
  const c0 = ((hi[0] >> 3) << 11) | ((hi[1] >> 2) << 5) | (hi[2] >> 3), c1 = ((lo[0] >> 3) << 11) | ((lo[1] >> 2) << 5) | (lo[2] >> 3);
  out[o + 8] = c0 & 255; out[o + 9] = c0 >> 8; out[o + 10] = c1 & 255; out[o + 11] = c1 >> 8;
  const e = c => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
  const p0 = e(c0), p1 = e(c1), d = [p0[0] - p1[0], p0[1] - p1[1], p0[2] - p1[2]], len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (len2 > 0) {
    for (let j = 0; j < 4; j++) {
      let bits = 0;
      for (let i = 0; i < 4; i++) {
        const t = (j * 4 + i) * 4, f = ((px[t] - p1[0]) * d[0] + (px[t + 1] - p1[1]) * d[1] + (px[t + 2] - p1[2]) * d[2]) / len2;
        bits |= (f > 5 / 6 ? 0 : f > 0.5 ? 2 : f > 1 / 6 ? 3 : 1) << (2 * i);
      }
      out[o + 12 + j] = bits;
    }
  }
}

/**
 * A DXT5 .dds with a full mip chain.
 * @param tex   { w, h, data } straight RGBA; w and h multiples of four
 * @param opts  { cutout: true } keeps the share of texels that pass the alpha test the same at every size
 */
export function ddsDxt5(tex, opts = {}) {
  const levels = [tex];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const l = levels[levels.length - 1];
    levels.push(halve(l.data, l.w, l.h));
  }
  if (opts.cutout) {
    let pass = 0;
    for (let i = 3; i < tex.data.length; i += 4) if (tex.data[i] >= 128) pass++;
    const target = pass / (tex.data.length / 4);
    for (let k = 1; k < levels.length; k++) keepCoverage(levels[k], target);
  }
  const blocks = l => Math.max(1, (l.w + 3) >> 2) * Math.max(1, (l.h + 3) >> 2);
  let total = 128;
  for (const l of levels) total += blocks(l) * 16;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x20534444, true);            // 'DDS '
  dv.setUint32(4, 124, true);                   // header size
  dv.setUint32(8, 0x1 | 0x2 | 0x4 | 0x1000 | 0x20000 | 0x80000, true);   // CAPS | HEIGHT | WIDTH | PIXELFORMAT | MIPMAPCOUNT | LINEARSIZE
  dv.setUint32(12, tex.h, true);
  dv.setUint32(16, tex.w, true);
  dv.setUint32(20, blocks(tex) * 16, true);     // bytes in the first level
  dv.setUint32(28, levels.length, true);        // mip count
  dv.setUint32(76, 32, true);                   // pixel format size
  dv.setUint32(80, 0x4, true);                  // FOURCC
  dv.setUint32(84, 0x35545844, true);           // 'DXT5'
  dv.setUint32(108, 0x1000 | 0x400000 | 0x8, true);   // TEXTURE | MIPMAP | COMPLEX
  let o = 128;
  for (const l of levels) {
    for (let by = 0; by < l.h; by += 4) for (let bx = 0; bx < l.w; bx += 4) { dxt5Block(l.data, l.w, l.h, bx, by, out, o); o += 16; }
  }
  return out;
}

/** Read a DXT5 .dds back: size, mip count, and the texels of any level, decoded (used by the tests). */
export function readDxt5(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x20534444 || dv.getUint32(84, true) !== 0x35545844) throw new Error('not a DXT5 dds file');
  const h = dv.getUint32(12, true), w = dv.getUint32(16, true), mips = dv.getUint32(28, true);
  const start = [];
  let expect = 128;
  for (let l = 0, lw = w, lh = h; l < mips; l++, lw = Math.max(1, lw >> 1), lh = Math.max(1, lh >> 1)) { start.push({ at: expect, w: lw, h: lh }); expect += Math.max(1, (lw + 3) >> 2) * Math.max(1, (lh + 3) >> 2) * 16; }
  const pixel = (x, y, level = 0) => {
    const L = start[level], o = L.at + ((y >> 2) * Math.max(1, (L.w + 3) >> 2) + (x >> 2)) * 16, k = (y & 3) * 4 + (x & 3);
    const a0 = bytes[o], a1 = bytes[o + 1];
    let bits = 0;
    for (let b = 0; b < 3; b++) bits += bytes[o + 2 + (k >> 3) * 3 + b] * Math.pow(2, 8 * b);
    const ai = Math.floor(bits / Math.pow(2, 3 * (k & 7))) & 7;
    const alpha = ai === 0 ? a0 : ai === 1 ? a1 : a0 > a1 ? ((8 - ai) * a0 + (ai - 1) * a1) / 7 : ai === 6 ? 0 : ai === 7 ? 255 : ((6 - ai) * a0 + (ai - 1) * a1) / 5;
    const c0 = bytes[o + 8] | (bytes[o + 9] << 8), c1 = bytes[o + 10] | (bytes[o + 11] << 8), ci = (bytes[o + 12 + (k >> 2)] >> (2 * (k & 3))) & 3;
    const e = c => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31];
    const p0 = e(c0), p1 = e(c1), f = ci === 0 ? 1 : ci === 1 ? 0 : ci === 2 ? 2 / 3 : 1 / 3;
    return [p1[0] + (p0[0] - p1[0]) * f, p1[1] + (p0[1] - p1[1]) * f, p1[2] + (p0[2] - p1[2]) * f, alpha];
  };
  return { w, h, mips, linear: dv.getUint32(20, true), flags: dv.getUint32(8, true), caps: dv.getUint32(108, true), complete: expect === bytes.length, levels: start, pixel };
}
