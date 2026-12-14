import * as THREE from 'three';
import type { Player, PlayerEvent } from '../sim/player';
import type { World } from '../sim/world';
import { clamp, damp, lerp } from '../sim/math';

const tmpQ = new THREE.Quaternion();
const eul = new THREE.Euler(0, 0, 0, 'YXZ');
const cand: import('../sim/types').Collider[] = [];

/** Third-person chase camera with speed-driven distance, FOV, roll and trauma shake. */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(76, 1, 0.1, 1800);
  baseFov = 76;
  shakeScale = 1;
  focus = new THREE.Vector3();
  private dist = 3.9;
  private fov = 76;
  private roll = 0;
  private trauma = 0;
  private kick = 0;
  private t = 0;
  private lat = 0;
  private shoulder = 0.42;
  speedFrac = 0;
  private menuAngle = 0;
  /** extra yaw/pitch/offsets used by menu cameras */
  menu = { active: false, dist: 5, height: 1.2, yaw: 0, pitch: 0, fov: 45, sideShift: 0 };

  snapTo(p: Player) {
    this.focus.set(p.x, p.y + 1.35, p.z);
    this.dist = 3.9;
  }

  onEvent(e: PlayerEvent) {
    switch (e.t) {
      case 'land': this.trauma = Math.min(1, this.trauma + clamp((e.impact - 8) / 26, 0, 0.55)); if (e.quality === 'hard') this.trauma = Math.min(1, this.trauma + 0.4); break;
      case 'hit': this.trauma = Math.min(1, this.trauma + clamp(e.impact / 22, 0.2, 0.9)); this.kick = -1; break;
      case 'wallJump': this.kick = 0.6; this.trauma = Math.min(1, this.trauma + 0.12); break;
      case 'jump': this.kick = 0.25; break;
      case 'vault': this.kick = 0.35; break;
      case 'smash': this.trauma = Math.min(1, this.trauma + 0.3); this.kick = 0.8; break;
      case 'boost': this.kick = 1; break;
      case 'grindStart': this.kick = 0.3; break;
      default: break;
    }
  }

  addTrauma(a: number) { this.trauma = Math.min(1, this.trauma + a); }

  update(dt: number, p: Player, yaw: number, pitch: number, world: World, aspect: number) {
    const cam = this.camera;
    this.t += dt;
    const s = p.speed;
    const speedFrac = clamp((s - 7) / 19, 0, 1);
    this.speedFrac = damp(this.speedFrac, speedFrac, 4, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.kick = damp(this.kick, 0, 7, dt);

    if (this.menu.active) {
      this.updateMenu(dt, p, aspect);
      return;
    }

    // focus point
    const crouch = p.sliding ? 0.55 : p.state === 'grind' ? 0.75 : 1;
    const tx = p.x + p.vx * 0.05, tz = p.z + p.vz * 0.05;
    const ty = p.y + 1.35 * crouch + (p.state === 'dead' ? 0 : 0);
    const kxz = 1 - Math.exp(-28 * dt);
    this.focus.x += (tx - this.focus.x) * kxz;
    this.focus.z += (tz - this.focus.z) * kxz;
    const vy = ty - this.focus.y;
    const ky = 1 - Math.exp(-(Math.abs(vy) > 3 ? 14 : 9) * dt);
    this.focus.y += vy * ky;

    // distance & fov
    const wantDist = 3.7 + 2.6 * this.speedFrac + (p.state === 'wallrun' ? 0.5 : 0) - (p.sliding ? 0.5 : 0) - this.kick * 0.2;
    this.dist = damp(this.dist, wantDist, 5, dt);
    const wantFov = this.baseFov + 20 * Math.pow(this.speedFrac, 1.15) + (p.state === 'wallrun' ? 3 : 0) + (p.sliding ? 4 : 0) + this.kick * 5;
    this.fov = damp(this.fov, wantFov, 6, dt);
    cam.fov = this.fov;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();

    // direction from yaw/pitch
    const cp = Math.cos(pitch), spn = Math.sin(pitch);
    const fx = -Math.sin(yaw) * cp, fy = spn, fz = -Math.cos(yaw) * cp;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);

    // lateral velocity relative to the camera -> roll
    const latV = p.vx * rx + p.vz * rz;
    this.lat = damp(this.lat, latV, 6, dt);
    let wantRoll = -clamp(this.lat * 0.009, -0.1, 0.1);
    if (p.state === 'wallrun') wantRoll += p.wall.side * 0.1;
    this.roll = damp(this.roll, wantRoll, 5, dt);

    const shoulder = this.shoulder = damp(this.shoulder, p.state === 'wallrun' ? -p.wall.side * 1.1 : 0.42, 6, dt);
    let px = this.focus.x - fx * this.dist + rx * shoulder;
    let py = this.focus.y - fy * this.dist + 0.3;
    let pz = this.focus.z - fz * this.dist + rz * shoulder;

    // collision: shorten the boom if geometry is in the way
    const dx = px - this.focus.x, dy = py - this.focus.y, dz = pz - this.focus.z;
    const len = Math.hypot(dx, dy, dz);
    const hit = this.boom(world, this.focus.x, this.focus.y, this.focus.z, dx / len, dy / len, dz / len, len);
    if (hit < len) {
      const k = Math.max(0.9, hit - 0.35) / len;
      px = this.focus.x + dx * k; py = this.focus.y + dy * k; pz = this.focus.z + dz * k;
    }

    // shake
    const tr = this.trauma * this.trauma * this.shakeScale;
    const n1 = Math.sin(this.t * 53.1) * Math.cos(this.t * 31.7), n2 = Math.sin(this.t * 47.3 + 1.3), n3 = Math.cos(this.t * 61.9 + 2.1);
    const hiSpeed = this.speedFrac * 0.012 * this.shakeScale;
    px += (n1 * tr * 0.22) + n2 * hiSpeed * 0.5;
    py += n2 * tr * 0.22 + n3 * hiSpeed * 0.4;
    cam.position.set(px, py, pz);
    eul.set(pitch + n3 * tr * 0.03 + this.kick * -0.01, yaw + n1 * tr * 0.03, this.roll + n2 * tr * 0.05);
    tmpQ.setFromEuler(eul);
    cam.quaternion.copy(tmpQ);
  }

  menuYaw = 0;
  private menuFocus = new THREE.Vector3();
  private updateMenu(dt: number, p: Player, aspect: number) {
    const cam = this.camera;
    const m = this.menu;
    this.menuAngle += dt * 0.2;
    this.fov = damp(this.fov, m.fov, 4, dt);
    cam.fov = this.fov; cam.aspect = aspect; cam.updateProjectionMatrix();
    const a = m.yaw + Math.sin(this.menuAngle) * 0.28;
    this.menuYaw = a;
    this.menuFocus.set(p.x, p.y + m.height, p.z);
    this.focus.lerp(this.menuFocus, 1 - Math.exp(-6 * dt));
    this.dist = damp(this.dist, m.dist, 4, dt);
    const f = this.focus;
    cam.position.set(f.x + Math.sin(a) * this.dist, f.y + Math.sin(m.pitch) * this.dist + 0.15, f.z + Math.cos(a) * this.dist);
    cam.lookAt(f.x - Math.cos(a) * m.sideShift, f.y, f.z + Math.sin(a) * m.sideShift);
  }

  /** Distance along a ray until it hits geometry (AABB slab test). */
  private boom(world: World, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number {
    const ex = ox + dx * maxT, ez = oz + dz * maxT;
    const cs = world.query(Math.min(ox, ex) - 0.3, Math.max(ox, ex) + 0.3, Math.min(oz, ez) - 0.3, Math.max(oz, ez) + 0.3, cand);
    let best = maxT;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (c.ramp) continue;
      let t0 = 0, t1 = best;
      // x slab
      if (Math.abs(dx) < 1e-6) { if (ox < c.minX || ox > c.maxX) continue; } else {
        let a = (c.minX - ox) / dx, b = (c.maxX - ox) / dx;
        if (a > b) { const t = a; a = b; b = t; }
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
        if (t0 > t1) continue;
      }
      if (Math.abs(dy) < 1e-6) { if (oy < c.minY || oy > c.maxY) continue; } else {
        let a = (c.minY - oy) / dy, b = (c.maxY - oy) / dy;
        if (a > b) { const t = a; a = b; b = t; }
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
        if (t0 > t1) continue;
      }
      if (Math.abs(dz) < 1e-6) { if (oz < c.minZ || oz > c.maxZ) continue; } else {
        let a = (c.minZ - oz) / dz, b = (c.maxZ - oz) / dz;
        if (a > b) { const t = a; a = b; b = t; }
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
        if (t0 > t1) continue;
      }
      if (t0 < best && t0 > 0.01) best = t0;
    }
    return best;
  }
}
