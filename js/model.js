// model.js, 4 Nov 2026), unchanged but for this note, for the A-1606 viewer (20 Nov 2026; the model: vr/mesh_a1606.py).
// The founder (4 Nov): the moves were "not smooth - picture is breaking", next to a Matterport tour. Before, each point
// was its own sphere pushed out to a coarse depth picture; the two shapes disagreed, so things doubled, tore and
// triangles the pictures were made from, simplified to 4-6 mm indoors; three chunks, each on its own fine grid), as
// Matterport does:
//   - each surface takes its colour from the pictures of the points that see it: a distance cube per point, drawn from
//     the model at that eye, says what that eye sees; seen by both, the two cross-fade as you go; seen by one, that one;
//     seen by neither, the plain cross-fade;
//   - the frame is drawn into a cube at the moving camera (only the faces in view), then shown through the viewer's
//     own projection by the full-screen picture pass (pano.js Backdrop), so any zoom, the wide view and the VR box get
//     the exact picture, and nothing is warped by big triangles;
//   - at either end it is exactly that point's picture, so the move starts and ends without a jump.
// Without the model (still loading, a failed fetch, no float render targets) the moves use the older spheres (pano.js
// MoveMeshes).
import * as THREE from '../vendor/three/three.module.min.js';
import { MeshoptDecoder } from '../vendor/meshopt/meshopt_decoder.module.js';

const SKY_VS = `
varying vec3 vRay;
void main() {
  vec4 p = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vRay = (vec4(p.xyz / p.w, 0.0) * viewMatrix).xyz;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;
// far away (the sky, past the model): the two pictures by direction, cross-faded
const SKY_FS = `
uniform samplerCube envA;
uniform samplerCube envB;
uniform float uMix;
uniform vec3 uGrade;
varying vec3 vRay;
void main() {
  vec3 w = vec3(-vRay.x, vRay.y, vRay.z), tg = uGrade * uMix;
  gl_FragColor = vec4(mix(textureCube(envA, w).rgb * exp2(tg), textureCube(envB, w).rgb * exp2(tg - uGrade), uMix), 1.0);
}`;
const MODEL_VS = `
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
// uVis: 1 = the distance cubes say what each eye sees; uDbg: 1 = show that (red: A sees it, green: B sees it)
const MODEL_FS = `
uniform samplerCube envA;
uniform samplerCube envB;
uniform samplerCube depA;
uniform samplerCube depB;
uniform vec3 eyeA;
uniform vec3 eyeB;
uniform float uMix;
uniform float uVis;
uniform float uDbg;
uniform vec3 uGrade;
uniform float uTexel;
varying vec3 vW;
// what the eye sees along r (the distance cube drawn from the same model): 1 = this surface, 0 = something in front.
// Five taps half a texel to a texel apart, so the edge of what it sees is soft, not stepped. o: how far in front the
// nearest thing stands, as a share of the distance (0 when seen)
float seen(samplerCube d, vec3 r, out float o) {
  float L = length(r);
  vec3 n = r / max(L, 1e-5);
  vec3 t1 = normalize(cross(n, abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 t2 = cross(n, t1);
  float a = 0.02 + 0.012 * L, b = 0.05 + 0.03 * L, v = 0.0, z, gap = 1e9;
  z = textureCube(d, n).r; v += 2.0 * (1.0 - smoothstep(a, b, L - z)); gap = min(gap, L - z);
  z = textureCube(d, n + uTexel * t1).r; v += 1.0 - smoothstep(a, b, L - z); gap = min(gap, L - z);
  z = textureCube(d, n - uTexel * t1).r; v += 1.0 - smoothstep(a, b, L - z); gap = min(gap, L - z);
  z = textureCube(d, n + uTexel * t2).r; v += 1.0 - smoothstep(a, b, L - z); gap = min(gap, L - z);
  z = textureCube(d, n - uTexel * t2).r; v += 1.0 - smoothstep(a, b, L - z); gap = min(gap, L - z);
  o = max(gap, 0.0) / L;
  return v / 6.0;
}
void main() {
  vec3 ra = vW - eyeA, rb = vW - eyeB;
  vec3 vr = vW - cameraPosition;
  float lc = length(vr);
  vec3 vn = vr / max(lc, 1e-4);
  vec3 gx = dFdx(vn), gy = dFdy(vn);
  float la = max(length(ra), 1e-4), lb = max(length(rb), 1e-4);
  vec3 na = ra / la, nb = rb / lb;
  // the texture footprint as seen from each eye (the screen's, scaled by the distances): no blurred rims at edges
  float ka = lc / la, kb = lc / lb;
  vec3 ca = textureGrad(envA, vec3(-na.x, na.y, na.z), vec3(-gx.x, gx.y, gx.z) * ka, vec3(-gy.x, gy.y, gy.z) * ka).rgb;
  vec3 cb = textureGrad(envB, vec3(-nb.x, nb.y, nb.z), vec3(-gx.x, gx.y, gx.z) * kb, vec3(-gy.x, gy.y, gy.z) * kb).rgb;
  float va = 1.0, vb = 1.0, oa = 0.0, ob = 0.0;
  if (uVis > 0.5) { va = seen(depA, ra, oa); vb = seen(depB, rb, ob); }
  // seen by neither (the back of a chair you pass): the picture whose blocker stands nearest to it, often the same thing
  float wa = (1.0 - uMix) * (va + 0.03 * exp(-8.0 * oa)), wb = uMix * (vb + 0.03 * exp(-8.0 * ob));
  // one grade for both pictures, sliding from A's to B's: no patchwork where only one of them sees
  vec3 tg = uGrade * uMix;
  ca *= exp2(tg); cb *= exp2(tg - uGrade);
  vec3 c = (ca * wa + cb * wb) / max(wa + wb, 1e-6);
  if (uDbg > 0.5) c = vec3(va, vb, 0.15);
  gl_FragColor = vec4(c, 1.0);
}`;
const DIST_VS = MODEL_VS;
const DIST_FS = `
uniform vec3 uEye;
varying vec3 vW;
void main() { gl_FragColor = vec4(length(vW - uEye), 0.0, 0.0, 1.0); }`;

export class Model {
  /** renderer; o: { url, shift [x, y, z] (added to the file's positions: the pack moves the points), phone } */
  constructor(renderer, o) {
    this.r = renderer;
    this.o = o;
    this.ready = false;
    this.failed = null;
    const gl = renderer.getContext();
    this.floatOK = renderer.capabilities.isWebGL2 && !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.liveRes = 0;
    this.live = null;                 // the cube drawn at the moving camera
    this.dist = new Map();            // point id -> {rt, eye} (insertion order = age)
    this.distMax = o.phone ? 3 : 4;                                   // each 1024 cube: 12.6 MB + its depth buffer
    this.distRes = o.maxRes ? Math.min(o.maxRes, 1024) : o.phone ? 512 : 1024;
    this.stats = { distMade: 0, faces: 0, frames: 0 };
    this.scene = new THREE.Scene();   // what the live cube sees: the far pictures, then the model
    this.distScene = new THREE.Scene();
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: { envA: { value: null }, envB: { value: null }, uMix: { value: 0 }, uGrade: null },
      vertexShader: SKY_VS, fragmentShader: SKY_FS, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.skyMat);
    sky.frustumCulled = false; sky.renderOrder = -10;
    this.scene.add(sky);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        envA: { value: null }, envB: { value: null }, depA: { value: null }, depB: { value: null },
        eyeA: { value: new THREE.Vector3() }, eyeB: { value: new THREE.Vector3() }, uMix: { value: 0 }, uVis: { value: 0 }, uDbg: { value: 0 },
        uGrade: { value: new THREE.Vector3() }, uTexel: { value: 0.003 },
      },
      vertexShader: MODEL_VS, fragmentShader: MODEL_FS, side: THREE.DoubleSide, toneMapped: false,
    });
    this.skyMat.uniforms.uGrade = this.mat.uniforms.uGrade;          // one value for both
    this.distMat = new THREE.ShaderMaterial({
      uniforms: { uEye: { value: new THREE.Vector3() } }, vertexShader: DIST_VS, fragmentShader: DIST_FS, side: THREE.DoubleSide, toneMapped: false,
    });
    this.distScene.background = new THREE.Color(1000, 0, 0);       // nothing there: far
    this.cam = new THREE.CubeCamera(0.03, 600, new THREE.WebGLCubeRenderTarget(16));
    this.cam.renderTarget.dispose();
    this.origin = [0, 0, 0];                                        // the scene's local origin (the point you came from), world
  }

  /** fetch and decode the model (once) */
  load() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        if (!this.floatOK) throw new Error('no float render targets');
        const r = await fetch(this.o.url, { priority: 'low' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const b = new Uint8Array(await r.arrayBuffer());
        if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'B4M2') throw new Error('not a model file');
        const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
        const hn = dv.getUint32(4, true);
        const H = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + hn)));
        let off = 8 + hn;
        await MeshoptDecoder.ready;
        const sh = this.o.shift || [0, 0, 0];
        this.parts = [];                                            // per chunk: {mesh, distMesh, min (world, shifted)}
        this.tris = 0;
        for (const C of H.chunks) {                                 // each chunk quantised over its own box
          const vb = new Uint8Array(C.v * H.vsize), ib = new Uint8Array(C.i * 4);
          MeshoptDecoder.decodeVertexBuffer(vb, C.v, H.vsize, b.subarray(off, off + C.vbytes));
          off += C.vbytes + ((4 - (C.vbytes % 4)) % 4);
          MeshoptDecoder.decodeIndexBuffer(ib, C.i, 4, b.subarray(off, off + C.ibytes));
          off += C.ibytes + ((4 - (C.ibytes % 4)) % 4);
          const geo = new THREE.BufferGeometry();
          const ia = new THREE.InterleavedBuffer(new Uint16Array(vb.buffer), H.vsize / 2);
          geo.setAttribute('position', new THREE.InterleavedBufferAttribute(ia, 3, 0, true));
          geo.setIndex(new THREE.BufferAttribute(new Uint32Array(ib.buffer), 1));
          const mesh = new THREE.Mesh(geo, this.mat), distMesh = new THREE.Mesh(geo, this.distMat);
          for (const m of [mesh, distMesh]) { m.frustumCulled = false; m.scale.set(...C.size); }
          this.scene.add(mesh); this.distScene.add(distMesh);
          this.parts.push({ mesh, distMesh, geo, min: [C.min[0] + sh[0], C.min[1] + sh[1], C.min[2] + sh[2]] });
          this.tris += C.i / 3;
        }
        this.place([0, 0, 0]);
        // the shaders made now, not in the first move's first frame
        try { await this.r.compileAsync(this.scene, this.cam.children[0]); await this.r.compileAsync(this.distScene, this.cam.children[0]); } catch { /* compiled on first use */ }
        this.ready = true;
      } catch (e) { this.failed = String(e && e.message || e); console.warn('model', e); }
      return this.ready;
    })();
    return this.loading;
  }

  /** the scene's local origin: world position o (the point the camera is relative to) */
  place(o) {
    this.origin = o.slice();
    for (const P of this.parts || []) for (const m of [P.mesh, P.distMesh]) { m.position.set(P.min[0] - o[0], P.min[1] - o[1], P.min[2] - o[2]); m.updateMatrixWorld(true); }
  }

  /** the distance cube of a point (p: points.json point), made once and kept for the newest few */
  distFor(p, keep = []) {
    let d = this.dist.get(p.id);
    if (d) { this.dist.delete(p.id); this.dist.set(p.id, d); return d; }
    const rt = new THREE.WebGLCubeRenderTarget(this.distRes, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true });
    d = { rt, world: p.pos.slice() };
    this.renderDist(d);
    this.dist.set(p.id, d);
    for (const k of [...this.dist.keys()]) {
      if (this.dist.size <= this.distMax) break;
      if (k === p.id || keep.includes(k)) continue;
      this.dist.get(k).rt.dispose(); this.dist.delete(k);
    }
    this.stats.distMade++;
    return d;
  }
  renderDist(d) {
    const o = this.origin, e = [d.world[0] - o[0], d.world[1] - o[1], d.world[2] - o[2]];
    this.distMat.uniforms.uEye.value.set(...e);
    this.cam.renderTarget = d.rt;
    this.cam.position.set(...e);
    this.cam.updateMatrixWorld(true);
    this.renderCube(this.distScene, [true, true, true, true, true, true]);
    d.at = o.slice();
  }
  /** a distance cube is drawn in the local frame of the time it was made: the eye is at d.world - d.at (local) */
  eyeLocal(d) { const o = this.origin; return [d.world[0] - o[0], d.world[1] - o[1], d.world[2] - o[2]]; }

  renderCube(scene, faces) {
    const r = this.r, c = this.cam;
    if (c.coordinateSystem !== r.coordinateSystem) { c.coordinateSystem = r.coordinateSystem; c.updateCoordinateSystem(); }
    const rt0 = r.getRenderTarget(), f0 = r.getActiveCubeFace(), l0 = r.getActiveMipmapLevel(), xr0 = r.xr.enabled, ac = r.autoClear;
    r.xr.enabled = false; r.autoClear = true;
    for (let i = 0; i < 6; i++) {
      if (!faces[i]) continue;
      r.setRenderTarget(c.renderTarget, i, 0);
      r.render(scene, c.children[i]);
      this.stats.faces++;
    }
    r.setRenderTarget(rt0, f0, l0);
    r.xr.enabled = xr0; r.autoClear = ac;
  }

  /** how much brighter B's picture shows what both see than A's: log2 per channel (points.json grade, grade.py) */
  gradeOf(A, B) {
    const g = this.o.grade || {}, ab = g[`${A.id}|${B.id}`], ba = g[`${B.id}|${A.id}`];
    const v = ab ? ab : ba ? ba.map((x) => -x) : [0, 0, 0];
    return v.map((x) => Math.max(-3, Math.min(3, Number(x) || 0)));
  }
  /** start a move: A, B points; texA, texB their cube textures; origin = A's world position */
  begin(A, B, texA, texB) {
    this.place(A.pos);
    const keep = [A.id, B.id];
    const dA = this.distFor(A, keep), dB = this.distFor(B, keep);
    // a distance cube made in another local frame: its distances are the same (it moves with the eye), only its eye moves
    const u = this.mat.uniforms;
    u.envA.value = texA; u.envB.value = texB;
    u.depA.value = dA.rt.texture; u.depB.value = dB.rt.texture;
    u.eyeA.value.set(...this.eyeLocal(dA)); u.eyeB.value.set(...this.eyeLocal(dB));
    u.uVis.value = 1; u.uTexel.value = 1.4 / this.distRes;           // about 0.7 texel at a face's middle
    u.uGrade.value.set(...(this.o.noGrade ? [0, 0, 0] : this.gradeOf(A, B)));
    this.skyMat.uniforms.envA.value = texA; this.skyMat.uniforms.envB.value = texB;
    this.on = true;
  }
  /** the live cube's size for a view: about the screen's own pixels per degree */
  sizeFor(px) {
    const max = this.o.maxRes || (this.o.phone ? 1024 : 1536);
    const res = Math.max(Math.min(256, max), Math.min(max, Math.round(px / 128) * 128));
    if (res !== this.liveRes) {
      if (this.live) this.live.dispose();
      this.live = new THREE.WebGLCubeRenderTarget(res, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.SRGBColorSpace, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: true });
      this.liveRes = res;
    }
    return this.live;
  }
  /** draw the frame: camera at pos (local), B's share mix, faces [6] in view; returns the live cube texture */
  draw(pos, mix, faces, px) {
    const live = this.sizeFor(px);
    this.mat.uniforms.uMix.value = mix;
    this.skyMat.uniforms.uMix.value = mix;
    this.cam.renderTarget = live;
    this.cam.position.copy(pos);
    this.cam.updateMatrixWorld(true);
    this.renderCube(this.scene, faces);
    this.stats.frames++;
    return live.texture;
  }
  setB(t) { this.mat.uniforms.envB.value = t; this.skyMat.uniforms.envB.value = t; }
  end() {
    this.on = false;
    const u = this.mat.uniforms;
    u.envA.value = u.envB.value = null;
    this.skyMat.uniforms.envA.value = this.skyMat.uniforms.envB.value = null;
    // the live cube (up to 1536 px a face: about 110 MB with its depth) is made again for the next move
    if (this.live) { this.live.dispose(); this.live = null; this.liveRes = 0; }
  }
  /** after a lost graphics context: the cubes are drawn again when next needed */
  reset() {
    for (const d of this.dist.values()) d.rt.dispose();
    this.dist.clear();
    if (this.live) { this.live.dispose(); this.live = null; this.liveRes = 0; }
    this.on = false;
  }
  /** textures the model holds now (pano.js keeps them on the GPU) */
  held() { const u = this.mat.uniforms; return [u.envA.value, u.envB.value]; }
}

// the cube faces (three.js CubeCamera order: +x, -x, +y, -y, +z, -z) that rays in dirs (world directions) fall on
export function facesOf(dirs) {
  const f = [false, false, false, false, false, false];
  for (const d of dirs) {
    const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
    if (ax >= ay && ax >= az) f[d[0] > 0 ? 0 : 1] = true;
    else if (ay >= az) f[d[1] > 0 ? 2 : 3] = true;
    else f[d[2] > 0 ? 4 : 5] = true;
  }
  return f;
}
