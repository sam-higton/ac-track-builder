// WebGL2 preview of the generated scene: lit, textured meshes with an orbit camera and a
// driver's-eye fly-through along the lap.

import { getTexture, texOf, MATERIALS } from './textures.js';
import { pathAt, sampleAt } from './spline.js';
import { roadPoint } from './track.js';
import { racingLine, lineSpeeds } from './line.js';

const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUv;
uniform mat4 uVP;
out vec3 vN; out vec2 vUv; out vec3 vW;
void main() { vN = aNrm; vUv = aUv; vW = aPos; gl_Position = uVP * vec4(aPos, 1.0); }`;

const FS = `#version 300 es
precision highp float;
in vec3 vN; in vec2 vUv; in vec3 vW;
uniform sampler2D uTex; uniform vec3 uColor; uniform float uUseTex; uniform float uCut;
uniform vec3 uSun; uniform vec3 uEye; uniform vec3 uFog; uniform float uFogDensity;
out vec4 o;
void main() {
  vec4 t = uUseTex > 0.5 ? texture(uTex, vUv) : vec4(uColor, 1.0);
  if (t.a < uCut) discard;                                  // cut-out materials (trees)
  vec3 n = normalize(vN);
  float d = max(dot(n, uSun), 0.0);
  vec3 lit = t.rgb * (vec3(0.44, 0.48, 0.55) * mix(0.65, 1.0, 0.5 + 0.5 * n.y) + vec3(1.0, 0.96, 0.88) * d * 0.80);
  float f = 1.0 - exp(-length(vW - uEye) * uFogDensity);
  o = vec4(mix(lit, uFog, clamp(f, 0.0, 0.8)), t.a);      // alpha only matters in the blended decal pass
}`;

const SKY = [0.60, 0.73, 0.86];

function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
function lookAt(e, c, up) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}

export class View3D {
  constructor(canvas, onChange) {
    this.canvas = canvas;
    this.onChange = onChange || (() => {});
    this.items = [];
    this.D = null;
    this.cam = { target: [0, 0, 0], yaw: 0.6, pitch: 0.6, dist: 300 };
    this.mode = 'orbit';
    this.driveS = 0; this.playing = false; this.speed = 120 / 3.6;
    this.onLine = true;          // the drive camera follows the racing line (false: the middle of the road)
    this.asCar = false;          // ... at the speed a car would have there (false: at this.speed)
    this.fitted = false;
    this.pending = false;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true });
    this.ok = !!gl;
    if (!gl) return;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = this.prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    this.u = {};
    for (const n of ['uVP', 'uTex', 'uColor', 'uUseTex', 'uCut', 'uSun', 'uEye', 'uFog', 'uFogDensity']) this.u[n] = gl.getUniformLocation(prog, n);
    this.textures = {};          // made as scenes come to use them (the Australian trees and the other grounds are rarely needed)
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    this.bindInput();
    new ResizeObserver(() => this.requestRender()).observe(canvas);
  }

  /** The GL texture for one of the procedural pictures, painted and uploaded the first time it is asked for. */
  texture(name) {
    if (!this.textures[name]) {
      const gl = this.gl, src = getTexture(name), t = gl.createTexture(), aniso = this.aniso;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, src.w, src.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.byteLength));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      this.textures[name] = t;
    }
    return this.textures[name];
  }

  setScene(scene, D) {
    this.D = D;
    this.scene = scene;
    if (!this.ok) return;
    const gl = this.gl;
    for (const it of this.items) { gl.deleteVertexArray(it.vao); for (const b of it.buffers) gl.deleteBuffer(b); }
    this.items = [];
    for (const m of scene.meshes) {
      if (m.collision) continue;                 // collision-only walls are never drawn, here or in the game
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buffers = [];
      const attr = (loc, data, size) => {
        const b = gl.createBuffer(); buffers.push(b);
        gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      attr(0, m.pos, 3); attr(1, m.nrm, 3); attr(2, m.uv, 2);
      const ib = gl.createBuffer(); buffers.push(ib);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.idx, gl.STATIC_DRAW);
      // drawn in three passes: 0 solid, 1 painted decals, 2 alpha-blended decals and see-through fences
      const mat = MATERIALS[m.mat] || MATERIALS.wall;
      // the ground's pictures depend on what the project's ground is (scene.skin)
      this.items.push({ vao, buffers, count: m.idx.length, mat, tex: mat.tex ? this.texture(texOf(scene, mat.tex)) : null, pass: m.alpha ? 2 : m.decal ? 1 : 0 });
    }
    gl.bindVertexArray(null);
    if (!this.fitted && D && D.ok) { this.fit(); this.fitted = true; }
    this.requestRender();
  }

  fit() {
    const b = this.scene ? this.scene.bounds : null;
    if (!b) return;
    let min = b.min, max = b.max;
    if (this.D && this.D.ok) {
      // frame the paved area rather than the whole terrain
      const P = this.D.path; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < P.n; i++) { x0 = Math.min(x0, P.x[i]); x1 = Math.max(x1, P.x[i]); z0 = Math.min(z0, P.z[i]); z1 = Math.max(z1, P.z[i]); y0 = Math.min(y0, this.D.Y[i]); y1 = Math.max(y1, this.D.Y[i]); }
      min = [x0, y0, z0]; max = [x1, y1, z1];
    }
    this.cam.target = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    // far enough back that the whole circuit fits in the narrower of the two view angles
    const c = this.canvas, aspect = c.clientHeight ? c.clientWidth / c.clientHeight : 1;
    const half = Math.min(0.4, Math.atan(Math.tan(0.4) * aspect));
    this.cam.dist = Math.max(40, Math.hypot(max[0] - min[0], max[2] - min[2]) / 2 / Math.sin(half));
    this.cam.pitch = 0.7;
    this.requestRender();
  }

  setMode(mode) {
    this.mode = mode;
    if (mode !== 'drive') this.playing = false;
    this.requestRender();
  }
  setDrive(fraction) { if (this.D && this.D.ok) { this.driveS = fraction * this.D.length; this.requestRender(); } }
  setPlaying(on) { this.playing = on; this.last = performance.now(); this.requestRender(); }

  bindInput() {
    const c = this.canvas;
    let drag = null;
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => {
      if (this.mode !== 'orbit') return;
      c.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey };
    });
    c.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      const cam = this.cam;
      if (drag.pan) {
        const k = cam.dist / c.clientHeight * 1.2;
        const rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);           // camera right, on the ground
        const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);          // camera forward, on the ground
        cam.target[0] += (-dx * rx + dy * fx) * k;
        cam.target[2] += (-dx * rz + dy * fz) * k;
      } else {
        cam.yaw -= dx * 0.006;
        cam.pitch = Math.max(0.04, Math.min(1.55, cam.pitch + dy * 0.006));
      }
      this.requestRender();
    });
    const end = () => { drag = null; };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', e => {
      e.preventDefault();
      if (this.mode !== 'orbit') return;
      this.cam.dist = Math.max(3, Math.min(20000, this.cam.dist * Math.exp(e.deltaY * 0.0012)));
      this.requestRender();
    }, { passive: false });
  }

  requestRender() {
    if (this.pending || !this.ok) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.render(); });
  }

  /** How far left of the middle of the road the drive camera is at arc length s, measured across the (banked) surface. */
  lineOffset(s) {
    const D = this.D, line = this.onLine && D.closed ? racingLine(D) : null;
    if (!line) return 0;
    return sampleAt(D.path, line.off, s) / Math.max(0.5, sampleAt(D.path, D.cosB, s));      // line.off is in plan view
  }
  /** Metres per second of the drive camera at arc length s. */
  driveSpeed(s) {
    const D = this.D;
    if (!this.asCar || !D.closed) return this.speed;
    const line = racingLine(D);
    if (!line) return this.speed;
    if (D._driveSpeeds === undefined) D._driveSpeeds = lineSpeeds(D, line).v;
    return Math.max(8, sampleAt(D.path, D._driveSpeeds, s));
  }

  camera(aspect) {
    if (this.mode === 'drive' && this.D && this.D.ok) {
      const D = this.D, s = this.driveS;
      const eye = roadPoint(D, s, this.lineOffset(s), 1.15), ahead = roadPoint(D, s + 14, this.lineOffset(s + 14), 0.9);
      const q = pathAt(D.path, s);
      const lerp = arr => arr[q.i] + (arr[q.b] - arr[q.i]) * q.f;
      const sinB = lerp(D.sinB), cosB = lerp(D.cosB);
      // tilt the horizon with the banking: up = road-surface normal (ignoring the gradient)
      const up = [-q.nx * sinB, cosB, -q.nz * sinB];
      return { eye, view: lookAt(eye, ahead, up), proj: perspective(1.05, aspect, 0.3, 12000) };
    }
    const cam = this.cam, cp = Math.cos(cam.pitch);
    const eye = [cam.target[0] + cam.dist * cp * Math.sin(cam.yaw), cam.target[1] + cam.dist * Math.sin(cam.pitch), cam.target[2] + cam.dist * cp * Math.cos(cam.yaw)];
    return { eye, view: lookAt(eye, cam.target, [0, 1, 0]), proj: perspective(0.8, aspect, Math.max(0.5, cam.dist * 0.02), Math.max(4000, cam.dist * 30)) };
  }

  render() {
    const gl = this.gl, c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (this.mode === 'drive' && this.playing && this.D && this.D.ok) {
      const now = performance.now(), dt = Math.min(0.1, (now - (this.last || now)) / 1000);
      this.last = now;
      this.driveS = (this.driveS + this.driveSpeed(this.driveS) * dt) % this.D.length;
      this.onChange(this.driveS / this.D.length);
      this.requestRender();
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(SKY[0], SKY[1], SKY[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.items.length) return;
    const cam = this.camera(w / h);
    gl.useProgram(this.prog);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    gl.uniformMatrix4fv(this.u.uVP, false, mul(cam.proj, cam.view));
    const sl = Math.hypot(0.45, 0.8, 0.35);
    gl.uniform3f(this.u.uSun, 0.45 / sl, 0.8 / sl, 0.35 / sl);
    gl.uniform3f(this.u.uEye, cam.eye[0], cam.eye[1], cam.eye[2]);
    gl.uniform3f(this.u.uFog, SKY[0], SKY[1], SKY[2]);
    gl.uniform1f(this.u.uFogDensity, this.mode === 'drive' ? 0.0007 : 0.25 / Math.max(200, this.cam.dist * 6));
    gl.uniform1i(this.u.uTex, 0);
    gl.activeTexture(gl.TEXTURE0);
    for (const pass of [0, 1, 2]) {
      if (pass === 1) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -2); }
      if (pass === 2) {
        gl.enable(gl.BLEND); gl.depthMask(false);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      }
      for (const it of this.items) {
        if (it.pass !== pass) continue;
        const tex = it.tex;
        if (tex) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1f(this.u.uUseTex, 1); }
        else { gl.uniform1f(this.u.uUseTex, 0); gl.uniform3f(this.u.uColor, it.mat.color[0] / 255, it.mat.color[1] / 255, it.mat.color[2] / 255); }
        gl.uniform1f(this.u.uCut, it.mat.cutout ? 0.5 : 0);
        gl.bindVertexArray(it.vao);
        gl.drawElements(gl.TRIANGLES, it.count, gl.UNSIGNED_INT, 0);
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.depthMask(true);
    gl.bindVertexArray(null);
  }
}
