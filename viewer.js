// A-1606 360 viewer (19 Nov 2026). Reads tour.json (make_site.py) and pano/<id>/{lo,hi}/{px,nx,py,ny,pz,nz}.jpg, the
// in and out; W A S D walk to the nearest point that way; every nearby point shows a ring.
// 15 Dec 2026: small floor markers instead of the big rings; on a laptop a floor cursor under the mouse and only the
// aimed point's name; a click or a tap anywhere on the floor walks to the point that way (pickFloor). Phones keep every
// name.
import * as THREE from './vendor/three/three.module.min.js';
import { Model, facesOf } from './js/model.js';

const $ = (s) => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => t * t * (3 - 2 * t);
const EYE = 1.6;
const T = await fetch('tour.json').then((r) => r.json());
const BY = Object.fromEntries(T.points.map((p) => [p.id, p]));
const touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

// ---------------------------------------------------------------- renderer, the panorama sphere (two cubes, cross-faded)
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(touch ? 80 : 75, 1, 0.05, 100);
const blank = new THREE.CubeTexture();
const pano = new THREE.Mesh(new THREE.BoxGeometry(40, 40, 40), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false,
  uniforms: { a: { value: blank }, b: { value: blank }, t: { value: 0 }, fa: { value: -1 } },
  vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  // raw sRGB in, raw sRGB out (the textures carry no colour space, the material does no conversion). fa: -1 for the
  // loaded cubes (sampled with x negated), +1 for a move's frame (the model's live cube, drawn by a CubeCamera)
  fragmentShader: 'uniform samplerCube a; uniform samplerCube b; uniform float t; uniform float fa; varying vec3 vDir;\n' +
    'void main(){ vec3 d = normalize(vDir); vec3 c = textureCube(a, vec3(fa * d.x, d.y, d.z)).rgb;\n' +
    '  if (t > 0.0) c = mix(c, textureCube(b, vec3(-d.x, d.y, d.z)).rgb, t); gl_FragColor = vec4(c, 1.0); }',
}));
const U = pano.material.uniforms;
const model = new Model(renderer, { url: 'mesh/a1606.bin', phone: touch });
pano.renderOrder = -1;
scene.add(pano);

const loader = new THREE.CubeTextureLoader();
const cache = {};
function cube(id, lvl) {
  const k = id + '/' + lvl;
  if (!cache[k]) {
    cache[k] = new Promise((res, rej) => {
      const tex = loader.load(T.faces.map((f) => `pano/${id}/${lvl}/${f}.jpg`), () => res(tex), undefined, rej);
      tex.colorSpace = THREE.NoColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    });
  }
  return cache[k];
}

// ---------------------------------------------------------------- the view: yaw / pitch (drag), or the phone's motion
let yaw = 0, pitch = -0.05, fov = camera.fov;
const dirOf = (y, p) => new THREE.Vector3(Math.cos(p) * Math.sin(y), Math.sin(p), -Math.cos(p) * Math.cos(y));
const yawOf = (d) => Math.atan2(d[0], -d[2]);
let motion = null;           // {q: device quaternion, off: yaw offset}
function aim() {
  camera.fov = fov;
  camera.updateProjectionMatrix();
  if (motion && motion.q) {
    camera.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), motion.off).multiply(motion.q);
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    yaw = Math.atan2(d.x, -d.z);
    pitch = Math.asin(clamp(d.y, -1, 1));
  } else {
    camera.up.set(0, 1, 0);
    camera.lookAt(dirOf(yaw, pitch));
  }
}

// ---------------------------------------------------------------- which points show from here
// A full ring for the linked points and for every point in plain sight on the plan (through a doorway) within SEE m;
// a faint one for a point behind a wall within NEAR m. So every nearby room is one click (or one key) away.
const SEE = 8, NEAR = 4.5;
const wrap = (a) => ((a % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
function blocked(a, b) {                 // does the plan segment a-b cross a wall rectangle (plan cm)?
  const dx = b[0] - a[0], dy = b[1] - a[1];
  return T.map.walls.some(([x0, y0, x1, y1]) => {
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
      if (p === 0) { if (q < 0) return false; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
    }
    return t0 <= t1;
  });
}
function around(p) {
  const out = [];
  for (const q of T.points) {
    if (q === p) continue;
    const d = Math.hypot(q.pos[0] - p.pos[0], q.pos[2] - p.pos[2]);
    const open = p.links.includes(q.id) || (d <= SEE && !blocked(p.plan, q.plan));
    if (open || d <= NEAR) out.push({ id: q.id, d, open });
  }
  return out.sort((a, b) => a.d - b.d);
}

// ---------------------------------------------------------------- rings on the floor toward those points
const ringGeo = new THREE.RingGeometry(0.072, 0.098, 48).rotateX(-Math.PI / 2);          // (15 Dec) small markers
const dotGeo = new THREE.RingGeometry(0.058, 0.114, 48).rotateX(-Math.PI / 2);            // a dark halo behind the ring
const hitGeo = new THREE.CircleGeometry(0.3, 16).rotateX(-Math.PI / 2);
const mat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthTest: false, depthWrite: false });
const rings = new THREE.Group();
scene.add(rings);
const tagsBox = $('#tags');
let marks = true;
try { marks = localStorage.getItem('a1606.marks') !== '0'; } catch {}
let spots = [];
function makeRings(p) {
  rings.clear();
  tagsBox.textContent = '';
  spots = around(p).map(({ id, d: dist, open }) => {
    const q = BY[id];
    const g = new THREE.Group();
    g.position.set(q.pos[0] - p.pos[0], -EYE + 0.02, q.pos[2] - p.pos[2]);
    const r = new THREE.Mesh(ringGeo, mat(0xffffff, open ? 0.78 : 0.4));
    const d = new THREE.Mesh(dotGeo, mat(0x14100d, open ? 0.2 : 0.12));
    const h = new THREE.Mesh(hitGeo, mat(0xffffff, 0.0));
    for (const m of [r, d, h]) { m.renderOrder = open ? 6 : 5; g.add(m); }
    if (!open) g.scale.setScalar(0.8);
    h.userData.to = id;
    rings.add(g);
    const tag = document.createElement('div');
    tag.className = open ? 'tag' : 'tag dim';
    tag.textContent = q.title;
    tag.title = open ? q.title : q.title + ' (behind the wall)';
    tag.onclick = () => { stopTour(); go(id); };
    tagsBox.appendChild(tag);
    return { id, d: dist, open, g, r, tag, w: 0, h: 0 };
  });
  spots = order(spots);
}
const v = new THREE.Vector3();
function placeTags(now) {
  const w = innerWidth, h = innerHeight, put = [];
  // nearest first, in plain sight before behind a wall; a tag that would overlap one already placed moves up above it
  for (const s of spots) {
    const lit = s === target;
    s.g.scale.setScalar((s.open ? 1 : 0.8) * (lit ? 1.3 : 1));
    s.r.material.opacity = lit ? 0.95 : s.open ? 0.78 : 0.4;
    v.copy(s.g.position).setY(s.g.position.y + 0.12).project(camera);
    s.g.children[0].visible = s.g.children[1].visible = marks;
    const vis = marks && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && (touch || lit);
    s.tag.style.display = vis ? '' : 'none';
    if (!vis) continue;
    if (!s.w) { s.w = s.tag.offsetWidth; s.h = s.tag.offsetHeight; }
    const x = (v.x + 1) / 2 * w;
    let y = (1 - v.y) / 2 * h - 8;                // the tag's bottom edge
    for (let tries = 0; tries < 8; tries++) {
      const o = put.find((r) => Math.abs(r.x - x) < (r.w + s.w) / 2 + 4 && y > r.y - r.h - 3 && y - s.h < r.y + 3);
      if (!o) break;
      y = o.y - o.h - 4;
    }
    put.push({ x, y, w: s.w, h: s.h });
    s.tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  }
}
// placeTags walks spots in this order: open nearest-first, then the faint ones
const order = (list) => list.filter((s) => s.open).concat(list.filter((s) => !s.open));

// ---------------------------------------------------------------- (15 Dec 2026) the floor cursor: click the floor to walk
// The point a click or tap at the screen spot (x, y) walks to: a marker under it first; else, where that ray meets the
// floor (below the horizon, within 14 m), the nearby point closest to that floor spot within 35 deg of its way (points in
// plain sight before those behind a wall), the score being the distance to the spot plus a little for the angle.
const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), EYE), fpt = new THREE.Vector3(), CONE_PICK = THREE.MathUtils.degToRad(35);
function pickFloor(x, y) {
  if (!cur || busy) return null;
  ray.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1), camera);
  const hit = ray.intersectObjects(rings.children, true).find((h) => h.object.userData.to);
  if (hit) return { spot: spots.find((s) => s.id === hit.object.userData.to), F: null };
  if (ray.ray.direction.y > -0.02 || !ray.ray.intersectPlane(FLOOR, fpt)) return null;
  const L = Math.hypot(fpt.x, fpt.z);
  if (L > 14) return null;
  const F = fpt.clone(), want = Math.atan2(F.x, -F.z);
  for (const open of [true, false]) {
    let best = null, cost = Infinity;
    for (const s of spots) {
      if (s.open !== open) continue;
      const q = BY[s.id], qx = q.pos[0] - cur.pos[0], qz = q.pos[2] - cur.pos[2];
      const a = Math.abs(wrap(Math.atan2(qx, -qz) - want));
      if (a > CONE_PICK) continue;
      const c = Math.hypot(qx - F.x, qz - F.z) + 0.5 * L * (1 - Math.cos(a));
      if (c < cost) { cost = c; best = s; }
    }
    if (best) return { spot: best, F };
  }
  return { spot: null, F };
}
const curGeo = new THREE.RingGeometry(0.105, 0.125, 64).rotateX(-Math.PI / 2);
const cursor = new THREE.Group();
cursor.add(new THREE.Mesh(new THREE.CircleGeometry(0.105, 48).rotateX(-Math.PI / 2), mat(0x14100d, 0.12)));
cursor.add(new THREE.Mesh(new THREE.RingGeometry(0.089, 0.143, 64).rotateX(-Math.PI / 2), mat(0x14100d, 0.22)));
const curRing = new THREE.Mesh(curGeo, mat(0xffffff, 0.96));
cursor.add(curRing);
cursor.children.forEach((m, i) => { m.renderOrder = 7 + i; });
cursor.visible = false;
scene.add(cursor);
let target = null, mouse = null;                 // the aimed point (its marker lit, its name shown); the mouse (x, y)
function cursorFrame() {
  const pk = !touch && mouse && !down && !busy && rings.visible ? pickFloor(mouse.x, mouse.y) : null;
  target = pk ? pk.spot : null;
  cursor.visible = !!(pk && pk.F);
  if (cursor.visible) {
    cursor.position.set(pk.F.x, -EYE + 0.021, pk.F.z);
    const k = Math.max(1, 0.35 * Math.hypot(pk.F.x, pk.F.z));      // keeps its size on screen a little further off
    cursor.scale.setScalar(Math.min(k, 2.2));
    curRing.material.opacity = target ? 0.96 : 0.5;
  }
  canvas.style.cursor = target ? 'pointer' : '';
}

// ---------------------------------------------------------------- moving between points
// the camera travels from one eye to the next while both pictures, projected onto the model, cross-fade; its timing is
// not loaded) is a plain 0.55 s cross-fade. The view never zooms.
// GLIDE_MAX: all 39 glides checked mid-move (20 Nov): from 5 m on most of the view is surface neither point sees, so
// the far walls ghost (lobby -> passage 5.1 m, bedroom 1 -> kitchen 5.9 m, ...); up to 4.7 m they were clean
const GLIDE_MAX = 4.8;
let cur = null, busy = false, queued = null, mv = null, slow = 1;     // slow: the test hook's time stretch
const fade = $('#fade'), load = $('#load');
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const W2P = T.world_to_plan;                    // world metres (x, z) -> plan cm (u, v), linear
const toPlan = (dx, dz) => [dx * W2P[0][0] + dz * W2P[1][0], dx * W2P[0][1] + dz * W2P[1][1]];
// the heading nearest to y (10 degree steps up to 70 either way) with 1.6 m of open floor ahead on the plan, so a ring
function openYaw(p, y) {
  const clear = (a) => {
    const [du, dv] = toPlan(Math.sin(a), -Math.cos(a)), n = Math.hypot(du, dv) || 1;
    return !blocked(p.plan, [p.plan[0] + du / n * 160, p.plan[1] + dv / n * 160]);
  };
  if (clear(y)) return y;
  for (let s = 10; s <= 70; s += 10) for (const g of [1, -1]) if (clear(y + g * s * Math.PI / 180)) return y + g * s * Math.PI / 180;
  return y;
}
// how: first (the opening view); face (a jump from the rooms menu, the plan or the tour: turn to the point's first
// view); key (a W A S D walk: keep the view). A ring click faces the way you walked.
async function go(id, how = {}) {
  if (busy || !BY[id] || (cur && cur.id === id)) return;
  busy = true;
  const p = BY[id];
  load.style.opacity = 1; load.style.width = '35%';
  const lo = await cube(id, 'lo');
  load.style.width = '70%';
  const from = cur;
  cur = p;
  history.replaceState(null, '', '#' + id);
  if (how.first || !from) {
    U.a.value = lo; U.fa.value = -1;
    yaw = yawOf(p.dir0);
    fade.classList.add('off');
  } else {
    const dx = p.pos[0] - from.pos[0], dy = p.pos[1] - from.pos[1], dz = p.pos[2] - from.pos[2], L = Math.hypot(dx, dz);
    const travel = model.ready && L <= GLIDE_MAX && (from.links.includes(id) || !blocked(from.plan, p.plan));
    const y1 = how.face ? yawOf(p.dir0) : how.key ? null : openYaw(p, Math.atan2(dx, -dz));
    const y0 = yaw, turn = y1 == null ? 0 : wrap(y1 - y0);
    const dur = 1000 * slow * (travel ? clamp(0.4 + 0.16 * L, 0.3, 1.15) : 0.55);
    rings.visible = false; tagsBox.style.display = 'none';
    if (travel) { model.begin(from, p, U.a.value, lo); mv = { pos: new THREE.Vector3(), alpha: 0 }; } else U.b.value = lo;
    const t0 = performance.now();
    await new Promise((res) => {
      const step = (now) => {
        const k = clamp((now - t0) / dur, 0, 1), s = ease(k);
        if (!motion && y1 != null) yaw = y0 + turn * sstep(0, 1, s);
        if (travel) { mv.pos.set(dx * s, dy * s, dz * s); mv.alpha = sstep(0.1, 0.9, s); } else U.t.value = s;
        if (k < 1) requestAnimationFrame(step); else res();
      };
      requestAnimationFrame(step);
    });
    if (travel) { mv = null; model.end(); }
    U.a.value = lo; U.fa.value = -1; U.t.value = 0;
  }
  makeRings(p);
  rings.visible = true; tagsBox.style.display = '';
  $('#name').textContent = p.title;
  for (const b of document.querySelectorAll('#mlist button')) b.setAttribute('aria-current', b.dataset.id === id);
  drawMap();
  busy = false;
  if (queued) {                                  // a key pressed during the move: a tap walks on, a held key while held
    const q = queued; queued = null;
    if (q.tap || held.has(q.code)) { walkKey(q.code); return; }
  }
  const hi = await cube(id, 'hi');
  load.style.width = '100%';
  setTimeout(() => { load.style.opacity = 0; load.style.width = '0'; }, 350);
  if (cur === p && !busy) U.a.value = hi;
  for (const s of spots) if (s.open) cube(s.id, 'lo');      // the next rooms, ahead of the click
  // the distance cubes of this point and its nearest neighbour in sight, made now rather than in a move's first frame
  setTimeout(() => {
    if (!model.ready || cur !== p || busy) return;
    model.distFor(p, [p.id]);
    const nx = spots.find((s) => s.open);
    if (nx) requestAnimationFrame(() => { if (cur === p && !busy) model.distFor(BY[nx.id], [p.id, nx.id]); });
  }, 250);
}

// ---------------------------------------------------------------- input: drag, click, wheel, pinch
const ptrs = new Map();
let down = null, pinch0 = null;
const ray = new THREE.Raycaster();
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) down = { x: e.clientX, y: e.clientY, moved: 0 };
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), fov }; }
  canvas.classList.add('drag');
  stopTour();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') mouse = { x: e.clientX, y: e.clientY };
  const p = ptrs.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (ptrs.size === 2 && pinch0) {
    const [a, b] = [...ptrs.values()];
    fov = clamp(pinch0.fov * pinch0.d / Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1), 35, 100);
    if (down) down.moved += 99;
    return;
  }
  if (down) down.moved += Math.abs(dx) + Math.abs(dy);
  const k = THREE.MathUtils.degToRad(fov) / innerHeight;
  if (motion) motion.off += dx * k;
  else { yaw -= dx * k; pitch = clamp(pitch + dy * k, -1.45, 1.45); }
});
const up = (e) => {
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch0 = null;
  if (ptrs.size === 0) {
    canvas.classList.remove('drag');
    if (down && down.moved < 6) click(e.clientX, e.clientY);
    down = null;
  }
};
canvas.addEventListener('pointerup', up);
canvas.addEventListener('pointercancel', up);
canvas.addEventListener('pointerleave', () => { mouse = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); fov = clamp(fov * Math.exp(e.deltaY * 0.001), 35, 100); }, { passive: false });
function click(x, y) {
  const pk = pickFloor(x, y);                    // (15 Dec) a marker, or anywhere on the floor that way
  if (pk && pk.spot) { stopTour(); go(pk.spot.id); }
}
// W A S D: walk to the nearest point ahead, to the right, behind, to the left (within CONE of that way), keeping the
// heading as a ring click does. Points in plain sight win over those behind a wall.
const KEYWAY = { KeyW: 0, KeyD: Math.PI / 2, KeyS: Math.PI, KeyA: -Math.PI / 2 }, CONE = THREE.MathUtils.degToRad(60);
const held = new Set();
function walkKey(code, repeat = false) {
  if (!cur) return;
  if (busy) { queued = { code, tap: !repeat }; return; }
  const want = yaw + KEYWAY[code];
  for (const open of [true, false]) {
    let best = null, cost = Infinity;
    for (const s of spots) {
      if (s.open !== open) continue;
      const q = BY[s.id], a = Math.abs(wrap(Math.atan2(q.pos[0] - cur.pos[0], -(q.pos[2] - cur.pos[2])) - want));
      const c = s.d * (1 + 1.5 * a * a);
      if (a <= CONE && c < cost) { cost = c; best = s.id; }
    }
    if (best) return go(best, { key: true });
  }
  say('No point that way: turn, or open Rooms');
}
const hint = $('#hint'), hintText = touch ? 'Drag to look around · tap the floor to walk'
  : 'Drag to look around · click the floor, or W A S D, to walk';
hint.textContent = hintText;
let sayTimer = 0;
function say(msg) {
  hint.textContent = msg; hint.style.opacity = 1;
  idle = performance.now() - 5000;             // shown about 2 s, then the loop fades it
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { hint.textContent = hintText; }, 2600);
}
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code in KEYWAY) { e.preventDefault(); held.add(e.code); stopTour(); walkKey(e.code, e.repeat); return; }
  if (e.key === 'ArrowLeft') yaw -= 0.08;
  else if (e.key === 'ArrowRight') yaw += 0.08;
  else if (e.key === 'ArrowUp') pitch = clamp(pitch + 0.06, -1.45, 1.45);
  else if (e.key === 'ArrowDown') pitch = clamp(pitch - 0.06, -1.45, 1.45);
});

addEventListener('keyup', (e) => held.delete(e.code));
addEventListener('blur', () => held.clear());

// ---------------------------------------------------------------- the phone's motion
const bMotion = $('#b-motion');
if (touch && 'DeviceOrientationEvent' in window) bMotion.hidden = false;
const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)), q0 = new THREE.Quaternion(), eul = new THREE.Euler();
let lastAngle = null, nudge = 0;                  // nudge: Rotate view's quarter turns
function screenAngle(beta, gamma) {
  const n = (d) => (((Math.round((d || 0) / 90) * 90) % 360) + 360) % 360;
  let api = 0;
  if (typeof window.orientation === 'number') api = n(window.orientation);
  else if (screen.orientation && typeof screen.orientation.angle === 'number')
    api = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
      ? n(360 - screen.orientation.angle) : n(screen.orientation.angle);
  if (!(api === 90 || api === 270 || innerWidth > innerHeight)) return (lastAngle = api === 180 ? 180 : 0);
  const upX = -Math.cos((beta || 0) * Math.PI / 180) * Math.sin((gamma || 0) * Math.PI / 180);
  if (upX > 0.35) return (lastAngle = 90);
  if (upX < -0.35) return (lastAngle = 270);
  if (lastAngle === 90 || lastAngle === 270) return lastAngle;
  return (lastAngle = api === 90 || api === 270 ? api : 90);
}
const ST = { lo: 0.5, hi: 1.5, cap: 2.5, slow: 0.8, fast: 0.03, jitter: 0.08, turn: 15 };
{
  const m = /(?:^|[?&])steady=([\d.]+)/.exec(location.search), k = m ? parseFloat(m[1]) : 1;
  if (!(k > 0)) ST.off = true; else { ST.lo *= k; ST.hi *= k; ST.cap *= k; }
}
function steadyQ(s, raw, deg, t) {
  const dt = (t - (s.t ?? t)) / 1000;
  s.t = t;
  if (ST.off || !s.q || s.deg !== deg || !(dt >= 0) || dt > 0.5) { s.q = raw.clone(); s.sm = raw.clone(); s.sp = 0; s.deg = deg; return s.q; }
  const R = 180 / Math.PI, sp = dt > 0 ? s.sm.angleTo(raw) * R / dt : 0;
  s.sp += (sp - s.sp) * (1 - Math.exp(-dt / 0.15));
  s.sm.slerp(raw, 1 - Math.exp(-dt / (ST.jitter / (1 + Math.max(0, s.sp - ST.turn) / ST.turn))));
  const gap = s.q.angleTo(s.sm) * R, u = Math.min(1, Math.max(0, (gap - ST.lo) / (ST.hi - ST.lo)));
  s.q.slerp(s.sm, 1 - Math.exp(-dt / (ST.slow + (ST.fast - ST.slow) * u * u * (3 - 2 * u))));
  const left = s.q.angleTo(raw) * R;
  if (left > ST.cap) s.q.slerp(raw, 1 - ST.cap / left);
  return s.q;
}
function onOrient(e) {
  if (!motion || e.alpha == null) return;
  const r = THREE.MathUtils.degToRad;
  const deg = (screenAngle(e.beta, e.gamma) + nudge) % 360, orient = r(deg);
  eul.set(r(e.beta), r(e.alpha), -r(e.gamma), 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(eul).multiply(q1).multiply(q0.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -orient));
  if (!motion.q) {                         // keep the current heading when motion starts
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    motion.off = Math.atan2(d.x, -d.z) - yaw;     // turning by off about +Y takes off from the yaw
  }
  motion.q = steadyQ(motion.st ||= {}, q, deg, performance.now());
}
bMotion.onclick = async () => {
  if (motion) {
    motion = null;
    removeEventListener('deviceorientation', onOrient);
  } else {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') return; } catch { return; }
    }
    motion = { q: null, off: 0 };
    addEventListener('deviceorientation', onOrient);
  }
  bMotion.setAttribute('aria-pressed', !!motion);
  bMotion.textContent = motion ? 'Motion: on' : 'Motion: off';
};

// ---------------------------------------------------------------- (17 Dec 2026) line icons, Rotate view, icons only on a phone
// As the other 360 tours (bar.js there): icons drawn in CSS (::before with a mask) so textContent stays the label; Rotate
// view shows while Motion is on and turns the picture a quarter turn, for a device that reports its screen the wrong way.
{
  const SVG = {
    rooms: "<path d='M9 6.5h11M9 12h11M9 17.5h11'/><circle cx='4.8' cy='6.5' r='1.1' fill='black'/><circle cx='4.8' cy='12' r='1.1' fill='black'/><circle cx='4.8' cy='17.5' r='1.1' fill='black'/>",
    play: "<path d='M8 5.5v13l10.5-6.5z' fill='black'/>",
    stop: "<rect x='7' y='7' width='10' height='10' rx='1.5' fill='black'/>",
    motion: "<rect x='8' y='3' width='8' height='18' rx='2'/><path d='M4.5 8.5a6 6 0 0 0 0 7M19.5 8.5a6 6 0 0 1 0 7'/>",
    rotate: "<path d='M19.5 12a7.5 7.5 0 1 1-2.2-5.3'/><path d='M19.8 4.2v4.6h-4.6'/>",
    full: "<path d='M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'/>",
  };
  const url = (k) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'>${SVG[k]}</svg>`)}")`;
  const ICON = { '#b-rooms': 'rooms', '#b-tour': 'play', '#b-tour[aria-pressed="true"]': 'stop', '#b-motion': 'motion', '#b-rotate': 'rotate', '#b-full': 'full' };
  const st = document.createElement('style');
  st.textContent = `#bar button { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
#bar button::before { content: ""; flex: none; width: 17px; height: 17px; background: currentColor;
  -webkit-mask: var(--bi) center / contain no-repeat; mask: var(--bi) center / contain no-repeat; }
${Object.entries(ICON).map(([sel, k]) => `${sel} { --bi: ${url(k)}; }`).join('\n')}
@media (max-width: 759px), (max-height: 500px) {
  #bar { flex-wrap: nowrap; gap: 6px; }
  #bar button { font-size: 0; gap: 0; width: 46px; height: 46px; padding: 0; justify-content: center; }
  #bar button::before { width: 21px; height: 21px; }
}`;
  document.head.appendChild(st);
  const rot = document.createElement('button');
  rot.id = 'b-rotate'; rot.textContent = 'Rotate view'; rot.hidden = true;
  rot.title = 'Turn the picture a quarter turn, if it shows tilted with Motion on';
  bMotion.after(rot);
  rot.onclick = () => { rot.blur(); nudge = (nudge + 90) % 360; };
  const rs = () => { rot.hidden = bMotion.hidden || bMotion.getAttribute('aria-pressed') !== 'true'; };
  new MutationObserver(rs).observe(bMotion, { attributes: true, attributeFilter: ['hidden', 'aria-pressed'] });
  rs();
}

{
  const ic = (p) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'>${p}</svg>`)}")`;
  const HIDE = "<path d='M3 3l18 18'/><path d='M10.6 6.1c.5-.1.9-.1 1.4-.1 5 0 9 6 9 6a16 16 0 0 1-2.7 3.3M6.6 6.6C4.3 8.2 3 12 3 12s4 6 9 6c1.5 0 2.9-.4 4.2-1.1'/><path d='M9.9 9.9a3 3 0 0 0 4.2 4.2'/>";
  const SHOW = "<path d='M2.5 12S6.5 5.5 12 5.5 21.5 12 21.5 12 17.5 18.5 12 18.5 2.5 12 2.5 12z'/><circle cx='12' cy='12' r='3'/>";
  const st = document.createElement('style');
  st.textContent = `#b-clean { --bi: ${ic(HIDE)}; }
body.clean #top, body.clean #bottom, body.clean #menu { display: none !important; }
#b-show { position: fixed; right: 16px; bottom: max(14px, env(safe-area-inset-bottom)); display: inline-flex; align-items: center; gap: 7px; opacity: .85; }
#b-show::before { content: ""; width: 17px; height: 17px; background: currentColor; -webkit-mask: ${ic(SHOW)} center / contain no-repeat; mask: ${ic(SHOW)} center / contain no-repeat; }
#b-show[hidden] { display: none; }`;
  document.head.appendChild(st);
  const bc = document.createElement('button'), bs = document.createElement('button');
  bc.id = 'b-clean'; bc.textContent = 'Hide buttons'; bc.title = 'Hide all the buttons, for a clean view (U)';
  bs.id = 'b-show'; bs.textContent = 'Show buttons'; bs.hidden = true;
  $('#bar').appendChild(bc); document.body.appendChild(bs);
  const clean = (on) => { document.body.classList.toggle('clean', on); bs.hidden = !on; };
  bc.onclick = () => { bc.blur(); clean(true); };
  bs.onclick = () => { bs.blur(); clean(false); };
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target.closest && e.target.closest('input'))) return;
    if (e.key === 'u' || e.key === 'U') clean(!document.body.classList.contains('clean'));
  });
}

// ---------------------------------------------------------------- the tour: look round each point, then walk on
{
  const ic = (p) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'>${p}</svg>`)}")`;
  const st = document.createElement('style');
  st.textContent = `#b-marks { --bi: ${ic("<ellipse cx='12' cy='17.5' rx='8' ry='2.6'/><circle cx='12' cy='9.5' r='3.2'/>")}; }`;
  document.head.appendChild(st);
  const bm = document.createElement('button');
  bm.id = 'b-marks'; bm.title = 'Show or hide the small markers on the floor (H)';
  const sync = () => { bm.textContent = `Markers: ${marks ? 'on' : 'off'}`; bm.setAttribute('aria-pressed', String(marks)); };
  const set = (on) => {
    marks = on; sync();
    try { localStorage.setItem('a1606.marks', on ? '1' : '0'); } catch {}
    say(on ? 'Markers on' : `Markers off: ${touch ? 'tap' : 'click'} the floor to walk`);
  };
  sync();
  $('#b-clean').before(bm);
  bm.onclick = () => { bm.blur(); set(!marks); };
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target.closest && e.target.closest('input'))) return;
    if (e.key === 'h' || e.key === 'H') set(!marks);
  });
}
let tour = null;
const bTour = $('#b-tour');
function stopTour() {
  if (!tour) return;
  clearTimeout(tour.timer);
  tour = null;
  bTour.setAttribute('aria-pressed', 'false');
  bTour.textContent = 'Play tour';
}
async function tourStep() {
  if (!tour) return;
  const id = T.tour[tour.i % T.tour.length];
  tour.i++;
  await go(id, { face: true });
  tour.timer = setTimeout(tourStep, 9000);
}
bTour.onclick = () => {
  if (tour) return stopTour();
  tour = { i: Math.max(0, T.tour.indexOf(cur.id) + 1), timer: 0 };
  bTour.setAttribute('aria-pressed', 'true');
  bTour.textContent = 'Stop tour';
  tour.timer = setTimeout(tourStep, 600);
};

// ---------------------------------------------------------------- rooms menu, full screen, the map
const menu = $('#menu'), bRooms = $('#b-rooms');
for (const p of T.points) {
  const li = document.createElement('li'), b = document.createElement('button');
  b.textContent = p.title; b.dataset.id = p.id;
  b.onclick = () => { menu.hidden = true; bRooms.setAttribute('aria-expanded', 'false'); stopTour(); go(p.id, { face: true }); };
  li.appendChild(b); $('#mlist').appendChild(li);
}
bRooms.onclick = () => { menu.hidden = !menu.hidden; bRooms.setAttribute('aria-expanded', String(!menu.hidden)); };
const bFull = $('#b-full');
if (document.fullscreenEnabled) {
  bFull.hidden = false;
  bFull.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
}
const mapbox = $('#mapbox'), bMap = $('#b-map');
bMap.onclick = () => {
  mapbox.classList.toggle('folded');
  const f = mapbox.classList.contains('folded');
  bMap.textContent = f ? 'Show' : 'Hide';
  bMap.setAttribute('aria-expanded', String(!f));
};
if (innerWidth < 640) bMap.onclick();
const svg = $('#map'), NS = 'http://www.w3.org/2000/svg';
const [bx0, by0, bx1, by1] = T.map.box;
svg.setAttribute('viewBox', `${bx0} ${by0} ${bx1 - bx0} ${by1 - by0}`);
const el = (tag, attrs, parent = svg) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); parent.appendChild(n); return n; };
for (const r of T.map.rooms) for (const q of r.rects) el('rect', { class: 'room', x: q[0], y: q[1], width: q[2] - q[0], height: q[3] - q[1] });
for (const q of T.map.walls) el('rect', { class: 'wall', x: q[0], y: q[1], width: q[2] - q[0], height: q[3] - q[1] });
for (const r of T.map.rooms) if (!/^toilet/.test(r.id)) el('text', { class: 'rl', x: r.label_at[0], y: r.label_at[1] }).textContent = r.name;
const cone = el('path', { class: 'cone' });
const dots = {};
for (const p of T.points) {
  const c = el('circle', { class: 'pt', cx: p.plan[0], cy: p.plan[1], r: 16 });
  c.addEventListener('click', () => { stopTour(); go(p.id, { face: true }); });
  el('title', {}, c).textContent = p.title;
  dots[p.id] = c;
}
function drawMap() {
  for (const id in dots) dots[id].setAttribute('class', cur && id === cur.id ? 'me' : 'pt');
  for (const id in dots) dots[id].setAttribute('r', cur && id === cur.id ? 22 : 16);
}
function drawCone() {
  if (!cur) return;
  const dx = Math.sin(yaw), dz = -Math.cos(yaw);
  const du = dx * W2P[0][0] + dz * W2P[1][0], dv = dx * W2P[0][1] + dz * W2P[1][1];
  const a = Math.atan2(dv, du), half = THREE.MathUtils.degToRad(fov * camera.aspect) / 2, R = 150;
  const [u, w] = cur.plan, h = Math.min(half, 1.2);
  cone.setAttribute('d', `M${u},${w} L${u + R * Math.cos(a - h)},${w + R * Math.sin(a - h)} A${R},${R} 0 0 1 ${u + R * Math.cos(a + h)},${w + R * Math.sin(a + h)} Z`);
}

// ---------------------------------------------------------------- loop
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
}
addEventListener('resize', resize);
resize();
// a move's frame: drawn over the model into a cube at the moving camera (only the faces in view), then shown by the
const ndc = new THREE.Vector3(), dirs = [], dbs = new THREE.Vector2();
for (let i = 0; i < 81; i++) dirs.push([0, 0, 0]);
function modelFrame() {
  camera.updateMatrixWorld();
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
    ndc.set((i / 4 - 1) * 1.06, (j / 4 - 1) * 1.06, 0.5).unproject(camera).normalize();
    const d = dirs[i * 9 + j]; d[0] = ndc.x; d[1] = ndc.y; d[2] = ndc.z;
  }
  renderer.getDrawingBufferSize(dbs);
  const px = dbs.y / (2 * Math.tan(THREE.MathUtils.degToRad(Math.min(fov, 120)) / 2));
  U.a.value = model.draw(mv.pos, mv.alpha, facesOf(dirs), 2.6 * px);
  U.fa.value = 1; U.t.value = 0;
}
let idle = performance.now(), lastNow = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000)); lastNow = now;
  if (tour && !busy && !motion) yaw += 0.15 * dt;
  aim();
  cursorFrame();
  if (mv) modelFrame();
  placeTags(now);
  drawCone();
  renderer.render(scene, camera);
  if (now - idle > 7000) $('#hint').style.opacity = 0;
});
const start = (location.hash.slice(1) && BY[location.hash.slice(1)]) ? location.hash.slice(1) : T.start;
go(start, { first: true }).then(() => model.load());
window.VIEW = {
  get cur() { return cur && cur.id; }, get busy() { return busy; }, get yaw() { return yaw; }, set yaw(v) { yaw = v; },
  spots: () => spots.map((s) => ({ id: s.id, d: +s.d.toFixed(2), open: s.open, tag: s.tag.style.display !== 'none' })),
  aim: () => ({ cursor: cursor.visible, target: target && target.id }), pick: (x, y) => { const k = pickFloor(x, y); return k && k.spot && k.spot.id; },
  click: (x, y) => click(x, y), set mouse(m) { mouse = m; },
  model: () => ({ ready: model.ready, failed: model.failed, tris: model.tris, frames: model.stats.frames, dist: model.stats.distMade }),
  go: (id, how) => go(id, how), key: (code) => walkKey(code), set slow(v) { slow = v; }, set dbg(v) { model.mat.uniforms.uDbg.value = v ? 1 : 0; },
  measure: (a, b) => measure(a, b),
  pairs: () => { const o = new Set(); for (const p of T.points) for (const s of around(p)) if (s.open) o.add([p.id, s.id].sort().join('|')); return [...o]; },
};
// (grade_a1606.mjs) how much brighter B's picture shows what both A and B see than A's: from the middle of the way, a
// small cube drawn over the model three times (which eye sees each surface; A's picture; B's picture), then the median
// log2 ratio per channel over the mid-tone pixels both see. -> {n, ratio [r, g, b]}
async function measure(a, b) {
  const A = BY[a], B = BY[b], N = 128;
  const ta = await cube(a, 'lo'), tb = await cube(b, 'lo');
  await model.load();
  const keepGrade = model.o.grade;
  model.o.grade = {};
  model.begin(A, B, ta, tb);
  const rt = new THREE.WebGLCubeRenderTarget(N, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, generateMipmaps: false, depthBuffer: true });
  const u = model.mat.uniforms, all = [true, true, true, true, true, true];
  model.cam.renderTarget = rt;
  model.cam.position.set((B.pos[0] - A.pos[0]) / 2, (B.pos[1] - A.pos[1]) / 2, (B.pos[2] - A.pos[2]) / 2);
  model.cam.updateMatrixWorld(true);
  const shot = (dbg, mix) => {
    u.uDbg.value = dbg; u.uMix.value = mix; model.skyMat.uniforms.uMix.value = mix;
    model.renderCube(model.scene, all);
    const out = [];
    for (let f = 0; f < 6; f++) { const buf = new Uint8Array(N * N * 4); renderer.readRenderTargetPixels(rt, 0, 0, N, N, buf, f); out.push(buf); }
    return out;
  };
  const vis = shot(1, 0), ca = shot(0, 0), cb = shot(0, 1);
  u.uDbg.value = 0;
  model.end(); rt.dispose();
  model.o.grade = keepGrade;
  const ch = [[], [], []];
  for (let f = 0; f < 6; f++) for (let i = 0; i < N * N * 4; i += 4) {
    if (vis[f][i] < 235 || vis[f][i + 1] < 235) continue;                  // both eyes see it (debug colour r = va, g = vb)
    for (let c = 0; c < 3; c++) {
      const x = ca[f][i + c], y = cb[f][i + c];
      if (x > 12 && x < 245 && y > 12 && y < 245) ch[c].push(Math.log2(y / x));
    }
  }
  const med = (v) => { if (!v.length) return 0; v.sort((p, q) => p - q); return v[v.length >> 1]; };
  return { n: ch[1].length, ratio: ch.map((v) => +med(v).toFixed(3)) };
}
// grade.json (grade_a1606.mjs): one log2 gain per point and channel; a move brings both pictures to one grade sliding
// from A's to B's (js/model.js gradeOf reads pairs 'a|b' = B's gain - A's)
fetch('grade.json').then((r) => (r.ok ? r.json() : null)).then((G) => {
  if (!G || !G.points) return;
  const g = {};
  for (const a in G.points) for (const b in G.points) if (a !== b) g[a + '|' + b] = [0, 1, 2].map((c) => G.points[b][c] - G.points[a][c]);
  model.o.grade = g;
}).catch(() => {});
