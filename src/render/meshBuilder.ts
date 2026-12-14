import * as THREE from 'three';
import type { Piece, SegmentData } from '../sim/types';
import { THEMES } from '../sim/themes';
import { MAT_COUNT } from '../sim/materials';
import { makeFacadeSets, makeSolidTextures, rngFrom } from './textures';

/** Geometry accumulator for one material kind. */
class Acc {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  idx: number[] = [];
  n = 0;
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, r: number, g: number, b: number, uvs?: number[]) {
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    for (let i = 0; i < 3; i++) { this.nor.push(nx, ny, nz); this.col.push(r, g, b); }
    if (uvs) this.uv.push(...uvs); else this.uv.push(0, 0, 0, 0, 0, 0);
    this.idx.push(this.n, this.n + 1, this.n + 2);
    this.n += 3;
  }
  quad(p0: number[], p1: number[], p2: number[], p3: number[], r: number, g: number, b: number, uvs?: number[]) {
    // p0..p3 counter-clockwise when seen from outside
    const a = this.n;
    const u = uvs ?? [0, 0, 0, 0, 0, 0, 0, 0];
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (let i = 0; i < 4; i++) {
      const p = i === 0 ? p0 : i === 1 ? p1 : i === 2 ? p2 : p3;
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
      this.col.push(r, g, b);
      this.uv.push(u[i * 2], u[i * 2 + 1]);
    }
    this.idx.push(a, a + 1, a + 2, a, a + 2, a + 3);
    this.n += 4;
  }
  quadOut(p0: number[], p1: number[], p2: number[], p3: number[], c: number[], r: number, g: number, b: number, uvs?: number[]) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (p0[0] + p1[0] + p2[0] + p3[0]) / 4 - c[0], my = (p0[1] + p1[1] + p2[1] + p3[1]) / 4 - c[1], mz = (p0[2] + p1[2] + p2[2] + p3[2]) / 4 - c[2];
    if (nx * mx + ny * my + nz * mz >= 0) this.quad(p0, p1, p2, p3, r, g, b, uvs);
    else this.quad(p0, p3, p2, p1, r, g, b, uvs ? [uvs[0], uvs[1], uvs[6], uvs[7], uvs[4], uvs[5], uvs[2], uvs[3]] : undefined);
  }
  triOut(a: number[], b2: number[], c2: number[], c: number[], r: number, g: number, bl: number) {
    const ux = b2[0] - a[0], uy = b2[1] - a[1], uz = b2[2] - a[2], vx = c2[0] - a[0], vy = c2[1] - a[1], vz = c2[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (a[0] + b2[0] + c2[0]) / 3 - c[0], my = (a[1] + b2[1] + c2[1]) / 3 - c[1], mz = (a[2] + b2[2] + c2[2]) / 3 - c[2];
    if (nx * mx + ny * my + nz * mz >= 0) this.tri(a[0], a[1], a[2], b2[0], b2[1], b2[2], c2[0], c2[1], c2[2], r, g, bl);
    else this.tri(a[0], a[1], a[2], c2[0], c2[1], c2[2], b2[0], b2[1], b2[2], r, g, bl);
  }
  build(): THREE.BufferGeometry | null {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.n > 65000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const FACADE_W = 28; // metres per facade texture tile
const FACADE_H = 28;
const PANEL = 6;

/** Metres per texture tile, roughness, metalness, bump strength for each solid material (see sim/materials). */
const MAT_DEF = [
  { scale: 4, rough: 0.92, metal: 0.04, bump: 1.6 }, // concrete
  { scale: 8, rough: 0.96, metal: 0.0, bump: 1.3 }, // asphalt
  { scale: 2, rough: 0.5, metal: 0.3, bump: 2.0 }, // diamond plate
  { scale: 4, rough: 0.55, metal: 0.28, bump: 1.6 }, // panels
  { scale: 4, rough: 0.92, metal: 0.0, bump: 2.0 }, // brick
  { scale: 2.4, rough: 0.3, metal: 0.1, bump: 1.0 }, // tile
  { scale: 2, rough: 0.6, metal: 0.3, bump: 2.0 }, // grating
  { scale: 2, rough: 0.65, metal: 0.28, bump: 2.5 }, // corrugated
  { scale: 3, rough: 0.7, metal: 0.05, bump: 1.0 }, // hazard
];

const tmpC = new THREE.Color();

function colorOf(hex: number, kind: number): [number, number, number] {
  tmpC.setHex(hex, THREE.SRGBColorSpace);
  // vertex colours are in linear space
  const k = kind === 2 ? 1.25 : 1;
  return [tmpC.r * k, tmpC.g * k, tmpC.b * k];
}

/** Accumulator slot of a piece: solid materials first, then facade, emissive, glass. */
function slotOf(p: Piece): number {
  return p.kind === 0 ? (p.mat ?? 0) : MAT_COUNT + p.kind - 1;
}

function addBox(acc: Acc, p: Piece) {
  const [r, g, b] = colorOf(p.color, p.kind);
  const hx = p.sx / 2, hy = p.sy / 2, hz = p.sz / 2;
  const x0 = p.cx - hx, x1 = p.cx + hx, y0 = p.cy - hy, y1 = p.cy + hy, z0 = p.cz - hz, z1 = p.cz + hz;
  const fac = p.kind === 1;
  const sol = p.kind === 0;
  const sc = sol ? MAT_DEF[p.mat ?? 0].scale : PANEL;
  const uvSide = (hA: number, hB: number, vA: number, vB: number): number[] =>
    fac ? [hA / FACADE_W, vA / FACADE_H, hB / FACADE_W, vA / FACADE_H, hB / FACADE_W, vB / FACADE_H, hA / FACADE_W, vB / FACADE_H]
      : sol ? [hA / sc, vA / sc, hB / sc, vA / sc, hB / sc, vB / sc, hA / sc, vB / sc] : undefined as unknown as number[];
  const uvTop = (aA: number, aB: number, bA: number, bB: number): number[] =>
    fac ? [0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02]
      : sol ? [aA / sc, bA / sc, aB / sc, bA / sc, aB / sc, bB / sc, aA / sc, bB / sc] : undefined as unknown as number[];
  // +X
  acc.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], r, g, b, uvSide(z1, z0, y0, y1));
  // -X
  acc.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], r, g, b, uvSide(z0, z1, y0, y1));
  // +Y
  acc.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], r, g, b, uvTop(x0, x1, z1, z0));
  // -Y
  if (p.kind !== 2 || p.sy > 0.2) acc.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], r, g, b, uvTop(x0, x1, z0, z1));
  // +Z
  acc.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], r, g, b, uvSide(x0, x1, y0, y1));
  // -Z
  acc.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], r, g, b, uvSide(x1, x0, y0, y1));
}

function addCyl(acc: Acc, p: Piece) {
  const [r, g, b] = colorOf(p.color, p.kind);
  const rad = p.sx / 2, half = p.sy / 2;
  const N = rad < 0.2 ? 6 : rad < 0.8 ? 10 : 14;
  const ax = p.axis ?? 1;
  const cen = [p.cx, p.cy, p.cz];
  const sol = p.kind === 0;
  const sc = sol ? MAT_DEF[p.mat ?? 0].scale : 1;
  const circ = Math.PI * p.sx;
  const axisPos = ax === 1 ? p.cy : ax === 0 ? p.cx : p.cz;
  const P = (a: number, h: number): number[] => {
    const c = Math.cos(a) * rad, s = Math.sin(a) * rad;
    if (ax === 1) return [p.cx + c, p.cy + h, p.cz + s];
    if (ax === 0) return [p.cx + h, p.cy + c, p.cz + s];
    return [p.cx + c, p.cy + s, p.cz + h];
  };
  const ctr = (h: number): number[] => (ax === 1 ? [p.cx, p.cy + h, p.cz] : ax === 0 ? [p.cx + h, p.cy, p.cz] : [p.cx, p.cy, p.cz + h]);
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
    const A = P(a0, -half), B = P(a1, -half), C = P(a1, half), D = P(a0, half);
    const u0 = (i / N) * circ / sc, u1 = ((i + 1) / N) * circ / sc, v0 = (axisPos - half) / sc, v1 = (axisPos + half) / sc;
    acc.quadOut(A, B, C, D, cen, r, g, b, sol ? [u0, v0, u1, v0, u1, v1, u0, v1] : undefined);
    acc.triOut(ctr(-half), A, B, cen, r, g, b);
    acc.triOut(ctr(half), D, C, cen, r, g, b);
  }
}

function addWedge(acc: Acc, p: Piece) {
  const [r, g, b] = colorOf(p.color, p.kind);
  const hx = p.sx / 2, hz = p.sz / 2;
  const x0 = p.cx - hx, x1 = p.cx + hx, z0 = p.cz - hz, z1 = p.cz + hz;
  const yb = p.cy;
  const hi = p.whi ?? true;
  const yMax = hi ? p.y0! : p.y1!; // top height at the max-coordinate end
  const yMin = hi ? p.y1! : p.y0!; // top height at the min-coordinate end
  const cen = [p.cx, (yb + Math.max(yMax, yMin)) / 2 - 0.5, p.cz];
  const u = (a: number, b2: number) => [a / PANEL, b2 / PANEL, a / PANEL, b2 / PANEL, a / PANEL, b2 / PANEL, a / PANEL, b2 / PANEL];
  const z = u(0, 0);
  if ((p.wax ?? 2) === 2) {
    acc.quadOut([x0, yMax, z1], [x1, yMax, z1], [x1, yMin, z0], [x0, yMin, z0], cen, r, g, b, [x0 / PANEL, z1 / PANEL, x1 / PANEL, z1 / PANEL, x1 / PANEL, z0 / PANEL, x0 / PANEL, z0 / PANEL]);
    acc.quadOut([x1, yb, z1], [x1, yb, z0], [x1, yMin, z0], [x1, yMax, z1], cen, r, g, b, z);
    acc.quadOut([x0, yb, z0], [x0, yb, z1], [x0, yMax, z1], [x0, yMin, z0], cen, r, g, b, z);
    acc.quadOut([x0, yb, z1], [x1, yb, z1], [x1, yMax, z1], [x0, yMax, z1], cen, r, g, b, z);
    acc.quadOut([x1, yb, z0], [x0, yb, z0], [x0, yMin, z0], [x1, yMin, z0], cen, r, g, b, z);
  } else {
    acc.quadOut([x1, yMax, z1], [x1, yMax, z0], [x0, yMin, z0], [x0, yMin, z1], cen, r, g, b, [x1 / PANEL, z1 / PANEL, x1 / PANEL, z0 / PANEL, x0 / PANEL, z0 / PANEL, x0 / PANEL, z1 / PANEL]);
    acc.quadOut([x0, yb, z1], [x1, yb, z1], [x1, yMax, z1], [x0, yMin, z1], cen, r, g, b, z);
    acc.quadOut([x1, yb, z0], [x0, yb, z0], [x0, yMin, z0], [x1, yMax, z0], cen, r, g, b, z);
    acc.quadOut([x1, yb, z1], [x1, yb, z0], [x1, yMax, z0], [x1, yMax, z1], cen, r, g, b, z);
    acc.quadOut([x0, yb, z0], [x0, yb, z1], [x0, yMin, z1], [x0, yMin, z0], cen, r, g, b, z);
  }
}

function addBar(acc: Acc, p: Piece) {
  const [r, g, b] = colorOf(p.color, p.kind);
  const ax = p.cx, ay = p.cy, az = p.cz, bx = p.ex!, by = p.ey!, bz = p.ez!;
  let dx = bx - ax, dy = by - ay, dz = bz - az;
  const L = Math.hypot(dx, dy, dz) || 1;
  dx /= L; dy /= L; dz /= L;
  // perpendicular basis
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(dy) > 0.95) { ux = 1; uy = 0; }
  let sx = dy * uz - dz * uy, sy = dz * ux - dx * uz, sz = dx * uy - dy * ux;
  let sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl; sy /= sl; sz /= sl;
  let tx = sy * dz - sz * dy, ty = sz * dx - sx * dz, tz = sx * dy - sy * dx;
  const h = p.sx / 2;
  sx *= h; sy *= h; sz *= h; tx *= h; ty *= h; tz *= h;
  const c = (px: number, py: number, pz: number, s1: number, t1: number) => [px + sx * s1 + tx * t1, py + sy * s1 + ty * t1, pz + sz * s1 + tz * t1];
  const A = [c(ax, ay, az, -1, -1), c(ax, ay, az, 1, -1), c(ax, ay, az, 1, 1), c(ax, ay, az, -1, 1)];
  const B = [c(bx, by, bz, -1, -1), c(bx, by, bz, 1, -1), c(bx, by, bz, 1, 1), c(bx, by, bz, -1, 1)];
  const cen = [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    acc.quadOut(A[i], B[i], B[j], A[j], cen, r, g, b);
  }
  acc.quadOut(A[0], A[3], A[2], A[1], cen, r, g, b);
  acc.quadOut(B[0], B[1], B[2], B[3], cen, r, g, b);
}

export function addPiece(acc: Acc, p: Piece) {
  switch (p.shape) {
    case 0: addBox(acc, p); break;
    case 1: addCyl(acc, p); break;
    case 2: addWedge(acc, p); break;
    case 3: addBar(acc, p); break;
  }
}

export interface SegmentMeshes {
  group: THREE.Group;
  dynMeshes: { mesh: THREE.Mesh; mover?: SegmentData['movers'][number]; collider?: SegmentData['colliders'][number]; base: THREE.Vector3 }[];
  dispose(): void;
}

export interface Materials {
  /** one per solid material id */
  solid: THREE.Material[];
  emissive: THREE.Material;
  glass: THREE.Material;
  /** one per theme */
  facade: THREE.Material[];
}

export function buildSegmentMeshes(seg: SegmentData, mats: Materials): SegmentMeshes {
  const group = new THREE.Group();
  const slots = MAT_COUNT + 3;
  const accs: Acc[] = [];
  for (let i = 0; i < slots; i++) accs.push(new Acc());
  for (const p of seg.pieces) addPiece(accs[slotOf(p)], p);
  const slotMat = (i: number): THREE.Material => (i < MAT_COUNT ? mats.solid[i] : i === MAT_COUNT ? mats.facade[seg.theme] : i === MAT_COUNT + 1 ? mats.emissive : mats.glass);
  const geoms: THREE.BufferGeometry[] = [];
  for (let k = 0; k < slots; k++) {
    const g = accs[k].build();
    if (!g) continue;
    geoms.push(g);
    const mesh = new THREE.Mesh(g, slotMat(k));
    const lit = k <= MAT_COUNT; // solids + facade take shadows
    mesh.castShadow = lit;
    mesh.receiveShadow = lit;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.frustumCulled = true;
    if (k === MAT_COUNT + 2) mesh.renderOrder = 2;
    group.add(mesh);
  }
  const dynMeshes: SegmentMeshes['dynMeshes'] = [];
  for (const d of seg.dyn) {
    const acc = new Acc();
    // build around origin so the mesh can be translated by the mover
    const p = d.piece;
    const local: Piece = { ...p, cx: 0, cy: 0, cz: 0 };
    addPiece(acc, local);
    const g = acc.build();
    if (!g) continue;
    geoms.push(g);
    const mesh = new THREE.Mesh(g, slotMat(slotOf(p)));
    mesh.position.set(p.cx, p.cy, p.cz);
    mesh.castShadow = p.kind === 0;
    mesh.receiveShadow = p.kind === 0;
    if (p.kind === 3) mesh.renderOrder = 2;
    group.add(mesh);
    dynMeshes.push({ mesh, mover: d.mover, collider: d.collider, base: mesh.position.clone() });
  }
  return {
    group, dynMeshes,
    dispose() { for (const g of geoms) g.dispose(); },
  };
}

export function makeGroundTexture(): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  const rnd = rngFrom(7);
  x.fillStyle = '#05060a';
  x.fillRect(0, 0, S, S);
  // street grid glow
  x.strokeStyle = 'rgba(255,255,255,0.35)';
  x.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const p = (i + 0.5) * (S / 8) + (rnd() - 0.5) * 12;
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, S); x.stroke();
    x.beginPath(); x.moveTo(0, p); x.lineTo(S, p); x.stroke();
  }
  for (let i = 0; i < 1600; i++) {
    const a = 0.25 + rnd() * 0.75;
    x.fillStyle = `rgba(255,255,255,${a})`;
    const s = 1 + rnd() * 2.2;
    x.fillRect(rnd() * S, rnd() * S, s, s);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}

export function createMaterials(): Materials {
  const solidTex = makeSolidTextures();
  const facadeSets = makeFacadeSets();
  const solid = solidTex.map((t, i) => new THREE.MeshStandardMaterial({
    vertexColors: true, map: t.map, bumpMap: t.bump, bumpScale: MAT_DEF[i].bump, roughness: MAT_DEF[i].rough, metalness: MAT_DEF[i].metal,
  }));
  const emissive = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });
  const glass = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.34, roughness: 0.08, metalness: 0.6, depthWrite: false, emissive: 0x2a8ea0, emissiveIntensity: 0.6 });
  const facade = THEMES.map((th) => {
    const f = facadeSets[th.facade];
    return new THREE.MeshStandardMaterial({
      vertexColors: true, map: f.albedo, emissiveMap: f.glow, emissive: new THREE.Color(th.window), emissiveIntensity: th.id === 4 ? 0.55 : 1.3,
      bumpMap: f.bump, bumpScale: 1.6, roughness: 0.6, metalness: 0.15,
    });
  });
  return { solid, emissive, glass, facade };
}
