import * as THREE from 'three';
import type { Barrel, Hazard, Shock, Strike, Volley } from '../sim/hazards';

/**
 * Draws the action-event hazards (src/sim/hazards.ts): sentry drone + bolts, orbital strikes, rolling barrels and
 * electrified floor strips. Pure view code: it only reads the director's hazard list each frame, creating and
 * disposing small mesh groups as hazards appear and finish. Everything is positioned in world coordinates.
 */

const AMBER = 0xffb23f, CYAN = 0x19e6ff, RED = 0xff3b2b;

// --------------------------------------------------------------- shared assets
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 16);
const CYL_X = new THREE.CylinderGeometry(1, 1, 1, 12).rotateZ(Math.PI / 2);
const SPH = new THREE.SphereGeometry(1, 12, 8);
const DISC = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
const RING = new THREE.RingGeometry(0.9, 1, 64).rotateX(-Math.PI / 2);
const PLANE = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** Brighter than 1.0 so the bloom pass picks the glowing parts up. */
function glow(hex: number, k = 1.8): THREE.Color { return new THREE.Color(hex).multiplyScalar(k); }
function basic(hex: number, opacity = 1, additive = true, k = 1.6): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: glow(hex, k), transparent: opacity < 1 || additive, opacity, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
}

const BOLT_MAT = { low: basic(AMBER, 1, false, 2), high: basic(CYAN, 1, false, 2) };
const BOLT_TAIL = { low: basic(AMBER, 0.35), high: basic(CYAN, 0.35) };
const BOLT_CORE = basic(0xffffff, 1, false, 2);

let stripeTex: THREE.CanvasTexture | null = null;
let arcTex: THREE.CanvasTexture | null = null;

function makeStripeTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b1306'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#ffb23f';
  for (let i = -1; i < 3; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32 + 16, 0); g.lineTo(i * 32 + 16 + 64, 64); g.lineTo(i * 32 + 64, 64); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeArcTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.lineCap = 'round'; g.lineJoin = 'round';
  let s = 12345; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let k = 0; k < 9; k++) {
    let x = r() * 128, y = 0;
    g.beginPath(); g.moveTo(x, y);
    while (y < 128) { y += 8 + r() * 14; x += (r() - 0.5) * 34; g.lineTo(((x % 128) + 128) % 128, y); }
    g.strokeStyle = 'rgba(25,230,255,0.5)'; g.lineWidth = 7; g.stroke();
    g.strokeStyle = 'rgba(210,252,255,0.95)'; g.lineWidth = 2; g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const yawOf = (dx: number, dz: number) => Math.atan2(dx, dz);

/** Stretch a unit box between two world points (the parent group sits at the origin). */
function beam(mesh: THREE.Mesh, ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  mesh.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  mesh.lookAt(bx, by, bz);
  mesh.scale.set(thick, thick, Math.max(0.01, Math.hypot(dx, dy, dz)));
}

interface HView {
  kind: Hazard['kind'];
  group: THREE.Group;
  update(h: Hazard, time: number): void;
  dispose(): void;
}

class MatBag {
  list: THREE.Material[] = [];
  add<T extends THREE.Material>(m: T): T { this.list.push(m); return m; }
  dispose() { for (const m of this.list) m.dispose(); this.list.length = 0; }
}

// ----------------------------------------------------------------- volley
function makeVolley(v: Volley): HView {
  const bag = new MatBag();
  const group = new THREE.Group();
  const metal = bag.add(new THREE.MeshStandardMaterial({ color: 0x2b3345, roughness: 0.5, metalness: 0.6 }));
  const trim = bag.add(new THREE.MeshStandardMaterial({ color: 0x66728e, roughness: 0.45, metalness: 0.5 }));
  const eyeMat = bag.add(basic(0xff3b2b, 1, false, 1.6));
  const orbMat = bag.add(basic(AMBER, 0.9));
  const beamMat = bag.add(basic(0xffffff, 0.9));
  const rotorMat = bag.add(basic(0xcfe6ff, 0.16));
  const bladeMat = bag.add(new THREE.MeshStandardMaterial({ color: 0x10141c, roughness: 0.8 }));

  const drone = new THREE.Group();
  group.add(drone);
  const part = (geo: THREE.BufferGeometry, mat: THREE.Material, sx: number, sy: number, sz: number, x = 0, y = 0, z = 0, ry = 0) => {
    const m = new THREE.Mesh(geo, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; drone.add(m); return m;
  };
  part(BOX, metal, 1.2, 0.5, 1.2);
  part(BOX, trim, 0.7, 0.22, 0.7, 0, 0.36, 0);
  part(BOX, trim, 1.28, 0.08, 0.5, 0, -0.04, 0.2);
  part(BOX, metal, 2.9, 0.1, 0.16, 0, 0.06, 0, Math.PI / 4);
  part(BOX, metal, 2.9, 0.1, 0.16, 0, 0.06, 0, -Math.PI / 4);
  const eye = part(BOX, eyeMat, 0.7, 0.3, 0.14, 0, 0.02, 0.66);
  const blades: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    part(CYL, trim, 0.1, 0.22, 0.1, sx * 1.03, 0.1, sz * 1.03);
    part(CYL, rotorMat, 0.55, 0.02, 0.55, sx * 1.03, 0.24, sz * 1.03);
    blades.push(part(BOX, bladeMat, 1.0, 0.03, 0.09, sx * 1.03, 0.25, sz * 1.03));
  }
  const orb = new THREE.Mesh(SPH, orbMat); orb.position.set(0, 0.02, 0.95); drone.add(orb);
  drone.rotation.y = yawOf(-v.fx, -v.fz);
  drone.scale.setScalar(1.35); // a little oversized so it reads from 30 m

  const beamMesh = new THREE.Mesh(BOX, beamMat); beamMesh.visible = false; group.add(beamMesh);

  const bolts = v.bolts.map((b) => {
    const g = new THREE.Group();
    const h = 0.6, cy = b.high ? 1.28 : 0.42;
    const body = new THREE.Mesh(BOX, b.high ? BOLT_MAT.high : BOLT_MAT.low); body.scale.set(0.9, h, 0.8); body.position.y = cy;
    const core = new THREE.Mesh(BOX, BOLT_CORE); core.scale.set(0.4, h * 0.5, 1.0); core.position.y = cy;
    const tail = new THREE.Mesh(BOX, b.high ? BOLT_TAIL.high : BOLT_TAIL.low); tail.scale.set(0.5, h * 0.6, 2.4); tail.position.set(0, cy, -1.6);
    g.add(body, core, tail);
    g.visible = false;
    group.add(g);
    return g;
  });

  return {
    kind: 'volley',
    group,
    update(hz, time) {
      const s = hz as Volley;
      drone.position.set(s.x, s.y, s.z);
      const spin = time * 60;
      blades.forEach((b, i) => { b.rotation.y = spin * (i % 2 ? 1 : -1) + i; });
      drone.rotation.z = Math.sin(time * 2.3) * 0.04;
      // charge-up: a growing orb in the colour of the shot that is coming
      let charging = -1, fired = -1;
      for (let i = 0; i < s.bolts.length; i++) {
        const b = s.bolts[i];
        if (b.state === 'charge' && charging < 0) charging = i;
        if (b.state === 'fly' && b.age < 0.12) fired = i;
        const bg = bolts[i];
        if (b.state === 'fly') {
          bg.visible = true;
          bg.position.set(b.x, b.y, b.z);
          bg.rotation.y = yawOf(b.dx, b.dz);
        } else bg.visible = false;
      }
      if (charging >= 0) {
        const b = s.bolts[charging];
        const k = Math.min(1, Math.max(0, (s.t - b.chargeAt) / Math.max(0.05, b.fireAt - b.chargeAt)));
        const col = b.high ? CYAN : AMBER;
        orb.visible = true;
        orb.scale.setScalar(0.08 + 0.42 * k * (0.85 + 0.15 * Math.sin(time * 50)));
        orbMat.color.copy(glow(col, 2));
        eyeMat.color.copy(glow(col, 2));
        eye.scale.y = 0.3 + 0.1 * Math.sin(time * 40) * k;
      } else {
        orb.visible = false;
        eyeMat.color.copy(glow(s.state === 'leave' ? 0x445066 : 0xff3b2b, 1.4));
        eye.scale.y = 0.3;
      }
      if (fired >= 0) {
        const b = s.bolts[fired];
        beamMesh.visible = true;
        beamMat.color.copy(glow(b.high ? CYAN : AMBER, 2));
        beamMat.opacity = 0.9 * (1 - b.age / 0.12);
        const m = new THREE.Vector3(0, 0.02, 0.95).applyEuler(drone.rotation).add(drone.position);
        beam(beamMesh, m.x, m.y, m.z, b.x, b.y + (b.high ? 1.28 : 0.42), b.z, 0.14);
      } else beamMesh.visible = false;
    },
    dispose() { bag.dispose(); },
  };
}

// ----------------------------------------------------------------- strike
function makeStrike(): HView {
  const bag = new MatBag();
  const group = new THREE.Group();
  const baseMat = bag.add(basic(RED, 0.2, true, 1.2));
  const fillMat = bag.add(basic(RED, 0.4, true, 1.5));
  const ringMat = bag.add(basic(RED, 0.9, true, 1.8));
  const laserMat = bag.add(basic(RED, 0.5, true, 1.8));
  const colMat = bag.add(basic(0xffe2b0, 0.9, true, 2));
  const glareMat = bag.add(basic(0xffffff, 0.8, true, 2));

  const base = new THREE.Mesh(DISC, baseMat);
  const fill = new THREE.Mesh(DISC, fillMat);
  const ring = new THREE.Mesh(RING, ringMat);
  const laser = new THREE.Mesh(CYL, laserMat); laser.scale.set(0.07, 26, 0.07); laser.position.y = 26;
  const col = new THREE.Mesh(CYL, colMat); col.position.y = 30;
  const glare = new THREE.Mesh(DISC, glareMat);
  for (const m of [base, fill, ring, laser, col, glare]) { m.renderOrder = 3; group.add(m); }
  base.position.y = 0.04; fill.position.y = 0.06; ring.position.y = 0.08; glare.position.y = 0.1;

  return {
    kind: 'strike',
    group,
    update(hz, time) {
      const s = hz as Strike;
      group.position.set(s.x, s.y, s.z);
      const r = s.r;
      if (s.state === 'warn') {
        const k = Math.min(1, s.t / s.warn);
        const blink = 0.5 + 0.5 * Math.sin(time * (7 + 26 * k * k));
        base.visible = fill.visible = ring.visible = laser.visible = true;
        col.visible = glare.visible = false;
        base.scale.set(r, 1, r);
        ring.scale.set(r, 1, r);
        const fr = r * Math.max(0.02, k);
        fill.scale.set(fr, 1, fr);
        baseMat.opacity = 0.14 + 0.1 * blink;
        fillMat.opacity = 0.22 + 0.35 * k;
        ringMat.opacity = 0.55 + 0.45 * blink;
        laserMat.opacity = 0.15 + 0.6 * k;
        laser.scale.x = laser.scale.z = 0.05 + 0.1 * k;
      } else if (s.state === 'blast') {
        const k = Math.min(1, s.blastT / 0.5);
        base.visible = false; laser.visible = false;
        fill.visible = ring.visible = glare.visible = col.visible = true;
        fill.scale.set(r, 1, r); fillMat.opacity = 0.5 * (1 - k);
        ring.scale.set(r * (1 + k * 0.25), 1, r * (1 + k * 0.25)); ringMat.opacity = 1 - k;
        glare.scale.set(r, 1, r); glareMat.opacity = 0.9 * (1 - k) * (1 - k);
        const cr = r * (0.88 + 0.2 * k) * (1 - 0.35 * k);
        col.scale.set(cr, 30, cr);
        colMat.opacity = 0.85 * (1 - k * k);
      } else {
        group.visible = false;
      }
    },
    dispose() { bag.dispose(); },
  };
}

// ----------------------------------------------------------------- barrel
function makeBarrel(): HView {
  const bag = new MatBag();
  const group = new THREE.Group();
  const wood = bag.add(new THREE.MeshStandardMaterial({ color: 0x8a4a22, roughness: 0.8, emissive: 0x3a1204 }));
  const steel = bag.add(new THREE.MeshStandardMaterial({ color: 0x3b414e, roughness: 0.45, metalness: 0.7 }));
  const hot = bag.add(basic(0xff5a2b, 1, false, 1.7));
  const spin = new THREE.Group();
  group.add(spin);
  const part = (mat: THREE.Material, sx: number, sy: number, sz: number, x = 0) => {
    const m = new THREE.Mesh(CYL_X, mat); m.scale.set(sx, sy, sz); m.position.x = x; m.castShadow = true; spin.add(m);
  };
  part(wood, 1.1, 0.55, 0.55);
  part(steel, 0.12, 0.585, 0.585, -0.4);
  part(steel, 0.12, 0.585, 0.585, 0.4);
  part(hot, 0.14, 0.592, 0.592, 0);
  // hazard studs on the end caps so the rolling is readable
  for (const sx of [-1, 1]) { const m = new THREE.Mesh(BOX, hot); m.scale.set(0.04, 0.5, 0.12); m.position.x = sx * 0.56; spin.add(m); }
  return {
    kind: 'barrel',
    group,
    update(hz) {
      const b = hz as Barrel;
      group.position.set(b.x, b.y + 0.55, b.z);
      group.rotation.y = yawOf(b.dx, b.dz);
      spin.rotation.x = b.roll;
    },
    dispose() { bag.dispose(); },
  };
}

// ------------------------------------------------------------------ shock
function makeShock(): HView {
  const bag = new MatBag();
  const group = new THREE.Group();
  const tilt = new THREE.Group();
  group.add(tilt);
  stripeTex ??= makeStripeTex();
  arcTex ??= makeArcTex();
  const st = stripeTex.clone(); st.needsUpdate = true;
  const at = arcTex.clone(); at.needsUpdate = true;
  const warnMat = bag.add(new THREE.MeshBasicMaterial({ map: st, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const glowMat = bag.add(basic(CYAN, 0.35, true, 1.6));
  const arcMat = bag.add(new THREE.MeshBasicMaterial({ map: at, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, color: glow(0xffffff, 1.5), toneMapped: false }));
  const fieldMat = bag.add(basic(CYAN, 0.12, true, 1.5));
  const pylonMat = bag.add(new THREE.MeshStandardMaterial({ color: 0x2b3345, roughness: 0.5, metalness: 0.6 }));
  const lampMat = bag.add(basic(AMBER, 1, false, 2));

  const strip = new THREE.Mesh(PLANE, warnMat); strip.position.y = 0.04; strip.renderOrder = 2;
  const gl = new THREE.Mesh(PLANE, glowMat); gl.position.y = 0.05; gl.renderOrder = 2;
  const arcs = new THREE.Mesh(PLANE, arcMat); arcs.position.y = 0.07; arcs.renderOrder = 3;
  const field = new THREE.Mesh(BOX, fieldMat); field.position.y = 0.3; field.renderOrder = 4;
  tilt.add(strip, gl, arcs, field);
  const pylons: THREE.Mesh[] = [];
  const lamps: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const p = new THREE.Mesh(BOX, pylonMat); p.castShadow = true; tilt.add(p); pylons.push(p);
    const l = new THREE.Mesh(BOX, lampMat); tilt.add(l); lamps.push(l);
    void sx;
  }
  let sized = false;
  return {
    kind: 'shock',
    group,
    update(hz, time) {
      const s = hz as Shock;
      group.position.set(s.x, s.y, s.z);
      group.rotation.y = yawOf(s.fx, s.fz);
      tilt.rotation.x = -Math.atan(s.slope);
      if (!sized) {
        sized = true;
        for (const m of [strip, gl, arcs]) m.scale.set(s.wid, 1, s.len);
        field.scale.set(s.wid, 0.6, s.len);
        st.repeat.set(Math.max(1, s.wid / 1.3), Math.max(1, s.len / 1.3));
        at.repeat.set(Math.max(1, s.wid / 3), Math.max(1, s.len / 3));
        pylons.forEach((p, i) => { const x = (i ? 1 : -1) * (s.wid / 2 + 0.2); p.scale.set(0.34, 1.0, 0.34); p.position.set(x, 0.5, 0); lamps[i].scale.set(0.26, 0.2, 0.26); lamps[i].position.set(x, 1.08, 0); });
      }
      if (s.state === 'warn') {
        const k = Math.min(1, s.t / s.warn);
        const blink = 0.5 + 0.5 * Math.sin(time * (8 + 24 * k * k));
        strip.visible = true; gl.visible = false; arcs.visible = false; field.visible = false;
        warnMat.opacity = 0.35 + 0.35 * blink * (0.4 + 0.6 * k);
        lampMat.color.copy(glow(AMBER, 1 + blink * 1.4));
      } else if (s.state === 'on') {
        strip.visible = false; gl.visible = true; arcs.visible = true; field.visible = true;
        glowMat.opacity = 0.3 + 0.2 * Math.sin(time * 60);
        arcMat.opacity = 0.85 + 0.15 * Math.sin(time * 90);
        at.offset.set(Math.random(), Math.random());
        lampMat.color.copy(glow(CYAN, 2.4));
      } else {
        const k = Math.min(1, (s.t - s.warn - s.live) / 0.4);
        strip.visible = false; arcs.visible = false; field.visible = false; gl.visible = true;
        glowMat.opacity = 0.2 * (1 - k);
        lampMat.color.copy(glow(0x445066, 1));
      }
    },
    dispose() { bag.dispose(); st.dispose(); at.dispose(); },
  };
}

// ------------------------------------------------------------------- view
export class HazardView {
  readonly root = new THREE.Group();
  private views = new Map<number, HView>();

  update(hazards: readonly Hazard[], time: number) {
    const seen = new Set<number>();
    for (const h of hazards) {
      seen.add(h.id);
      let v = this.views.get(h.id);
      if (v && v.kind !== h.kind) { this.root.remove(v.group); v.dispose(); this.views.delete(h.id); v = undefined; }
      if (!v) {
        v = h.kind === 'volley' ? makeVolley(h) : h.kind === 'strike' ? makeStrike() : h.kind === 'barrel' ? makeBarrel() : makeShock();
        this.views.set(h.id, v);
        this.root.add(v.group);
      }
      v.update(h, time);
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      this.root.remove(v.group);
      v.dispose();
      this.views.delete(id);
    }
  }

  clear() { this.update([], 0); }
}
