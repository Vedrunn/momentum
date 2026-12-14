import * as THREE from 'three';
import { POWERS } from '../sim/powers';
import { clamp, lerp } from '../sim/math';
import type { PlayerEvent } from '../sim/player';
import type { Player } from '../sim/player';
import type { LandFx, Trail } from '../app/cosmetics';

const VERT = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
varying vec4 vColor;
uniform float uScale;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // fade particles out as they get close to the camera instead of turning into huge blobs
  vColor = vec4(aColor.rgb, aColor.a * smoothstep(0.7, 3.2, -mv.z));
  gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
varying vec4 vColor;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.05, d);
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

/** Fixed-size pooled particle system rendered as GL points. */
export class Particles {
  readonly points: THREE.Points;
  private n: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private baseA: Float32Array;
  private grow: Float32Array;
  private head = 0;
  private geom: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(n: number, additive: boolean) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4);
    this.size = new Float32Array(n);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n).fill(1);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.baseA = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.pos.fill(0);
    for (let i = 0; i < n; i++) this.pos[i * 3 + 1] = -9999;
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geom.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geom.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { uScale: { value: 600 } },
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geom, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  setScale(h: number, fov: number) {
    this.mat.uniforms.uScale.value = h / (2 * Math.tan((fov * Math.PI) / 360));
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, color: number, alpha = 1, grav = 0, drag = 0, grow = 0) {
    const i = this.head;
    this.head = (this.head + 1) % this.n;
    const i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i4] = ((color >> 16) & 255) / 255; this.col[i4 + 1] = ((color >> 8) & 255) / 255; this.col[i4 + 2] = (color & 255) / 255;
    this.col[i4 + 3] = alpha;
    this.baseA[i] = alpha;
    this.size[i] = size;
    this.life[i] = life; this.maxLife[i] = life;
    this.grav[i] = grav; this.drag[i] = drag; this.grow[i] = grow;
  }

  update(dt: number) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const l = this.life[i];
      if (l <= 0) continue;
      const nl = l - dt;
      this.life[i] = nl;
      const i3 = i * 3;
      if (nl <= 0) { this.pos[i3 + 1] = -9999; this.size[i] = 0; continue; }
      const dr = 1 - Math.min(1, this.drag[i] * dt);
      this.vel[i3] *= dr; this.vel[i3 + 1] = this.vel[i3 + 1] * dr - this.grav[i] * dt; this.vel[i3 + 2] *= dr;
      this.pos[i3] += this.vel[i3] * dt; this.pos[i3 + 1] += this.vel[i3 + 1] * dt; this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const k = nl / this.maxLife[i];
      this.col[i * 4 + 3] = this.baseA[i] * Math.min(1, k * 2.2);
      this.size[i] += this.grow[i] * dt;
    }
    (this.geom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geom.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.geom.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    for (let i = 0; i < this.n; i++) { this.pos[i * 3 + 1] = -9999; this.size[i] = 0; }
  }
}

/** Ribbon trail behind the runner. */
export class TrailRibbon {
  readonly mesh: THREE.Mesh;
  private N = 56;
  private hist: THREE.Vector3[] = [];
  private pos: Float32Array;
  private col: Float32Array;
  private geom: THREE.BufferGeometry;
  private c1 = new THREE.Color();
  private c2 = new THREE.Color();
  private tmp = new THREE.Color();
  trail: Trail | null = null;
  private hue = 0;
  private acc = 0;
  private active = 0;

  constructor() {
    const N = this.N;
    this.pos = new Float32Array(N * 2 * 3);
    this.col = new Float32Array(N * 2 * 4);
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geom.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geom.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(this.geom, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    for (let i = 0; i < N; i++) this.hist.push(new THREE.Vector3(0, -9999, 0));
  }

  setTrail(t: Trail) {
    this.trail = t;
    this.c1.setHex(t.colors[0]);
    this.c2.setHex(t.colors[1]);
  }

  reset(p: THREE.Vector3) {
    for (const h of this.hist) h.copy(p);
    this.active = 0;
  }

  update(dt: number, p: THREE.Vector3, vx: number, vz: number, speed: number, intensity: number) {
    const t = this.trail;
    const N = this.N;
    if (!t || t.width === 0) { this.mesh.visible = false; return; }
    this.mesh.visible = true;
    this.hue = (this.hue + dt * 0.4) % 1;
    // record at fixed spacing in time
    this.acc += dt;
    const step = 1 / 60;
    while (this.acc >= step) {
      this.acc -= step;
      const first = this.hist.pop()!;
      first.copy(p);
      this.hist.unshift(first);
    }
    this.hist[0].copy(p);
    this.active = lerp(this.active, clamp((speed - 9) / 8, 0, 1) * (0.35 + 0.65 * intensity), 1 - Math.exp(-6 * dt));
    const sl = Math.hypot(vx, vz) || 1;
    // ribbon lies flat, perpendicular to travel
    const sx = -vz / sl, sz = vx / sl;
    for (let i = 0; i < N; i++) {
      const h = this.hist[i];
      const f = i / (N - 1);
      const w = t.width * (1 - f) * (0.5 + 0.6 * this.active) * 0.32;
      const o = i * 6;
      this.pos[o] = h.x + sx * w; this.pos[o + 1] = h.y; this.pos[o + 2] = h.z + sz * w;
      this.pos[o + 3] = h.x - sx * w; this.pos[o + 4] = h.y; this.pos[o + 5] = h.z - sz * w;
      if (t.rainbow) this.tmp.setHSL((this.hue + f * 0.6) % 1, 1, 0.6); else this.tmp.copy(this.c1).lerp(this.c2, f);
      const head = Math.min(1, f / 0.14);
      const a = (1 - f) * (1 - f) * head * head * this.active * 0.7;
      const c = i * 8;
      this.col[c] = this.tmp.r * 1.4; this.col[c + 1] = this.tmp.g * 1.4; this.col[c + 2] = this.tmp.b * 1.4; this.col[c + 3] = a;
      this.col[c + 4] = this.tmp.r * 1.4; this.col[c + 5] = this.tmp.g * 1.4; this.col[c + 6] = this.tmp.b * 1.4; this.col[c + 7] = a;
    }
    (this.geom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geom.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** World-anchored streaks that give a strong sense of velocity. */
export class WindStreaks {
  readonly lines: THREE.LineSegments;
  private N = 150;
  private base: Float32Array;
  private pos: Float32Array;
  private mat: THREE.LineBasicMaterial;
  private seed: Float32Array;

  constructor() {
    const N = this.N;
    this.base = new Float32Array(N * 3);
    this.seed = new Float32Array(N);
    this.pos = new Float32Array(N * 6);
    for (let i = 0; i < N; i++) {
      this.base[i * 3] = (Math.random() - 0.5) * 30;
      this.base[i * 3 + 1] = (Math.random() - 0.35) * 16;
      this.base[i * 3 + 2] = (Math.random() - 0.5) * 70;
      this.seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.lines = new THREE.LineSegments(g, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 3;
  }

  update(cam: THREE.Vector3, vx: number, vy: number, vz: number, speed: number, amount: number) {
    const op = clamp((speed - 11) / 14, 0, 1) * 0.5 * amount;
    this.mat.opacity = op;
    this.lines.visible = op > 0.01;
    if (!this.lines.visible) return;
    const len = 0.6 + speed * 0.16;
    const dl = Math.hypot(vx, vy, vz) || 1;
    const dx = vx / dl, dy = vy / dl, dz = vz / dl;
    const SX = 30, SY = 16, SZ = 70;
    for (let i = 0; i < this.N; i++) {
      let x = this.base[i * 3] - cam.x, y = this.base[i * 3 + 1] - cam.y, z = this.base[i * 3 + 2] - cam.z;
      // wrap relative to camera so streaks always surround it
      x = ((((x + SX / 2) % SX) + SX) % SX) - SX / 2;
      y = ((((y + SY * 0.35) % SY) + SY) % SY) - SY * 0.35;
      z = ((((z + SZ / 2) % SZ) + SZ) % SZ) - SZ / 2;
      const wx = cam.x + x, wy = cam.y + y, wz = cam.z + z;
      const l = len * (0.5 + this.seed[i]);
      const o = i * 6;
      this.pos[o] = wx; this.pos[o + 1] = wy; this.pos[o + 2] = wz;
      this.pos[o + 3] = wx - dx * l; this.pos[o + 4] = wy - dy * l; this.pos[o + 5] = wz - dz * l;
    }
    (this.lines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}

interface RingFx { mesh: THREE.Mesh; life: number; max: number; r: number; mat: THREE.MeshBasicMaterial }

/** Expanding shockwave rings (landing cosmetics, record bursts). */
export class Rings {
  readonly group = new THREE.Group();
  private pool: RingFx[] = [];
  constructor() {
    const geo = new THREE.RingGeometry(0.82, 1, 48);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.pool.push({ mesh, life: 0, max: 1, r: 4, mat });
    }
  }
  spawn(x: number, y: number, z: number, color: number, radius: number, life = 0.55) {
    const r = this.pool.find((p) => p.life <= 0) ?? this.pool[0];
    r.life = r.max = life; r.r = radius;
    r.mat.color.setHex(color);
    r.mesh.position.set(x, y + 0.05, z);
    r.mesh.visible = true;
  }
  update(dt: number) {
    for (const r of this.pool) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) { r.mesh.visible = false; continue; }
      const k = 1 - r.life / r.max;
      const s = 0.3 + (r.r - 0.3) * (1 - Math.pow(1 - k, 3));
      r.mesh.scale.set(s, 1, s);
      r.mat.opacity = (1 - k) * 0.9;
    }
  }
}

/** Gameplay-driven effect emitter: translates player events into particles. */
export class GameFx {
  readonly root = new THREE.Group();
  readonly add = new Particles(1800, true);
  readonly soft = new Particles(900, false);
  readonly trail = new TrailRibbon();
  readonly wind = new WindStreaks();
  readonly rings = new Rings();
  landFx: LandFx | null = null;
  windAmount = 1;
  private slideAcc = 0;
  private wallAcc = 0;
  private grindAcc = 0;
  private dustAcc = 0;

  constructor() {
    this.root.add(this.soft.points, this.add.points, this.trail.mesh, this.wind.lines, this.rings.group);
  }

  reset(p: THREE.Vector3) {
    this.add.clear(); this.soft.clear(); this.trail.reset(p);
  }

  /** Orbital-strike detonation: ring, column of sparks and debris. */
  blast(x: number, y: number, z: number, r: number) {
    this.rings.spawn(x, y, z, 0xff3b2b, r * 1.9, 0.6);
    this.rings.spawn(x, y, z, 0xffffff, r * 1.1, 0.35);
    this.burst(x, y + 0.2, z, 36, 0xff6a2b, 9, 7, 0.26, 0.7, true, 12);
    this.burst(x, y + 0.1, z, 14, 0x40323a, 5, 4, 0.5, 0.8, false, 8);
  }

  /** A hazard was dodged or shattered: small spark burst in the hazard's colour. */
  zap(x: number, y: number, z: number, color: number, n = 10) {
    this.burst(x, y, z, n, color, 4, 2, 0.16, 0.35, true, 10);
  }

  private burst(x: number, y: number, z: number, n: number, color: number, spd: number, up: number, size: number, life: number, additive = true, grav = 12) {
    const sys = additive ? this.add : this.soft;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = spd * (0.35 + Math.random() * 0.65);
      sys.emit(x, y, z, Math.cos(a) * s, up * (0.4 + Math.random() * 0.8), Math.sin(a) * s, life * (0.6 + Math.random() * 0.6), size * (0.7 + Math.random() * 0.6), color, 0.9, grav, 1.2);
    }
  }

  onEvent(e: PlayerEvent, p: Player) {
    const x = p.x, y = p.y, z = p.z;
    switch (e.t) {
      case 'land': {
        const lf = this.landFx;
        const k = clamp(e.impact / 20, 0.25, 1.4);
        const style = lf?.style ?? 'dust';
        const col = lf?.color ?? 0xc9d2e0;
        this.burst(x, y + 0.05, z, Math.round(10 * k), 0xb8c0cc, 3.2 * k, 1.4, 0.55, 0.55, false, -0.5);
        if (style === 'sparks') this.burst(x, y + 0.1, z, Math.round(26 * k), col, 6 * k, 5, 0.18, 0.5, true, 22);
        if (style === 'ring') this.rings.spawn(x, y, z, col, 3.4 * k + 1);
        if (style === 'shock') { this.rings.spawn(x, y, z, col, 6 * k + 1.5, 0.7); this.rings.spawn(x, y, z, 0xffffff, 3 * k + 1, 0.4); this.burst(x, y + 0.1, z, 14, col, 8 * k, 1, 0.3, 0.5, true, 4); }
        if (e.quality === 'perfect') this.rings.spawn(x, y, z, 0x19e6ff, 2.6, 0.4);
        if (e.quality === 'roll') this.burst(x, y + 0.1, z, 16, 0xffd23f, 5, 3, 0.2, 0.45, true, 18);
        if (e.quality === 'hard') { this.burst(x, y + 0.1, z, 24, 0xff5a3c, 6, 4, 0.25, 0.5, true, 20); this.rings.spawn(x, y, z, 0xff5a3c, 3.5, 0.5); }
        break;
      }
      case 'jump': if (e.air) { this.rings.spawn(x, y + 0.05, z, 0xb6ff2b, 2.6, 0.4); this.burst(x, y + 0.1, z, 12, 0xb6ff2b, 4, 1, 0.2, 0.4, true, 6); break; } this.burst(x, y + 0.05, z, 6, 0xb8c0cc, 1.8, 0.8, 0.45, 0.45, false, -0.5); break;
      case 'wallJump': this.burst(x, y + 0.9, z, 18, 0xd45cff, 5, 3, 0.22, 0.45, true, 8); break;
      case 'vault': this.burst(x, y + 0.2, z, 10, 0xffd23f, 3, 2, 0.2, 0.4, true, 10); break;
      case 'smash': {
        const c = e.collider;
        const cx = (c.minX + c.maxX) / 2, cy = (c.minY + c.maxY) / 2, cz = (c.minZ + c.maxZ) / 2;
        for (let i = 0; i < 70; i++) {
          this.add.emit(cx + (Math.random() - 0.5) * (c.maxX - c.minX), cy + (Math.random() - 0.5) * (c.maxY - c.minY), cz,
            (Math.random() - 0.5) * 8, Math.random() * 6, -Math.random() * 12 - 4, 0.9 + Math.random() * 0.6, 0.25 + Math.random() * 0.25, 0x6af0ff, 0.9, 20, 0.5);
        }
        break;
      }
      case 'pickup': { const col = POWERS[e.kind].color; this.rings.spawn(x, y + 0.6, z, col, 3.2, 0.5); this.burst(x, y + 1, z, 26, col, 6, 4, 0.22, 0.6, true, 6); break; }
      case 'powerStart': { const col = POWERS[e.kind].color; this.rings.spawn(x, y + 0.1, z, col, 5, 0.7); this.rings.spawn(x, y + 0.1, z, 0xffffff, 2.6, 0.4); this.burst(x, y + 0.5, z, 30, col, 8, 4, 0.25, 0.6, true, 4); break; }
      case 'netSave': this.rings.spawn(x, y + 0.1, z, 0xff2bd6, 7, 0.9); this.rings.spawn(x, y + 0.1, z, 0xffffff, 3.5, 0.5); this.burst(x, y + 0.6, z, 40, 0xff2bd6, 9, 5, 0.28, 0.7, true, 6); break;
      case 'boost': this.burst(x, y + 0.1, z, 20, 0xffd23f, 6, 1, 0.2, 0.5, true, 4); this.rings.spawn(x, y, z, 0xffd23f, 3, 0.4); break;
      case 'hit': this.burst(x, y + 0.9, z, 18, 0xff5a3c, 5, 3, 0.2, 0.4, true, 14); break;
      case 'slideStart': if (e.landing) this.burst(x, y + 0.05, z, 18, 0xffd23f, 5, 2, 0.2, 0.4, true, 10); break;
      default: break;
    }
  }

  update(dt: number, p: Player, camPos: THREE.Vector3, speedFrac: number, vis: { width: number; height: number; fov: number }, playerPos: THREE.Vector3) {
    this.add.setScale(vis.height, vis.fov);
    this.soft.setScale(vis.height, vis.fov);
    const s = p.speed;
    // continuous emitters
    if (p.sliding && p.grounded && s > 3) {
      this.slideAcc += dt * (20 + s * 2);
      while (this.slideAcc > 1) {
        this.slideAcc -= 1;
        this.add.emit(p.x + (Math.random() - 0.5) * 0.3, p.y + 0.05, p.z + (Math.random() - 0.5) * 0.3, -p.vx * 0.15 + (Math.random() - 0.5) * 2, 1 + Math.random() * 2.5, -p.vz * 0.15 + (Math.random() - 0.5) * 2, 0.35, 0.14, 0xffc23f, 1, 14, 1);
      }
    }
    if (p.state === 'wallrun') {
      this.wallAcc += dt * 38;
      while (this.wallAcc > 1) {
        this.wallAcc -= 1;
        const wx = p.x - p.wall.nx * 0.35, wz = p.z - p.wall.nz * 0.35;
        if (Math.random() < 0.5) this.soft.emit(wx, p.y + 0.1 + Math.random() * 0.5, wz, p.wall.nx * 1.2 - p.vx * 0.05, Math.random() * 1.0, p.wall.nz * 1.2 - p.vz * 0.05, 0.4, 0.3, 0xc9b6ff, 0.3, -0.3, 1.5);
        if (Math.random() < 0.4) this.add.emit(wx, p.y + 0.3 + Math.random() * 0.4, wz, p.wall.nx * 2 - p.vx * 0.1, 1 + Math.random() * 2, p.wall.nz * 2 - p.vz * 0.1, 0.3, 0.12, 0xd45cff, 1, 10, 1);
      }
    }
    if (p.state === 'grind') {
      this.grindAcc += dt * (60 + s * 4);
      while (this.grindAcc > 1) {
        this.grindAcc -= 1;
        const sp = 2 + Math.random() * 5;
        this.add.emit(p.x, p.y + 0.02, p.z, (Math.random() - 0.5) * 5 - p.vx * 0.12, sp, (Math.random() - 0.5) * 5 - p.vz * 0.12, 0.25 + Math.random() * 0.3, 0.12 + Math.random() * 0.1, Math.random() < 0.5 ? 0xffe9a0 : 0xffffff, 1, 24, 0.3);
      }
    }
    if (p.state === 'ground' && !p.sliding && s > 13) {
      this.dustAcc += dt * (s - 10) * 1.4;
      while (this.dustAcc > 1) {
        this.dustAcc -= 1;
        this.soft.emit(p.x + (Math.random() - 0.5) * 0.4, p.y + 0.03, p.z + (Math.random() - 0.5) * 0.4, -p.vx * 0.05 + (Math.random() - 0.5), 0.3 + Math.random() * 0.6, -p.vz * 0.05 + (Math.random() - 0.5), 0.5, 0.4, 0xa9b3c4, 0.28, -0.2, 1.5);
      }
    }
    this.add.update(dt);
    this.soft.update(dt);
    this.rings.update(dt);
    const hipY = p.y + (p.sliding ? 0.3 : 0.95);
    this.trail.update(dt, new THREE.Vector3(playerPos.x, hipY, playerPos.z), p.vx, p.vz, s, clamp(speedFrac * 1.4, 0, 1));
    this.wind.update(camPos, p.vx, p.vy * 0.4, p.vz, s, this.windAmount);
  }
}
