// The reference car: a low-poly 3D model and a top-down outline, both to scale.
// Local frame: X = left, Y = up, Z = forward, origin on the ground under the middle of the car.

import { MeshBuilder } from './mesh.js';
import { CAR_PRESETS } from './model.js';

function frustum(mb, y0, y1, bot, top) {
  // bot / top: { x (half width), z0, z1 }
  const c = [
    [-bot.x, y0, bot.z0], [bot.x, y0, bot.z0], [bot.x, y0, bot.z1], [-bot.x, y0, bot.z1],
    [-top.x, y1, top.z0], [top.x, y1, top.z0], [top.x, y1, top.z1], [-top.x, y1, top.z1]];
  const face = (ids, n) => {
    const v = ids.map(k => mb.v(c[k][0], c[k][1], c[k][2]));
    mb.quadFacing(v[0], v[1], v[2], v[3], n[0], n[1], n[2]);
  };
  face([4, 5, 6, 7], [0, 1, 0]);
  face([0, 1, 2, 3], [0, -1, 0]);
  face([0, 1, 5, 4], [0, 0, -1]);
  face([3, 2, 6, 7], [0, 0, 1]);
  face([1, 2, 6, 5], [1, 0, 0]);
  face([0, 3, 7, 4], [-1, 0, 0]);
}

function wheel(mb, x, y, z, r, w) {
  const seg = 14, side = x > 0 ? 1 : -1;
  const ring = (xx) => { const ids = []; for (let k = 0; k < seg; k++) { const a = k / seg * Math.PI * 2; ids.push(mb.v(xx, y + Math.sin(a) * r, z + Math.cos(a) * r)); } return ids; };
  const a = ring(x - w / 2), b = ring(x + w / 2);
  for (let k = 0; k < seg; k++) {
    const k2 = (k + 1) % seg, ang = (k + 0.5) / seg * Math.PI * 2;
    mb.quadFacing(a[k], a[k2], b[k2], b[k], 0, Math.sin(ang), Math.cos(ang));
  }
  for (const [xx, dir] of [[x - w / 2, -1], [x + w / 2, 1]]) {
    const cen = mb.v(xx, y, z), rim = ring(xx);
    for (let k = 0; k < seg; k++) mb.triFacing(cen, rim[k], rim[(k + 1) % seg], dir, 0, 0);
  }
  return side;
}

/** Car meshes in the local frame, split by colour: body, glass, tyres. */
function carParts(key) {
  const c = CAR_PRESETS[key] || CAR_PRESETS.gt;
  const L = c.length, W = c.width, H = c.height, hw = W / 2;
  const body = new MeshBuilder(), glass = new MeshBuilder(), tyre = new MeshBuilder();
  const r = c.wheel, wz = c.wheelbase / 2;
  if (!c.open) {
    const clear = 0.14, belt = H * (key === 'hatch' ? 0.60 : 0.56);
    frustum(body, clear, belt, { x: hw * 0.98, z0: -L / 2, z1: L / 2 }, { x: hw, z0: -L / 2 + 0.05, z1: L / 2 - 0.12 });
    const cab = key === 'hatch'
      ? { b0: -0.47, b1: 0.17, t0: -0.40, t1: 0.03 }
      : { b0: -0.30, b1: 0.13, t0: -0.17, t1: 0.02 };
    frustum(glass, belt, H, { x: hw * 0.90, z0: cab.b0 * L, z1: cab.b1 * L }, { x: hw * 0.70, z0: cab.t0 * L, z1: cab.t1 * L });
    for (const sx of [1, -1]) for (const sz of [1, -1]) wheel(tyre, sx * (hw - 0.13), r, sz * wz, r, 0.26);
  } else if (key === 'kart') {
    frustum(body, 0.05, 0.12, { x: hw * 0.55, z0: -L / 2 + 0.1, z1: L / 2 - 0.05 }, { x: hw * 0.55, z0: -L / 2 + 0.1, z1: L / 2 - 0.05 });
    frustum(body, 0.12, 0.30, { x: hw * 0.75, z0: L / 2 - 0.30, z1: L / 2 }, { x: hw * 0.6, z0: L / 2 - 0.25, z1: L / 2 - 0.05 });
    frustum(glass, 0.12, H, { x: 0.22, z0: -0.45, z1: -0.05 }, { x: 0.16, z0: -0.40, z1: -0.15 });
    for (const sx of [1, -1]) for (const sz of [1, -1]) wheel(tyre, sx * (hw - 0.08), r, sz * wz, r, 0.16);
  } else {
    const tub = 0.34;
    frustum(body, 0.07, H * 0.62, { x: tub, z0: -L * 0.36, z1: L * 0.16 }, { x: tub * 0.8, z0: -L * 0.34, z1: L * 0.12 });
    frustum(body, 0.09, H * 0.42, { x: tub * 0.75, z0: L * 0.16, z1: L / 2 - 0.15 }, { x: tub * 0.35, z0: L * 0.16, z1: L / 2 - 0.2 });
    frustum(body, 0.07, 0.40, { x: hw * 0.72, z0: -L * 0.20, z1: L * 0.06 }, { x: hw * 0.66, z0: -L * 0.18, z1: L * 0.02 });   // sidepods
    frustum(body, 0.08, 0.13, { x: hw * 0.92, z0: L / 2 - 0.45, z1: L / 2 }, { x: hw * 0.92, z0: L / 2 - 0.45, z1: L / 2 });     // front wing
    frustum(body, H - 0.06, H, { x: hw * 0.52, z0: -L / 2, z1: -L / 2 + 0.38 }, { x: hw * 0.52, z0: -L / 2, z1: -L / 2 + 0.38 }); // rear wing
    frustum(body, 0.3, H - 0.06, { x: 0.03, z0: -L / 2 + 0.1, z1: -L / 2 + 0.3 }, { x: 0.03, z0: -L / 2 + 0.1, z1: -L / 2 + 0.3 });
    frustum(glass, H * 0.62, H * 0.92, { x: 0.15, z0: -L * 0.10, z1: L * 0.02 }, { x: 0.12, z0: -L * 0.08, z1: -L * 0.01 });      // helmet
    for (const sx of [1, -1]) for (const sz of [1, -1]) wheel(tyre, sx * (hw - 0.18), r, sz * wz, r, 0.36);
  }
  return [[body, 'car_body'], [glass, 'car_glass'], [tyre, 'car_tyre']];
}

/** World-space car meshes for a pose { pos, fwd, left, up } (unit axes). */
export function buildCar(key, pose) {
  const out = [];
  const { pos, fwd, left, up } = pose;
  for (const [mb, mat] of carParts(key)) {
    for (const m of mb.build(`REF_car_${mat.slice(4)}`, mat, { ref: true })) {
      const p = m.pos, nn = m.nrm;
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i], y = p[i + 1], z = p[i + 2];
        p[i] = pos[0] + left[0] * x + up[0] * y + fwd[0] * z;
        p[i + 1] = pos[1] + left[1] * x + up[1] * y + fwd[1] * z;
        p[i + 2] = pos[2] + left[2] * x + up[2] * y + fwd[2] * z;
        const a = nn[i], b = nn[i + 1], c = nn[i + 2];
        nn[i] = left[0] * a + up[0] * b + fwd[0] * c;
        nn[i + 1] = left[1] * a + up[1] * b + fwd[1] * c;
        nn[i + 2] = left[2] * a + up[2] * b + fwd[2] * c;
      }
      out.push(m);
    }
  }
  return out;
}

/** Top-down outline. The context must already be in metres with +x = the car's forward direction. */
export function drawCar2D(ctx, key, alpha = 1) {
  const c = CAR_PRESETS[key] || CAR_PRESETS.gt;
  const L = c.length, W = c.width, wz = c.wheelbase / 2, r = c.wheel;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#16181c';
  const tw = c.open ? (key === 'kart' ? 0.16 : 0.36) : 0.24, inset = c.open ? 0 : 0.02;
  for (const sx of [1, -1]) for (const sy of [1, -1]) ctx.fillRect(sx * wz - r, sy * (W / 2 - inset) - (sy > 0 ? tw : 0), 2 * r, tw);
  ctx.fillStyle = '#d6402e';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.05;
  const bodyW = c.open ? (key === 'kart' ? W * 0.55 : W * 0.42) : W * 0.96;
  roundRect(ctx, -L / 2, -bodyW / 2, L, bodyW, c.open ? 0.12 : 0.35);
  ctx.fill(); ctx.stroke();
  if (key === 'formula') {
    ctx.fillRect(L / 2 - 0.45, -W * 0.46, 0.45, W * 0.92);
    ctx.fillRect(-L / 2, -W * 0.26, 0.38, W * 0.52);
    ctx.fillRect(-L * 0.20, -W * 0.36, L * 0.26, W * 0.72);
  }
  ctx.fillStyle = '#20303c';
  if (!c.open) {
    const b0 = (key === 'hatch' ? -0.40 : -0.17) * L, b1 = (key === 'hatch' ? 0.03 : 0.02) * L;
    roundRect(ctx, b0, -W * 0.36, b1 - b0 + L * 0.12, W * 0.72, 0.18); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(-L * 0.04, 0, 0.16, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(L / 2 - 0.15, 0); ctx.lineTo(L / 2 - 0.6, -0.22); ctx.lineTo(L / 2 - 0.6, 0.22); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}
