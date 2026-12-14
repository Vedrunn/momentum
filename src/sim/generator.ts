import { C, Surface, jumpReach, type SurfaceId } from './constants';
import { Rng, clamp, lerp, smoothstep } from './math';
import { THEMES, type ChunkType, type ThemeDef } from './themes';
import { MAT } from './materials';
import { POWERS, POWER_KINDS, type PowerKind, type Pickup } from './powers';
import type { Collider, HintAction, Mover, Piece, RouteHint, SegmentData } from './types';

let COLLIDER_ID = 1;
let RAIL_ID = 1;
let PICKUP_ID = 1;

export const SEG_LEN = 92;
const TUN_W = 6.6;

// gameplay colour language (always bright + emissive so it reads in any theme)
const COL_VAULT = 0xffd23f;
const COL_SLIDE = 0xff5a3c;
const COL_GLASS = 0x6af0ff;
const COL_RAIL = 0xc8fbff;
const COL_WALL = 0xd45cff;

export function mix(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(lerp(ar, br, t)) << 16) | (Math.round(lerp(ag, bg, t)) << 8) | Math.round(lerp(ab, bb, t));
}
export function shade(c: number, k: number): number {
  const r = clamp(Math.round(((c >> 16) & 255) * k), 0, 255);
  const g = clamp(Math.round(((c >> 8) & 255) * k), 0, 255);
  const b = clamp(Math.round((c & 255) * k), 0, 255);
  return (r << 16) | (g << 8) | b;
}

const GATE: Record<ChunkType, number> = {
  flat: 0, gap: 0, stairs: 0.04, rampUp: 0.06, downhill: 0.03, vaultRow: 0, slideGate: 0.08, crawl: 0.18,
  rail: 0.1, wallRun: 0.16, canyon: 0.38, movers: 0.28, pillars: 0.22, beams: 0.32, glass: 0.1,
};
const HARD = new Set<ChunkType>(['canyon', 'wallRun', 'movers', 'pillars', 'beams', 'rail']);

export interface Cursor { x: number; y: number; z: number; w: number }

interface Rect { x0: number; x1: number; z0: number; z1: number }
interface PendingTurn { ca: number; sa: number; ox: number; oz: number; s0: number }

export class Generator {
  rng: Rng;
  c: Cursor = { x: 0, y: 0, z: 0, w: 7 };
  segIndex = 0;
  zones: { sFrom: number; theme: number }[] = [];
  themeId: number;
  speedEst = 11;
  perf = 0;
  spawn = { x: 0, y: 0, z: -5 };
  /** number of corners generated so far */
  turns = 0;
  /** scatter powerup pickups along the course */
  pickups = true;

  private th: ThemeDef;
  private seg!: SegmentData;
  private lastChunk: ChunkType | '' = '';
  private recent: ChunkType[] = [];
  private d = 0;
  private zoneLeft = 0;
  private sinceHard = 2;
  private forceGap = false;
  private cbox = { minX: 0, maxX: 0, minTop: 0, maxTop: 0 };
  private deco: Rng;
  private tunnelX = 0;

  // ---- leg frames: every straight stretch is generated in its own local frame
  /** world X = ox + lx*ca + lz*sa ; world Z = oz - lx*sa + lz*ca  (ca/sa are exact quarter-turn values) */
  private fr = { ca: 1, sa: 0, ox: 0, oz: 0 };
  /** path distance at local z = 0 of the current frame */
  private legS0 = 0;
  private legId = 0;
  /** metres of path left before the next corner is due */
  private legLeft = 0;
  /** direction of the next planned turn (+1 right, -1 left) */
  private nextSide = 1;
  private lastX = 0;
  private twist = 0;
  private pending: PendingTurn | null = null;
  private afterTurn = false;
  // local lateral extent of the current segment (for backdrop placement)
  private lx0 = 0;
  private lx1 = 0;
  // footprints of generated geometry and of the planned next leg, to keep the backdrop off the path
  private corridors: (Rect & { idx: number })[] = [];
  private future: Rect | null = null;
  // powerups
  private pk: Rng;
  private pickupLeft = 0;
  private lastPickKind: PowerKind | '' = '';
  private lastPlat = { x: 0, y: 0, zA: 0, zB: 0 };
  /** 0..1.6: how far past the normal difficulty ceiling the run has gone */
  over = 0;

  constructor(public seed: number, startTheme = 0) {
    this.rng = new Rng(seed);
    this.deco = new Rng(seed ^ 0x9e3779b9);
    this.pk = new Rng(seed ^ 0x51f15e);
    this.pickupLeft = this.pk.range(90, 150);
    this.themeId = startTheme;
    this.th = THEMES[startTheme];
    this.c.y = this.th.baseY;
    this.c.w = 8;
    this.spawn = { x: 0, y: this.c.y, z: -5 };
    this.zones.push({ sFrom: 0, theme: startTheme });
    this.zoneLeft = this.rng.int(5, 7);
    this.planLeg();
    this.legLeft = this.rng.range(300, 380); // a calm first stretch
  }

  // ----------------------------------------------------------- public API
  /** Path distance covered by everything generated so far. */
  get pathEnd(): number { return this.legS0 - this.c.z; }

  /** Difficulty 0..1 for a given travelled distance. */
  difficulty(distance: number): number {
    const base = Math.pow(clamp(distance / 3600, 0, 1), 0.85) * 0.86;
    return clamp(base + this.perf * 0.14, 0, 1);
  }

  next(): SegmentData {
    const first = this.segIndex === 0;
    if (this.pending) this.applyTurn();
    if (!first && this.zoneLeft <= 0 && !this.afterTurn) this.switchTheme();
    this.th = THEMES[this.themeId];
    this.d = this.difficulty(this.legS0 - this.c.z);
    this.over = clamp((this.legS0 - this.c.z - 2400) / 5000, 0, 1.6);
    this.beginSegment();
    if (first) this.startPlatform();
    if (this.afterTurn) { this.afterTurn = false; this.runOut(); }
    while (this.seg.zStart - this.c.z < SEG_LEN) {
      if (this.cornerDue()) { this.chunkCorner(); break; }
      this.chunk();
    }
    this.zoneLeft--;
    return this.finish();
  }

  /** Theme blend for environment: takes path distance, returns [from, to, t]. */
  themeBlend(s: number): [number, number, number] {
    const zs = this.zones;
    for (let i = zs.length - 1; i >= 0; i--) {
      if (s >= zs[i].sFrom - 40 || i === 0) {
        const prev = i > 0 ? zs[i - 1].theme : zs[i].theme;
        const t = i === 0 ? 1 : smoothstep(zs[i].sFrom - 40, zs[i].sFrom + 70, s);
        return [prev, zs[i].theme, t];
      }
    }
    return [zs[0].theme, zs[0].theme, 1];
  }

  // ------------------------------------------------------------ leg frames
  private wX(lx: number, lz: number) { const f = this.fr; return f.ox + lx * f.ca + lz * f.sa; }
  private wZ(lx: number, lz: number) { const f = this.fr; return f.oz - lx * f.sa + lz * f.ca; }
  private odd() { return this.fr.sa !== 0; }

  /** World rectangle of a local-frame rectangle. */
  private wrect(lx0: number, lx1: number, lz0: number, lz1: number): Rect {
    const ax = this.wX(lx0, lz0), bx = this.wX(lx1, lz1), az = this.wZ(lx0, lz0), bz = this.wZ(lx1, lz1);
    return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz) };
  }

  /** Transform a local-frame piece into world space. */
  private tp(p: Piece): Piece {
    const f = this.fr;
    const o: Piece = { ...p };
    o.cx = this.wX(p.cx, p.cz); o.cz = this.wZ(p.cx, p.cz);
    if (p.ex !== undefined) { o.ex = this.wX(p.ex, p.ez!); o.ez = this.wZ(p.ex, p.ez!); }
    if (f.sa !== 0) {
      o.sx = p.sz; o.sz = p.sx;
      if (p.shape === 1) o.axis = p.axis === 0 ? 2 : p.axis === 2 ? 0 : p.axis;
      if (p.shape === 2) { o.wax = 0; o.whi = f.sa > 0; }
    } else if (p.shape === 2) { o.wax = 2; o.whi = true; }
    return o;
  }

  private rampInfo(r: { y0: number; y1: number }) {
    const odd = this.odd();
    return { y0: r.y0, y1: r.y1, ax: (odd ? 0 : 2) as 0 | 2, hi: odd ? this.fr.sa > 0 : true };
  }

  /** Metres of straight path before the next corner, and which way it turns. */
  private planLeg() {
    const rng = this.rng, d = this.d;
    const alongZ = this.fr.sa === 0;
    let L: number;
    if (this.twist > 0) {
      this.twist--;
      L = alongZ ? rng.range(60, 104) : rng.range(46, 82);
    } else {
      if (d > 0.08 && rng.chance(0.1 + 0.28 * d + 0.15 * this.over)) this.twist = rng.int(2, 3);
      L = alongZ ? rng.range(200, 360) : rng.range(105, 205);
      L *= lerp(1, 0.82, d);
    }
    this.legLeft = L;
    if (!alongZ) {
      // heading -X (sa > 0): turn right back to -Z ; heading +X (sa < 0): turn left
      this.nextSide = this.fr.sa > 0 ? 1 : -1;
    } else {
      const wx = this.wX(this.c.x, this.c.z);
      if (wx > 90) this.nextSide = -1;
      else if (wx < -90) this.nextSide = 1;
      else if (this.lastX !== 0 && (this.twist > 0 || rng.chance(0.75))) this.nextSide = this.lastX;
      else this.nextSide = rng.chance(0.5) ? 1 : -1;
      this.lastX = this.nextSide;
    }
  }

  private cornerDue(): boolean {
    return this.legLeft <= 0 && !this.th.enclosed && !this.forceGap && this.segIndex > 1;
  }

  private applyTurn() {
    const t = this.pending!;
    this.pending = null;
    this.fr = { ca: t.ca, sa: t.sa, ox: t.ox, oz: t.oz };
    this.legS0 = t.s0;
    this.legId++;
    this.c.x = 0; this.c.z = 0;
    this.tunnelX = 0;
    this.turns++;
    this.planLeg();
    this.afterTurn = true;
  }

  /** Is a world rectangle (already inflated) clear of everything but the current segment? */
  private blocked(r: Rect): boolean {
    const idx = this.seg.index;
    for (const c of this.corridors) {
      if (c.idx === idx) continue;
      if (r.x0 < c.x1 && r.x1 > c.x0 && r.z0 < c.z1 && r.z1 > c.z0) return true;
    }
    const f = this.future;
    if (f && r.x0 < f.x1 && r.x1 > f.x0 && r.z0 < f.z1 && r.z1 > f.z0) return true;
    return false;
  }

  /** Estimate where the next leg will run, once a corner is near, so backdrop avoids it. */
  private updateFuture() {
    this.future = null;
    if (this.th.enclosed || this.legLeft > SEG_LEN * 2.6 + 60) return;
    const P = 34, side = this.nextSide;
    const cz = this.c.z - Math.max(0, this.legLeft) - 40 - P / 2;
    const xa = this.c.x - 16, xb = this.c.x + side * (P / 2 + 480);
    this.future = this.wrect(Math.min(xa, xb) - 14, Math.max(xa, xb) + 14, cz - 22, cz + 22);
  }

  // ---------------------------------------------------------- segment setup
  private switchTheme() {
    let n = this.themeId;
    const recent = new Set([this.themeId, this.zones.length > 1 ? this.zones[this.zones.length - 2].theme : -1]);
    for (let i = 0; i < 20 && recent.has(n); i++) n = this.rng.int(0, THEMES.length - 1);
    this.themeId = n;
    this.tunnelX = this.c.x;
    this.zoneLeft = this.rng.int(5, 8);
    this.zones.push({ sFrom: this.legS0 - this.c.z, theme: n });
    if (this.zones.length > 6) this.zones.shift();
    this.forceGap = true;
  }

  private beginSegment() {
    const f = this.fr;
    this.lx0 = Infinity; this.lx1 = -Infinity;
    this.seg = {
      index: this.segIndex++, theme: this.themeId, leg: this.legId,
      ox: f.ox, oz: f.oz, ca: f.ca, sa: f.sa, fx: -f.sa, fz: -f.ca,
      sOrigin: this.legS0, lc: 0, sStart: this.legS0 - this.c.z, sEnd: this.legS0 - this.c.z,
      zStart: this.c.z, zEnd: this.c.z,
      pieces: [], dyn: [], colliders: [], rails: [], movers: [], pads: [], pickups: [], hints: [],
      minTop: Infinity, zMin: Infinity, zMax: -Infinity, xMin: Infinity, xMax: -Infinity,
      endX: 0, endY: 0, chunks: [],
    };
    this.updateFuture();
  }

  private finish(): SegmentData {
    const s = this.seg;
    s.zEnd = this.c.z;
    s.sEnd = this.legS0 - this.c.z;
    s.lc = (this.lx0 + this.lx1) / 2;
    s.endX = this.wX(this.c.x, this.c.z);
    s.endY = this.c.y;
    for (const c of s.colliders) {
      if (c.minZ < s.zMin) s.zMin = c.minZ;
      if (c.maxZ > s.zMax) s.zMax = c.maxZ;
      if (c.minX < s.xMin) s.xMin = c.minX;
      if (c.maxX > s.xMax) s.xMax = c.maxX;
    }
    for (const r of s.rails) {
      s.zMin = Math.min(s.zMin, r.az, r.bz) - 1; s.zMax = Math.max(s.zMax, r.az, r.bz) + 1;
      s.xMin = Math.min(s.xMin, r.ax, r.bx) - 1; s.xMax = Math.max(s.xMax, r.ax, r.bx) + 1;
    }
    for (const k of s.pickups) {
      s.zMin = Math.min(s.zMin, k.z - 2); s.zMax = Math.max(s.zMax, k.z + 2);
      s.xMin = Math.min(s.xMin, k.x - 2); s.xMax = Math.max(s.xMax, k.x + 2);
    }
    if (!isFinite(s.minTop)) s.minTop = this.c.y;
    this.skyline();
    this.corridors.push({ idx: s.index, x0: s.xMin - 5, x1: s.xMax + 5, z0: s.zMin - 5, z1: s.zMax + 5 });
    while (this.corridors.length && this.corridors[0].idx < s.index - 14) this.corridors.shift();
    return s;
  }

  // ------------------------------------------------------------ primitives
  private piece(p: Piece) { this.seg.pieces.push(this.tp(p)); }

  private box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: number, kind: 0 | 1 | 2 | 3 = 0, mat?: number) {
    this.piece({ kind, shape: 0, cx, cy, cz, sx, sy, sz, color, mat });
  }
  private cyl(cx: number, cy: number, cz: number, diam: number, len: number, axis: 0 | 1 | 2, color: number, kind: 0 | 1 | 2 | 3 = 0, mat?: number) {
    this.piece({ kind, shape: 1, cx, cy, cz, sx: diam, sy: len, sz: diam, color, axis, mat });
  }
  private bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number, color: number, kind: 0 | 1 | 2 | 3 = 2, mat?: number) {
    this.piece({ kind, shape: 3, cx: ax, cy: ay, cz: az, sx: thick, sy: thick, sz: thick, color, ex: bx, ey: by, ez: bz, mat });
  }
  private wedge(cx: number, baseY: number, cz: number, sx: number, sz: number, y0: number, y1: number, color: number, kind: 0 | 1 | 2 | 3 = 0, mat?: number) {
    this.piece({ kind, shape: 2, cx, cy: baseY, cz, sx, sy: 0, sz, color, y0, y1, mat });
  }
  private bodyKind(): 0 | 1 { return this.th.id === 6 ? 0 : 1; }

  private solid(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number,
    o: { wall?: boolean; vault?: boolean; breakable?: boolean; surface?: SurfaceId; ramp?: { y0: number; y1: number } } = {}): Collider {
    if (minX < this.lx0) this.lx0 = minX;
    if (maxX > this.lx1) this.lx1 = maxX;
    const ax = this.wX(minX, minZ), bx = this.wX(maxX, maxZ), az = this.wZ(minX, minZ), bz = this.wZ(maxX, maxZ);
    const c: Collider = {
      id: COLLIDER_ID++,
      minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minY, maxY, minZ: Math.min(az, bz), maxZ: Math.max(az, bz),
      surface: o.surface ?? this.th.surface, wallRun: !!o.wall, vaultable: o.vault ?? true, breakable: !!o.breakable,
      enabled: true, ramp: o.ramp ? this.rampInfo(o.ramp) : undefined,
    };
    this.seg.colliders.push(c);
    return c;
  }

  private hint(x: number, y: number, z: number, action: HintAction, extra: { until?: number; side?: number } & Partial<Pick<RouteHint, 'ex' | 'ez' | 'nfx' | 'nfz' | 'rad'>> = {}) {
    const h: RouteHint = {
      x: this.wX(x, z), y, z: this.wZ(x, z), action, s: this.legS0 - z, l: x, leg: this.legId,
      side: extra.side, ex: extra.ex, ez: extra.ez, nfx: extra.nfx, nfz: extra.nfz, rad: extra.rad,
    };
    if (extra.until !== undefined) h.untilS = this.legS0 - extra.until;
    this.seg.hints.push(h);
  }

  private top(y: number) {
    if (y < this.seg.minTop) this.seg.minTop = y;
    if (y < this.cbox.minTop) this.cbox.minTop = y;
    if (y > this.cbox.maxTop) this.cbox.maxTop = y;
  }

  private vRef() { return Math.max(9.6, 0.5 * this.speedEst + 4.3); }
  private runway() { return Math.max(9, this.speedEst * lerp(0.95, 0.62, this.d) * (1 - 0.14 * Math.min(this.over, 1))); }
  private laneScale() { return clamp(1 - 0.17 * this.d - 0.1 * Math.min(this.over, 1), 0.7, 1); }
  private laneW(): number { const th = this.th; return Math.max(3.8, this.rng.range(th.laneW[0], th.laneW[1]) * this.laneScale()); }
  private targetY() { return this.th.baseY + 4 * Math.sin((this.legS0 - this.c.z) / 260); }

  private pickDy(): number {
    const bias = clamp((this.targetY() - this.c.y) * 0.25, -3, 1);
    return clamp(bias + this.rng.range(-1.1, 0.9), -4.5, 1.25);
  }

  private lip(x: number, y: number, z: number, w: number, dir: number, color = this.th.accent) {
    this.box(x, y + 0.04, z - dir * 0.22, w, 0.08, 0.44, color, 2);
  }

  /** Walkable building top. zA > zB. */
  private platform(x: number, y: number, zA: number, zB: number, w: number, o: { surface?: SurfaceId; body?: number } = {}) {
    const th = this.th, rng = this.deco;
    if (th.enclosed) { x = this.tunnelX; w = TUN_W; }
    const len = zA - zB, cz = (zA + zB) / 2;
    this.solid(x - w / 2, y - 60, zB, x + w / 2, y, zA, { surface: o.surface });
    this.top(y);
    if (x - w / 2 < this.cbox.minX) this.cbox.minX = x - w / 2;
    if (x + w / 2 > this.cbox.maxX) this.cbox.maxX = x + w / 2;
    const bodyH = rng.range(20, 46);
    const body = o.body ?? shade(th.body, rng.range(0.85, 1.25));
    const roofC = shade(th.roof, rng.range(0.9, 1.12));
    this.box(x, y - 0.3, cz, w, 0.6, len, roofC, 0, th.roofMat);
    this.box(x, y - 0.6 - bodyH / 2, cz, w, bodyH, len, body, this.bodyKind(), th.wallMat);
    // relief on the sides (outside the walkable area): cornice, ledges and fins
    const dark = shade(roofC, 0.72);
    for (const sd of [-1, 1]) {
      this.box(x + sd * (w / 2 + 0.13), y - 0.78, cz, 0.26, 0.36, len, dark, 0, MAT.CONCRETE);
      for (const d of [7.5, 15.5, 24]) if (bodyH > d + 3) this.box(x + sd * (w / 2 + 0.16), y - d, cz, 0.32, 0.45, len, shade(body, 1.35), 0, th.wallMat);
      for (let z = zB + 3; z < zA - 2; z += 8) this.box(x + sd * (w / 2 + 0.12), y - 0.6 - bodyH / 2, z, 0.24, bodyH, 0.55, shade(body, 1.2), 0, th.wallMat);
    }
    // neon edges
    this.box(x - w / 2 + 0.09, y + 0.03, cz, 0.18, 0.06, len, th.edge, 2);
    this.box(x + w / 2 - 0.09, y + 0.03, cz, 0.18, 0.06, len, th.edge, 2);
    // transverse seams for speed perception + expansion joints
    const dim = shade(th.edge, 0.22);
    for (let z = zA - 3; z > zB + 1; z -= 6) this.box(x, y + 0.012, z, w - 0.6, 0.02, 0.1, dim, 2);
    for (let z = zA - 9; z > zB + 2; z -= 12) this.box(x, y + 0.007, z, w - 0.3, 0.014, 0.07, shade(roofC, 0.45), 0, MAT.CONCRETE);
    // flush roof details: manholes and vent grates
    const nd = Math.floor(len / 16);
    for (let i = 0; i < nd; i++) {
      if (!rng.chance(0.6)) continue;
      const z = zB + rng.range(2, len - 2), dx = rng.range(-w / 2 + 1.3, w / 2 - 1.3);
      if (rng.chance(0.5)) this.cyl(x + dx, y + 0.013, z, 0.9, 0.026, 1, shade(roofC, 0.55), 0, MAT.PLATE);
      else this.box(x + dx, y + 0.013, z, 1.2, 0.026, 0.8, shade(roofC, 0.5), 0, MAT.GRATE);
    }
    this.sideProps(x, y, zA, zB, w, bodyH, body);
    this.decor(x, y, zA, zB, w);
  }

  /** Things bolted onto the sides of the building: AC units, pipes, signs, balconies. */
  private sideProps(x: number, y: number, zA: number, zB: number, w: number, bodyH: number, body: number) {
    const th = this.th, r = this.deco;
    const len = zA - zB;
    const n = Math.floor(len / 13);
    for (let i = 0; i < n; i++) {
      if (!r.chance(0.65)) continue;
      const sd = r.sign(), z = zB + r.range(2, len - 2);
      const sx = x + sd * (w / 2);
      switch (r.int(0, 3)) {
        case 0: { // AC unit with fan
          const yy = y - r.range(3, 9);
          this.box(sx + sd * 0.4, yy, z, 0.8, 0.72, 1.1, 0xc4c9d0, 0, MAT.PLATE);
          this.cyl(sx + sd * 0.82, yy, z, 0.56, 0.06, 0, 0x23262e);
          this.box(sx + sd * 0.4, yy - 0.5, z, 0.5, 0.2, 0.7, shade(body, 0.6), 0, MAT.PLATE);
          break;
        }
        case 1: { // vertical pipe run with brackets
          this.cyl(sx + sd * 0.18, y - 0.6 - bodyH / 2, z, 0.22, bodyH, 1, shade(body, 0.62), 0, MAT.CORRUGATED);
          for (let d = 4; d < bodyH; d += 6) this.box(sx + sd * 0.12, y - d, z, 0.26, 0.12, 0.34, shade(body, 1.5), 0, MAT.PLATE);
          break;
        }
        case 2: { // neon sign
          const sh = r.range(2.5, 5), yy = y - r.range(4, 11);
          this.box(sx + sd * 0.15, yy, z, 0.3, sh, 1.2, shade(body, 0.55), 0, MAT.PANEL);
          this.box(sx + sd * 0.32, yy, z, 0.06, sh - 0.4, 0.9, r.chance(0.5) ? th.accent : th.accent2, 2);
          break;
        }
        default: { // balcony slab with rail
          const yy = y - r.range(4, 10);
          this.box(sx + sd * 0.62, yy, z, 1.24, 0.18, 2.6, shade(body, 1.45), 0, MAT.CONCRETE);
          this.box(sx + sd * 1.2, yy + 0.55, z, 0.05, 0.05, 2.6, shade(body, 0.5), 0, MAT.PLATE);
          for (let k = -1; k <= 1; k++) this.box(sx + sd * 1.2, yy + 0.3, z + k * 1.2, 0.05, 0.6, 0.05, shade(body, 0.5), 0, MAT.PLATE);
          break;
        }
      }
    }
  }

  private decor(x: number, y: number, zA: number, zB: number, w: number) {
    const th = this.th, r = this.deco;
    const len = zA - zB;
    const n = Math.floor(len / 7);
    for (let i = 0; i < n; i++) {
      if (!r.chance(0.55)) continue;
      const z = zB + r.range(1, len - 1);
      const side = r.sign();
      const ex = x + side * (w / 2 - 0.12);
      switch (th.id) {
        case 0: case 4: case 7: { // antenna mast with cross arms and a beacon
          const h = r.range(3, 12);
          this.box(ex, y + 0.05, z, 0.34, 0.1, 0.34, shade(th.body, 1.4), 0, MAT.PLATE);
          this.cyl(ex, y + h / 2, z, 0.1, h, 1, shade(th.body, 1.6), 0, MAT.PLATE);
          this.box(ex, y + h * 0.55, z, 0.06, 0.06, 1.0, shade(th.body, 1.6), 0, MAT.PLATE);
          this.box(ex, y + h * 0.8, z, 0.06, 0.06, 0.6, shade(th.body, 1.6), 0, MAT.PLATE);
          this.box(ex, y + h, z, 0.28, 0.28, 0.28, r.chance(0.5) ? th.accent : th.accent2, 2);
          break;
        }
        case 2: case 5: { // lamp post with arm and head
          const h = 5.2;
          this.box(ex, y + 0.06, z, 0.4, 0.12, 0.4, shade(th.body, 1.3), 0, MAT.PLATE);
          this.cyl(ex, y + h / 2, z, 0.14, h, 1, shade(th.body, 1.2), 0, MAT.PLATE);
          this.bar(ex, y + h - 0.05, z, ex - side * 0.6, y + h, z, 0.07, shade(th.body, 1.2), 0, MAT.PLATE);
          this.box(ex - side * 0.6, y + h, z, 1.3, 0.1, 0.34, th.edge, 2);
          if (th.id === 5) this.box(ex, y + h + 0.3, z, 0.3, 0.3, 0.3, th.accent, 2);
          break;
        }
        case 1: { // vent stack with a hazard collar
          const h = r.range(3, 9);
          this.cyl(ex + side * 1.4, y + h / 2 - 8, z, 1.4, h + 16, 1, shade(th.body, 1.1), 0, MAT.CORRUGATED);
          this.cyl(ex + side * 1.4, y + h - 2.2, z, 1.46, 0.6, 1, 0xffffff, 0, MAT.HAZARD);
          this.cyl(ex + side * 1.4, y + h - 0.7, z, 1.5, 0.3, 1, th.edge, 2);
          break;
        }
        case 3: { // scaffold bay
          const h = r.range(3, 7);
          for (const dz of [0, 3]) this.cyl(ex, y + h / 2, z + dz, 0.12, h, 1, th.edge, 0, MAT.PLATE);
          for (const k of [0.45, 1]) this.bar(ex, y + h * k, z, ex, y + h * k, z + 3, 0.07, th.edge, 0, MAT.PLATE);
          this.bar(ex, y + 0.1, z, ex, y + h, z + 3, 0.05, th.edge, 0, MAT.PLATE);
          break;
        }
        case 6: {
          this.cyl(ex, y + 4.8, z, 0.5, 6, 2, shade(th.body, 1.3), 0, MAT.CORRUGATED);
          break;
        }
        default: break;
      }
    }
  }

  /** Glowing arrival/take-off markers. */
  private markGap(takeX: number, takeY: number, takeZ: number, takeW: number, landX: number, landY: number, landZ: number, landW: number) {
    this.lip(takeX, takeY, takeZ, takeW, -1, this.th.edge);
    this.lip(landX, landY, landZ, landW, 1, this.th.edge);
  }

  private platformHere(len: number, w?: number, o: { surface?: SurfaceId } = {}) {
    const c = this.c;
    if (w !== undefined) c.w = w;
    this.platform(c.x, c.y, c.z, c.z - len, c.w, o);
    this.lastPlat = { x: c.x, y: c.y, zA: c.z, zB: c.z - len };
    const zA = c.z;
    c.z -= len;
    return zA;
  }

  private addPad(x: number, y: number, z: number) {
    const th = this.th;
    const pr = this.wrect(x - 1.5, x + 1.5, z - 2, z + 2);
    this.seg.pads.push({ minX: pr.x0, maxX: pr.x1, minZ: pr.z0, maxZ: pr.z1, y, boost: 2.8 });
    this.box(x, y + 0.02, z, 3, 0.04, 4, shade(th.accent2, 0.35), 2);
    for (let i = -1; i <= 1; i++) {
      const zz = z + i * 1.1;
      this.bar(x - 1.2, y + 0.06, zz + 0.45, x, y + 0.06, zz - 0.35, 0.16, th.accent2, 2);
      this.bar(x + 1.2, y + 0.06, zz + 0.45, x, y + 0.06, zz - 0.35, 0.16, th.accent2, 2);
    }
  }

  private addRail(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    const Ax = this.wX(ax, az), Az = this.wZ(ax, az), Bx = this.wX(bx, bz), Bz = this.wZ(bx, bz);
    const dx = Bx - Ax, dy = by - ay, dz = Bz - Az;
    const len = Math.hypot(dx, dy, dz);
    this.seg.rails.push({ id: RAIL_ID++, ax: Ax, ay, az: Az, bx: Bx, by, bz: Bz, dx: dx / len, dy: dy / len, dz: dz / len, len });
    this.bar(ax, ay - 0.1, az, bx, by - 0.1, bz, 0.13, COL_RAIL, 2);
    this.bar(ax, ay - 0.22, az, bx, by - 0.22, bz, 0.2, 0x242a38, 0);
  }

  private railPosts(x: number, yTop: number, zA: number, zB: number, ayA: number, ayB: number, zRefA: number, zRefB: number) {
    for (let z = zA - 1; z > zB; z -= 5) {
      const t = (z - zRefA) / (zRefB - zRefA);
      const ry = lerp(ayA, ayB, t) - 0.3;
      if (ry > yTop + 0.1) this.box(x, (ry + yTop) / 2, z, 0.12, ry - yTop, 0.12, 0x3a4152, 0);
    }
  }

  // ---------------------------------------------------------------- chunks
  private startPlatform() {
    const c = this.c, th = this.th;
    const len = 44;
    this.platformHere(len, 9);
    const z = 0;
    // start line
    for (let i = 0; i < 4; i++) this.box(0, c.y + 0.03, z - 4 - i * 2, 7, 0.05, 0.5, i % 2 ? th.accent : th.edge, 2);
    this.hint(0, c.y, -20, 'run');
  }

  // --------------------------------------------------------------- corners
  /** Floor chevron pointing along the local-frame unit vector (tx, tz). */
  private chev(px: number, py: number, pz: number, tx: number, tz: number, size: number, color: number) {
    const nx = -tz, nz = tx;
    const tipx = px + tx * size * 0.7, tipz = pz + tz * size * 0.7;
    const bx = px - tx * size * 0.45, bz = pz - tz * size * 0.45;
    this.bar(bx + nx * size, py, bz + nz * size, tipx, py, tipz, 0.24, color, 2);
    this.bar(bx - nx * size, py, bz - nz * size, tipx, py, tipz, 0.24, color, 2);
  }

  /**
   * A 90-degree corner: a straight approach marked with chevrons, then a square plaza the
   * runner has to carve through by steering (mouse). The exit lane leaves from the middle of
   * the plaza's side; the segment ends here and the next one is generated in the new frame.
   */
  private chunkCorner() {
    const c = this.c, th = this.th, side = this.nextSide;
    this.cbox = { minX: c.x - c.w / 2, maxX: c.x + c.w / 2, minTop: c.y, maxTop: c.y };
    // the corner is generated long before the runner arrives, so size it for a decent speed
    const sp = Math.max(this.speedEst, 17);
    const P = clamp(Math.round(sp * 0.9 + 6), 21, 34);
    const lead = clamp(Math.round(sp * 1.5), 26, 40);
    const s0 = this.legS0 - c.z;
    const zA = this.platformHere(lead);
    const x0 = c.x, y = c.y;
    this.hint(x0, y, zA - 2, 'run');
    // approach: chevrons across the lane pointing toward the turn
    for (let z = zA - lead + 5; z < zA - 3; z += 5) this.chev(x0, y + 0.13, z, side, 0, Math.min(1.3, c.w * 0.2), th.accent);

    const zP = c.z; // plaza near edge
    this.platform(x0, y, zP, zP - P, P);
    c.z = zP - P; c.x = x0;
    const zc = zP - P / 2, R = P / 2;
    // chevrons following the ideal arc across the plaza floor
    for (let k = 1; k <= 3; k++) {
      const phi = k * 0.42;
      const px = x0 + side * R * (1 - Math.cos(phi)), pz = zP - R * Math.sin(phi);
      this.chev(px, y + 0.13, pz, side * Math.sin(phi), -Math.cos(phi), 1.25, th.accent2);
    }
    // big chevron boards just beyond the far edge, facing the approach
    const zf = zP - P - 0.9;
    const signs = P >= 24 ? 3 : 2;
    for (let i = 0; i < signs; i++) {
      const sx = x0 + (signs === 3 ? (i - 1) * P * 0.3 : (i - 0.5) * P * 0.4);
      const cy = y + 3.4;
      this.box(sx, cy, zf, 4.6, 4.6, 0.3, shade(th.body, 0.45), 0);
      this.box(sx, y - 0.9, zf, 0.4, 4.2, 0.3, shade(th.body, 0.6), 0);
      this.bar(sx - side * 1.0, cy + 1.7, zf + 0.2, sx + side * 0.9, cy, zf + 0.2, 0.42, th.accent, 2);
      this.bar(sx - side * 1.0, cy - 1.7, zf + 0.2, sx + side * 0.9, cy, zf + 0.2, 0.42, th.accent, 2);
      this.box(sx, cy + 2.45, zf + 0.12, 4.8, 0.14, 0.2, th.edge, 2);
    }
    // tall beacons on the far corners so the turn is visible from far away
    for (const bx of [x0 - P / 2 - 0.35, x0 + P / 2 + 0.35]) this.box(bx, y + 14, zP - P - 0.35, 0.5, 40, 0.5, th.accent2, 2);

    // set up the next leg
    const lxE = x0 + side * P / 2;
    const ex = this.wX(lxE, zc), ez = this.wZ(lxE, zc);
    const ang = Math.atan2(this.fr.sa, this.fr.ca) - side * Math.PI / 2;
    const ca2 = Math.round(Math.cos(ang)), sa2 = Math.round(Math.sin(ang));
    this.hint(x0, y, zP, 'turn', { side, ex, ez, nfx: -sa2, nfz: -ca2, rad: R });
    this.pending = { ca: ca2, sa: sa2, ox: ex, oz: ez, s0: this.legS0 - (zP - P) };
    this.future = this.wrect(Math.min(lxE, lxE + side * 480) - 4, Math.max(lxE, lxE + side * 480) + 4, zc - 20, zc + 20);
    this.seg.chunks.push(`corner@${Math.round(s0)}`);
    this.lastChunk = 'flat';
    this.recent.length = 0;
    this.sinceHard = 2;
  }

  /** First stretch of a new leg: a clear lane to get back up to speed. */
  private runOut() {
    const c = this.c, th = this.th, rng = this.rng;
    c.w = this.laneW();
    this.cbox = { minX: c.x - c.w / 2, maxX: c.x + c.w / 2, minTop: c.y, maxTop: c.y };
    const zA = this.platformHere(rng.range(24, 32), c.w);
    for (let k = 0; k < 3; k++) this.chev(c.x, c.y + 0.13, zA - 5 - k * 4.5, 0, -1, Math.min(1.3, c.w * 0.2), th.accent2);
    this.hint(c.x, c.y, zA - 2, 'run');
    this.seg.chunks.push(`runout@${Math.round(this.legS0 - zA)}`);
    this.sinceHard = 0;
  }

  private chooseChunk(): ChunkType {
    const th = this.th, d = this.d, rng = this.rng;
    const need = this.targetY() - this.c.y;
    let total = 0;
    const list: [ChunkType, number][] = [];
    for (const k of Object.keys(th.weights) as ChunkType[]) {
      let w = th.weights[k] ?? 0;
      if (d < GATE[k]) continue;
      if (k === this.lastChunk) w *= 0.12;
      else if (this.recent.includes(k)) w *= 0.6;
      if (k === 'rampUp') w *= need > 2.5 ? 4 : need < -2 ? 0.2 : 1;
      if (k === 'downhill') w *= need < -2.5 ? 4 : need > 2 ? 0.2 : 1;
      if (k === 'stairs') w *= Math.abs(need) > 2 ? 2 : 1;
      if (k === 'flat') w *= this.sinceHard < 1 ? 2.5 : 1;
      if (HARD.has(k)) { w *= 1 + d * 0.8 + this.over * 0.9; if (this.sinceHard < 1) w *= 0.35 + 0.4 * d + 0.25 * Math.min(this.over, 1); }
      if (k === 'flat') w *= (1 - d * 0.5) * (1 - 0.45 * Math.min(this.over, 1));
      if (w > 0) { list.push([k, w]); total += w; }
    }
    let r = rng.next() * total;
    for (const [k, w] of list) { r -= w; if (r <= 0) return k; }
    return 'gap';
  }

  private chunk() {
    let t: ChunkType;
    if (this.seg.chunks.length === 0 && this.segIndex === 1) t = 'flat';
    else if (this.forceGap) { t = 'gap'; this.forceGap = false; } else t = this.chooseChunk();
    if (this.th.enclosed) { this.c.x = this.tunnelX; this.c.w = TUN_W; }
    const z0 = this.c.z;
    this.cbox = { minX: this.c.x - this.c.w / 2, maxX: this.c.x + this.c.w / 2, minTop: this.c.y, maxTop: this.c.y };
    switch (t) {
      case 'flat': this.chunkFlat(); break;
      case 'gap': this.chunkGap(); break;
      case 'stairs': this.chunkStairs(); break;
      case 'rampUp': this.chunkRampUp(); break;
      case 'downhill': this.chunkDownhill(); break;
      case 'vaultRow': this.chunkVaultRow(); break;
      case 'slideGate': this.chunkSlideGate(); break;
      case 'crawl': this.chunkCrawl(); break;
      case 'rail': this.chunkRail(); break;
      case 'wallRun': this.chunkWallRun(false); break;
      case 'canyon': this.chunkWallRun(true); break;
      case 'movers': this.chunkMovers(); break;
      case 'pillars': this.chunkPillars(); break;
      case 'beams': this.chunkBeams(); break;
      case 'glass': this.chunkGlass(); break;
    }
    if (this.th.enclosed) { this.tunnel(z0, this.c.z); this.c.x = this.tunnelX; this.c.w = TUN_W; }
    this.lastChunk = t;
    this.recent.push(t);
    if (this.recent.length > 3) this.recent.shift();
    this.sinceHard = HARD.has(t) ? 0 : this.sinceHard + 1;
    this.legLeft -= z0 - this.c.z;
    if (this.pickups) { this.pickupLeft -= z0 - this.c.z; if (this.pickupLeft <= 0) this.platformPickup(t); }
    this.seg.chunks.push(`${t}@${Math.round(this.legS0 - z0)}`);
    // keep lateral drift bounded
    if (Math.abs(this.c.x) > 46) this.c.x *= 0.97;
  }

  // -------------------------------------------------------------- powerups
  private pickKind(): PowerKind {
    let tot = 0;
    for (const k of POWER_KINDS) if (k !== this.lastPickKind) tot += POWERS[k].weight;
    let r = this.pk.next() * tot;
    for (const k of POWER_KINDS) { if (k === this.lastPickKind) continue; r -= POWERS[k].weight; if (r <= 0) { this.lastPickKind = k; return k; } }
    this.lastPickKind = 'turbo';
    return 'turbo';
  }

  private addPickup(lx: number, y: number, lz: number) {
    const p: Pickup = { id: PICKUP_ID++, kind: this.pickKind(), x: this.wX(lx, lz), y, z: this.wZ(lx, lz), taken: false };
    this.seg.pickups.push(p);
    this.pickupLeft = this.pk.range(110, 190) * lerp(1, 0.85, this.d);
  }

  /** Place a pickup at the middle of the last platform when the chunk allows it. */
  private platformPickup(t: ChunkType) {
    if (t !== 'flat' && t !== 'gap' && t !== 'stairs' && t !== 'rampUp' && t !== 'downhill') return;
    const lp = this.lastPlat;
    if (lp.zA - lp.zB < 10) return;
    this.addPickup(lp.x, lp.y + 1.15, (lp.zA + lp.zB) / 2);
  }

  private chunkFlat() {
    const c = this.c, rng = this.rng;
    const len = rng.range(16, 28);
    const zA = this.platformHere(len);
    if (rng.chance(0.3 + this.d * 0.15)) this.addPad(c.x, c.y, zA - len * 0.5);
    this.hint(c.x, c.y, zA - 2, 'run');
  }

  private chunkGap() {
    const c = this.c, rng = this.rng, d = this.d;
    const dy = this.pickDy();
    const maxG = clamp((0.82 + 0.09 * Math.min(this.over, 1)) * jumpReach(this.vRef(), dy), 2.8, 9.5 + this.over);
    const G = lerp(2.6, maxG, clamp(d * 1.15 + rng.range(-0.1, 0.45), 0.05, 1));
    const nw = this.th.enclosed ? this.c.w : this.laneW();
    // the runner can only strafe so far during the flight
    const latMax = Math.min(lerp(0.6, 4.2, d), 3.0 * (G / Math.max(this.vRef(), 8)) + nw / 2 - 0.9);
    let lat = this.th.enclosed ? 0 : rng.range(-1, 1) * Math.max(0.5, latMax);
    if (Math.abs(c.x + lat) > 44) lat = -lat;
    const take = { x: c.x, y: c.y, z: c.z, w: c.w };
    this.hint(take.x, take.y, take.z, 'jump');
    c.z -= G; c.x += lat; c.y += dy;
    const len = Math.max(this.runway(), rng.range(13, 20));
    const zA = this.platformHere(len, nw);
    this.markGap(take.x, take.y, take.z, take.w, c.x, c.y, zA, c.w);
    this.hint(c.x, c.y, zA - 2, 'run');
    if (this.pickups && this.pickupLeft <= 0 && G > 4 && this.pk.chance(0.45)) this.addPickup((take.x + c.x) / 2, take.y + 1.9 + Math.max(0, dy) * 0.5, take.z - G / 2);
  }

  private chunkStairs() {
    const c = this.c, rng = this.rng;
    const up = c.y < this.targetY() - 1 || rng.chance(0.4);
    const n = rng.int(3, 5);
    for (let i = 0; i < n; i++) {
      const h = up ? rng.range(0.6, 1.0) : -rng.range(1.2, 2.2);
      c.y += h;
      const len = up ? rng.range(4.5, 6) : rng.range(5.5, 8);
      const zA = this.platformHere(len);
      this.hint(c.x, c.y, zA - 1, 'run');
    }
    this.platformHere(Math.max(10, this.runway() * 0.6));
  }

  private rampGeom(x: number, y: number, zA: number, L: number, w: number, rise: number) {
    const th = this.th;
    const zB = zA - L;
    this.solid(x - w / 2, Math.min(y, y + rise) - 60, zB, x + w / 2, Math.max(y, y + rise), zA, { ramp: { y0: y, y1: y + rise } });
    this.top(Math.min(y, y + rise));
    this.wedge(x, Math.min(y, y + rise) - 0.5, (zA + zB) / 2, w, L, y, y + rise, shade(th.roof, 1.1), 0, MAT.PLATE);
    this.box(x, Math.min(y, y + rise) - 25, (zA + zB) / 2, w, 50, L, shade(th.body, 1), this.bodyKind(), th.wallMat);
    // glowing side rails on the slope
    this.bar(x - w / 2 + 0.1, y + 0.06, zA, x - w / 2 + 0.1, y + rise + 0.06, zB, 0.16, th.edge, 2);
    this.bar(x + w / 2 - 0.1, y + 0.06, zA, x + w / 2 - 0.1, y + rise + 0.06, zB, 0.16, th.edge, 2);
    // direction chevrons painted on the slope
    const n = Math.max(1, Math.floor(L / 6));
    const yAt = (z: number) => y + rise * (zA - z) / L + 0.09;
    for (let i = 0; i < n; i++) {
      const zz = zA - L * (i + 0.5) / n;
      this.bar(x - 1.0, yAt(zz + 0.55), zz + 0.55, x, yAt(zz - 0.55), zz - 0.55, 0.2, th.accent2, 2);
      this.bar(x + 1.0, yAt(zz + 0.55), zz + 0.55, x, yAt(zz - 0.55), zz - 0.55, 0.2, th.accent2, 2);
    }
    // cornice under the slope edges
    for (const sd of [-1, 1]) this.bar(x + sd * (w / 2 + 0.1), y - 0.1, zA, x + sd * (w / 2 + 0.1), y + rise - 0.1, zB, 0.22, shade(th.roof, 0.7), 0, MAT.CONCRETE);
    if (x - w / 2 < this.cbox.minX) this.cbox.minX = x - w / 2;
    if (x + w / 2 > this.cbox.maxX) this.cbox.maxX = x + w / 2;
  }

  private chunkRampUp() {
    const c = this.c, rng = this.rng, d = this.d;
    const rise = rng.range(1.4, 3.0);
    const slope = rng.range(0.2, 0.27);
    const L = rise / slope;
    const climb = c.y < this.targetY() - 2 || rng.chance(0.3);
    this.rampGeom(c.x, c.y, c.z, L, c.w, rise);
    this.hint(c.x, c.y, c.z - 2, 'run');
    c.z -= L;
    c.y += rise;
    if (climb) {
      this.platformHere(Math.max(12, this.runway() * 0.8));
      return;
    }
    // launch ramp with a gap
    const dyLand = rng.range(-2.4, 0.5);
    const vy0 = C.JUMP_V + this.vRef() * slope * 0.5;
    const maxG = clamp(0.8 * jumpReach(this.vRef(), dyLand, vy0), 3.5, 12);
    const G = lerp(3.5, maxG, clamp(d * 1.1 + rng.range(0, 0.4), 0.1, 1));
    const take = { x: c.x, y: c.y, z: c.z, w: c.w };
    this.hint(take.x, take.y, take.z, 'jump');
    c.z -= G; c.y += dyLand;
    const zA = this.platformHere(Math.max(this.runway(), 14));
    this.markGap(take.x, take.y, take.z, take.w, c.x, c.y, zA, c.w, );
    this.hint(c.x, c.y, zA - 2, 'run');
  }

  private chunkDownhill() {
    const c = this.c, rng = this.rng;
    const slope = rng.range(0.1, 0.17);
    const L = rng.range(26, 46);
    const maxDrop = Math.max(2, c.y - (this.th.baseY - 6));
    const drop = Math.min(slope * L, maxDrop);
    this.rampGeom(c.x, c.y, c.z, L, c.w, -drop);
    this.hint(c.x, c.y, c.z - 2, 'run');
    c.z -= L; c.y -= drop;
    this.platformHere(Math.max(12, this.runway() * 0.7));
  }

  private obstacle(x: number, y: number, z: number, w: number, h: number, dpt: number) {
    const th = this.th, r = this.deco;
    this.solid(x - w / 2, y, z - dpt / 2, x + w / 2, y + h, z + dpt / 2, { vault: true });
    const body = mix(shade(th.body, 1.5), th.accent, r.range(0.15, 0.4));
    const variant = r.int(0, 2);
    this.box(x, y + h / 2, z, w, h, dpt, body, 0, variant === 1 ? MAT.CONCRETE : th.propMat);
    this.box(x, y + h + 0.02, z, w + 0.04, 0.06, dpt + 0.04, COL_VAULT, 2);
    this.box(x, y + h * 0.5, z + dpt / 2 + 0.01, w - 0.3, 0.1, 0.02, shade(th.accent2, 0.9), 2);
    this.box(x, y + h * 0.5, z - dpt / 2 - 0.01, w - 0.3, 0.1, 0.02, shade(th.accent2, 0.9), 2);
    const dk = shade(body, 0.55);
    if (variant === 0) { // crate: corner posts, skirt, cross braces
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(x + sx * (w / 2 - 0.05), y + h / 2, z + sz * (dpt / 2 - 0.05), 0.14, h + 0.02, 0.14, dk, 0, MAT.PLATE);
      this.box(x, y + 0.09, z, w + 0.06, 0.18, dpt + 0.06, dk, 0, MAT.PLATE);
      for (const sz of [-1, 1]) this.bar(x - w / 2 + 0.3, y + 0.25, z + sz * (dpt / 2 + 0.02), x + w / 2 - 0.3, y + h - 0.12, z + sz * (dpt / 2 + 0.02), 0.07, dk, 0, MAT.PLATE);
    } else if (variant === 1) { // jersey barrier: hazard band + wider foot
      this.box(x, y + 0.14, z, w + 0.1, 0.28, dpt + 0.12, shade(body, 0.8), 0, MAT.CONCRETE);
      for (const sz of [-1, 1]) this.box(x, y + h * 0.78, z + sz * (dpt / 2 + 0.012), w - 0.1, h * 0.2, 0.024, 0xffffff, 0, MAT.HAZARD);
    } else { // console: inset top panel and status lights
      this.box(x, y + h + 0.045, z, w - 0.5, 0.03, dpt - 0.3, dk, 0, MAT.PANEL);
      for (let i = 0; i < 3; i++) this.box(x - w * 0.2 + i * w * 0.2, y + h * 0.3, z + dpt / 2 + 0.012, 0.12, 0.12, 0.024, i === 1 ? th.accent : th.accent2, 2);
    }
    this.top(y);
  }

  private chunkVaultRow() {
    const c = this.c, rng = this.rng, d = this.d;
    const n = rng.int(2, 3 + Math.floor(d * 3.5) + Math.floor(this.over * 2));
    const sp = Math.max(8, this.runway() * 0.95);
    const total = 9 + n * sp + 4;
    const zA = c.z;
    this.platformHere(total);
    for (let i = 0; i < n; i++) {
      const z = zA - 9 - i * sp;
      const h = rng.range(0.75, 1.3);
      const dpt = rng.range(0.6, 1.2);
      const full = rng.chance(0.55);
      const wd = full ? c.w - 0.36 : c.w * 0.55;
      const ox = full ? 0 : rng.sign() * (c.w / 2 - 0.18 - wd / 2);
      this.obstacle(c.x + ox, c.y, z, wd, h, dpt);
      this.hint(c.x - ox * 0.0, c.y, z + 2.5, 'run');
      this.hint(c.x, c.y, z, 'vault');
    }
  }

  private chunkSlideGate() {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const n = rng.int(1, 1 + Math.floor(d * 2.4) + Math.floor(this.over * 1.5));
    const sp = Math.max(11, this.runway() * 1.05);
    const total = 11 + n * sp + 3;
    const zA = c.z;
    this.platformHere(total);
    for (let i = 0; i < n; i++) {
      const z = zA - 11 - i * sp;
      const w = c.w + 1.0;
      this.solid(c.x - w / 2, c.y + 1.02, z - 0.6, c.x + w / 2, c.y + 3.8, z + 0.6, {});
      const beamC = shade(th.body, 1.4);
      this.box(c.x, c.y + 2.4, z, w, 2.78, 1.2, beamC, 0, th.propMat);
      this.box(c.x, c.y + 1.04, z, w, 0.07, 1.24, COL_SLIDE, 2);
      this.box(c.x, c.y + 3.82, z, w, 0.06, 1.24, COL_SLIDE, 2);
      for (const sz of [-1, 1]) {
        this.box(c.x, c.y + 1.32, z + sz * 0.612, w - 0.1, 0.4, 0.024, 0xffffff, 0, MAT.HAZARD);
        for (let k = -2; k <= 2; k++) this.box(c.x + k * (w / 5), c.y + 2.65, z + sz * 0.62, 0.12, 1.7, 0.05, shade(beamC, 0.55), 0, MAT.PLATE);
      }
      for (const sd of [-1, 1]) this.box(c.x + sd * (w / 2 - 0.25), c.y - 1.5, z, 0.5, 5.1, 0.9, shade(beamC, 0.8), 0, MAT.CONCRETE);
      this.hint(c.x, c.y, z + 6.5, 'slide', { until: z - 1.8 });
    }
  }

  private chunkCrawl() {
    const c = this.c, rng = this.rng, th = this.th;
    const L = rng.range(10, 17);
    const zA = c.z;
    this.platformHere(L + 20);
    const zs = zA - 8, ze = zs - L;
    const w = c.w + 1;
    this.solid(c.x - w / 2, c.y + 1.02, ze, c.x + w / 2, c.y + 4, zs, {});
    this.box(c.x, c.y + 2.5, (zs + ze) / 2, w, 3, L, shade(th.body, 1.3), 0, th.propMat);
    this.box(c.x, c.y + 1.04, (zs + ze) / 2, w - 0.4, 0.05, L, COL_SLIDE, 2);
    // structural ribs and hazard lead-in
    for (let z = zs - 1; z > ze + 0.5; z -= 3) this.box(c.x, c.y + 2.5, z, w + 0.1, 3.1, 0.24, shade(th.body, 0.8), 0, MAT.PANEL);
    for (const z of [zs + 0.01, ze - 0.01]) this.box(c.x, c.y + 1.3, z, w - 0.1, 0.4, 0.03, 0xffffff, 0, MAT.HAZARD);
    this.hint(c.x, c.y, zs + 6.5, 'slide', { until: ze - 1.8 });
  }

  private chunkRail() {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const lead = clamp(this.speedEst * 0.7, 8, 18);
    const tail = clamp(this.speedEst * 0.55, 6, 14);
    if (rng.chance(0.3)) {
      // rail running along a long platform
      const len = lead + rng.range(22, 34) + 6;
      const x = c.x, y = c.y, z0 = c.z;
      this.platformHere(len);
      const zs = z0 - 5, ze = z0 - len + 5;
      const sl = rng.range(-0.04, 0.0);
      this.addRail(x, y + 1.0, zs, x, y + 1.0 + sl * (zs - ze), ze);
      this.railPosts(x, y, zs, ze, y + 1.0, y + 1.0 + sl * (zs - ze), zs, ze);
      this.hint(x, y, zs + 0.5, 'jump');
      this.hint(x, y, zs - 3, 'grind');
      this.platformHere(Math.max(8, this.runway() * 0.5));
      return;
    }
    const dy = clamp(this.pickDy(), -2.5, 0.8);
    const maxBasic = 0.82 * jumpReach(this.vRef(), dy);
    const Gmax = lerp(maxBasic, 26, smoothstep(0.2, 0.8, d));
    const G = lerp(Math.min(6.5, maxBasic), Gmax, clamp(d * 1.2 + rng.range(-0.2, 0.3), 0, 1));
    const x = c.x;
    const y1 = c.y, y2 = c.y + dy;
    const L1 = Math.max(lead + 6, 14);
    const zP1 = c.z;
    this.platformHere(L1);
    const lipZ = c.z;
    const railStart = zP1 - 5;
    c.z -= G; c.y += dy;
    const zP2 = c.z;
    const L2 = Math.max(tail + this.runway(), 14);
    this.platformHere(L2);
    const railEnd = zP2 - tail;
    const ay = y1 + 1.0, by = y2 + 1.0;
    this.addRail(x, ay, railStart, x, by, railEnd);
    this.railPosts(x, y1, railStart, lipZ, ay, by, railStart, railEnd);
    this.railPosts(x, y2, zP2, railEnd, ay, by, railStart, railEnd);
    this.markGap(x, y1, lipZ, c.w, x, y2, zP2, c.w);
    // pylons marking the gap
    for (const s of [-1, 1]) this.cyl(x + s * (c.w / 2 + 0.5), (y1 + y2) / 2 + 1.2, lipZ - G / 2, 0.16, 6, 1, th.accent, 2);
    this.hint(x, y1, railStart + 0.5, 'jump');
    this.hint(x, y1, railStart - 3, 'grind');
    this.hint(x, y2, zP2 - tail - 2, 'run');
  }

  private wallPiece(x: number, side: number, w: number, y0: number, y1: number, zFrom: number, zTo: number) {
    const th = this.th;
    const face = x + side * w / 2;
    const thick = 1.4;
    const minX = side > 0 ? face : face - thick, maxX = side > 0 ? face + thick : face;
    const top = Math.max(y0, y1) + 11;
    this.solid(minX, Math.min(y0, y1) - 60, zTo, maxX, top, zFrom, { wall: true });
    const len = zFrom - zTo;
    this.box((minX + maxX) / 2, (top + Math.min(y0, y1) - 60) / 2, (zFrom + zTo) / 2, thick, top - Math.min(y0, y1) + 60, len, shade(th.body, 1.15), this.bodyKind(), th.wallMat);
    // run line + trim
    this.bar(face - side * 0.02, y0 + 1.35, zFrom, face - side * 0.02, y1 + 1.35, zTo, 0.1, COL_WALL, 2);
    this.box((minX + maxX) / 2, top + 0.04, (zFrom + zTo) / 2, thick, 0.08, len, th.edge, 2);
    // panel seams on the running face: they give a sense of speed while wall-running
    const mid = (y0 + y1) / 2 + 4, seamH = top - (Math.min(y0, y1) - 3);
    const seam = shade(th.body, 0.55);
    for (let z = zFrom - 3; z > zTo + 1; z -= 4.5) this.box(face - side * 0.014, (top + Math.min(y0, y1) - 3) / 2, z, 0.03, seamH, 0.12, seam, 0, MAT.PLATE);
    this.box(face - side * 0.014, mid + 3.2, (zFrom + zTo) / 2, 0.03, 0.14, len, seam, 0, MAT.PLATE);
    // coping stones on top
    this.box((minX + maxX) / 2, top - 0.12, (zFrom + zTo) / 2, thick + 0.3, 0.26, len, shade(th.body, 0.75), 0, MAT.CONCRETE);
    if (side > 0) this.cbox.maxX = Math.max(this.cbox.maxX, maxX); else this.cbox.minX = Math.min(this.cbox.minX, minX);
  }

  private chunkWallRun(canyon: boolean) {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const vRef = this.vRef();
    const maxGap = clamp(vRef * 2.2 - 8, 7, 24) + (canyon ? 4 : 0);
    const minGap = canyon ? 9 : 6.5;
    const G = lerp(minGap, maxGap, clamp(d * 1.2 - 0.1, 0, 1)) * rng.range(0.88, 1);
    const dy = clamp(this.pickDy() * 0.4, -2, 0.6);
    const w = canyon ? 4.4 : 3.4;
    const side = rng.sign();
    const entry = Math.max(14, this.runway() * 0.9);
    const exitLen = 8 + Math.max(this.runway(), 14) + this.speedEst * 0.3;
    const y1 = c.y, y2 = c.y + dy;
    const xPlat = c.x;
    this.platformHere(entry, w);
    const lipZ = c.z;
    c.z -= G; c.y += dy;
    const zP2 = c.z;
    this.platformHere(exitLen, w);
    this.markGap(xPlat, y1, lipZ, w, c.x, c.y, zP2, w);
    const zFrom = lipZ + 7, zTo = zP2 - 8;
    if (!th.enclosed) {
      this.wallPiece(c.x, side, w, y1, y2, zFrom, zTo);
      if (canyon) this.wallPiece(c.x, -side, w, y1, y2, zFrom, zTo);
    }
    // in tunnels the lane is wider than the chunk, so measure from the real platform edge
    this.hint(c.x + side * ((th.enclosed ? TUN_W : w) / 2 - 0.55), y1, lipZ + 0.4, 'wallrun', { side, until: zP2 });
    this.hint(c.x, y2, zP2 - 10, 'run');
  }

  private chunkMovers() {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const n = rng.int(2, 2 + Math.floor(d * 2.2) + Math.floor(this.over * 1.5));
    const stoneL = 6.4, stoneW = 4.8;
    const hopMax = 0.78 * jumpReach(this.vRef(), 0);
    const hop = Math.min(lerp(2.8, 4.6, d), hopMax);
    const take = { x: c.x, y: c.y, z: c.z, w: c.w };
    this.hint(take.x, take.y, take.z, 'jump');
    const baseX = c.x, y = c.y;
    for (let i = 0; i < n; i++) {
      c.z -= hop;
      const zA = c.z, zB = c.z - stoneL;
      const col = this.solid(baseX - stoneW / 2, y - 1.4, zB, baseX + stoneW / 2, y, zA, {});
      const amp = rng.range(1.5, 2.2);
      this.top(y);
      const mv: Mover = {
        collider: col, base: [col.minX, col.minY, col.minZ, col.maxX, col.maxY, col.maxZ],
        ax: amp * this.fr.ca, ay: 0, az: -amp * this.fr.sa, period: rng.range(3.2, 5), phase: rng.range(0, Math.PI * 2),
        dx: 0, dy: 0, dz: 0, ox: 0, oy: 0, oz: 0,
      };
      col.mover = mv;
      this.seg.movers.push(mv);
      const cz = (zA + zB) / 2;
      this.seg.dyn.push({ mover: mv, collider: col, piece: this.tp({ kind: 0, shape: 0, cx: baseX, cy: y - 0.7, cz, sx: stoneW, sy: 1.4, sz: stoneL, color: shade(th.roof, 1.3), mat: MAT.PANEL }) });
      this.seg.dyn.push({ mover: mv, piece: this.tp({ kind: 2, shape: 1, cx: baseX, cy: y - 1.45, cz, sx: 1.6, sy: 0.12, sz: 1.6, color: th.accent2, axis: 1 }) });
      this.seg.dyn.push({ mover: mv, piece: this.tp({ kind: 2, shape: 0, cx: baseX, cy: y + 0.04, cz, sx: stoneW - 0.3, sy: 0.08, sz: stoneL - 0.3, color: th.accent }) });
      this.hint(baseX, y, zB + 0.4, 'jump');
      this.seg.hints[this.seg.hints.length - 1].hop = stoneL;
      c.z = zB;
    }
    c.z -= hop;
    const zA = this.platformHere(Math.max(this.runway(), 14));
    this.markGap(take.x, take.y, take.z, take.w, c.x, c.y, zA, c.w);
    this.hint(c.x, c.y, zA - 2, 'run');
  }

  private chunkPillars() {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const n = rng.int(3, 4 + Math.floor(d * 2));
    const take = { x: c.x, y: c.y, z: c.z, w: c.w };
    this.hint(take.x, take.y, take.z, 'jump');
    let x = c.x, y = c.y;
    for (let i = 0; i < n; i++) {
      const gapZ = rng.range(2.8, 3.6 + 1.0 * d);
      const dyi = clamp(rng.range(-1.0, 0.8), -1.2, 0.9);
      const latMax = clamp(9 / this.speedEst, 0.5, 2.2);
      const lat = rng.range(-latMax, latMax);
      const size = rng.range(5.6, 7.4) + clamp((this.speedEst - 16) * 0.35, 0, 2.5);
      c.z -= gapZ;
      x = clamp(x + lat, c.x - 6, c.x + 6);
      y += dyi;
      const zA = c.z, zB = c.z - size;
      this.solid(x - size / 2, y - 60, zB, x + size / 2, y, zA, {});
      this.top(y);
      const cz = (zA + zB) / 2;
      this.box(x, y - 0.3, cz, size, 0.6, size, shade(th.roof, 1.25), 0, th.roofMat);
      this.box(x, y - 30.6, cz, size, 60, size, shade(th.body, 1.1), this.bodyKind(), th.wallMat);
      this.box(x, y + 0.03, cz, size - 0.3, 0.06, size - 0.3, th.edge, 2);
      this.box(x, y - 5, cz, size + 0.4, 0.5, size + 0.4, shade(th.roof, 0.9), 0, MAT.PANEL);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(x + sx * (size / 2 + 0.03), y - 6, cz + sz * (size / 2 + 0.03), 0.12, 11, 0.12, th.accent, 2);
      this.hint(x, y, zA - 0.5, 'run');
      this.seg.hints[this.seg.hints.length - 1].len = size;
      this.hint(x, y, zB + 0.35, 'jump');
      c.z = zB;
      c.x = x; c.y = y;
    }
    const gapZ = rng.range(2.8, 3.8);
    c.z -= gapZ;
    c.x = clamp(c.x, take.x - 5, take.x + 5);
    const nw = this.laneW();
    const zA = this.platformHere(Math.max(this.runway(), 14), nw);
    this.lip(c.x, c.y, zA, c.w, 1);
    this.hint(c.x, c.y, zA - 2, 'run');
  }

  private chunkBeams() {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const nb = d < 0.5 ? 1 : rng.int(1, 3);
    const G = rng.range(9.5, 13) + d * 3;
    const w = Math.max(c.w, nb * 3 + 1.5);
    // full-width lead-in so every beam can be reached from the take-off edge
    this.platformHere(10, w);
    const take = { x: c.x, y: c.y, z: c.z, w: c.w };
    const x0 = c.x, y = c.y;
    const zS = c.z;
    c.z -= G;
    const zE = c.z;
    const offs = nb === 1 ? [0] : nb === 2 ? [-1.8, 1.8] : [-3, 0, 3];
    for (const o of offs) {
      const bx = x0 + o, bw = 1.5;
      this.solid(bx - bw / 2, y - 0.5, zE, bx + bw / 2, y, zS, { surface: Surface.METAL });
      this.top(y);
      const cz = (zS + zE) / 2;
      this.box(bx, y - 0.08, cz, bw, 0.16, G, shade(th.body, 1.8), 0, MAT.PLATE);
      this.box(bx, y - 0.3, cz, 0.3, 0.4, G, shade(th.body, 1.2), 0, MAT.PLATE);
      this.box(bx - bw / 2 + 0.05, y + 0.02, cz, 0.1, 0.04, G, th.edge, 2);
      this.box(bx + bw / 2 - 0.05, y + 0.02, cz, 0.1, 0.04, G, th.edge, 2);
      // lattice truss under the beam
      const dk = shade(th.body, 1.0);
      this.box(bx, y - 1.25, cz, 0.2, 0.2, G, dk, 0, MAT.PLATE);
      let flip = 1;
      for (let z = zS - 0.5; z > zE + 1; z -= 1.8) {
        this.bar(bx, flip > 0 ? y - 0.35 : y - 1.2, z, bx, flip > 0 ? y - 1.2 : y - 0.35, z - 1.8, 0.09, dk, 0, MAT.PLATE);
        flip = -flip;
      }
    }
    const ob = offs.reduce((p, q) => (Math.abs(q) < Math.abs(p) ? q : p)); // the beam straight ahead needs the least strafing
    this.hint(x0 + ob, y, zS + 12, 'run');
    this.hint(x0 + ob, y, zS - G + 0.5, 'run');
    const zA = this.platformHere(Math.max(this.runway(), 14), w);
    this.markGap(take.x, y, zS, w, c.x, c.y, zA, c.w);
    this.hint(c.x, c.y, zA - 2, 'run');
  }

  private chunkGlass() {
    const c = this.c, rng = this.rng, d = this.d, th = this.th;
    const n = rng.int(1, 2 + Math.floor(d * 2));
    const sp = Math.max(12, this.runway());
    const total = 12 + n * sp;
    const zA = c.z;
    this.platformHere(total);
    for (let i = 0; i < n; i++) {
      const z = zA - 12 - i * sp;
      const w = c.w - 0.1;
      const col = this.solid(c.x - w / 2, c.y, z - 0.12, c.x + w / 2, c.y + 3.2, z + 0.12, { breakable: true });
      this.seg.dyn.push({ collider: col, piece: this.tp({ kind: 3, shape: 0, cx: c.x, cy: c.y + 1.6, cz: z, sx: w, sy: 3.2, sz: 0.24, color: COL_GLASS }) });
      this.box(c.x, c.y + 3.24, z, w + 0.1, 0.1, 0.34, COL_GLASS, 2);
      this.box(c.x - w / 2, c.y + 1.6, z, 0.1, 3.2, 0.34, COL_GLASS, 2);
      this.box(c.x + w / 2, c.y + 1.6, z, 0.1, 3.2, 0.34, COL_GLASS, 2);
      this.hint(c.x, c.y, z + 3, 'run');
      this.hint(c.x, c.y, z, 'smash');
    }
  }

  /** Enclosed theme: wall + ceiling shell around a chunk. */
  private tunnel(zA: number, zB: number) {
    const th = this.th, b = this.cbox;
    if (zA - zB < 1) return;
    const minX = b.minX - 0.12, maxX = b.maxX + 0.12;
    const bot = b.minTop - 60, top = b.maxTop + 8.5;
    const cz = (zA + zB) / 2, len = zA - zB;
    for (const side of [-1, 1]) {
      const face = side < 0 ? minX : maxX;
      const lo = side < 0 ? face - 1.4 : face, hi = side < 0 ? face : face + 1.4;
      this.solid(lo, bot, zB, hi, top + 1, zA, { wall: true });
      this.box((lo + hi) / 2, (bot + top + 1) / 2, cz, 1.4, top + 1 - bot, len, shade(th.body, 0.95), 0, th.wallMat);
      this.bar(face, b.maxTop + 1.35, zA, face, b.maxTop + 1.35, zB, 0.1, COL_WALL, 2);
    }
    this.solid(minX - 1.4, top, zB, maxX + 1.4, top + 1, zA, {});
    this.box((minX + maxX) / 2, top + 0.5, cz, maxX - minX + 2.8, 1, len, shade(th.body, 0.8), 0, th.wallMat);
    for (let z = zA - 5; z > zB + 2; z -= 12) this.box((minX + maxX) / 2, top - 0.05, z, 0.5, 0.1, 5, th.edge, 2);
    // pipes along walls
    this.cyl(minX + 0.25, top - 1.2, cz, 0.36, len, 2, shade(th.body, 1.5), 0, MAT.CORRUGATED);
    this.cyl(maxX - 0.25, top - 2.0, cz, 0.28, len, 2, th.accent2 === 0 ? 0x888888 : shade(th.accent2, 0.5), 0, MAT.PLATE);
    // structural ribs every 8 m, cable tray and cables along the ceiling
    const rib = shade(th.body, 0.7), h = top - b.minTop;
    for (let z = zA - 4; z > zB + 1; z -= 8) {
      this.box(minX + 0.07, b.minTop + h / 2, z, 0.14, h, 0.5, rib, 0, MAT.PANEL);
      this.box(maxX - 0.07, b.minTop + h / 2, z, 0.14, h, 0.5, rib, 0, MAT.PANEL);
      this.box((minX + maxX) / 2, top - 0.07, z, maxX - minX, 0.14, 0.5, rib, 0, MAT.PANEL);
    }
    this.box(minX + 1.5, top - 0.35, cz, 0.55, 0.12, len, shade(th.body, 0.6), 0, MAT.GRATE);
    this.cyl(minX + 1.3, top - 0.48, cz, 0.07, len, 2, shade(th.accent2, 0.5), 0, MAT.PLATE);
    this.cyl(minX + 1.55, top - 0.48, cz, 0.07, len, 2, shade(th.accent, 0.45), 0, MAT.PLATE);
    // hanging service lamps
    for (let z = zA - 9; z > zB + 2; z -= 12) this.box(maxX - 1.6, top - 0.6, z, 0.2, 0.16, 1.3, 0xe8fff4, 2);
  }

  // -------------------------------------------------------------- backdrop
  private landmarks() {
    const th = this.th, r = this.deco, s = this.seg;
    const n = 2 + (r.chance(0.6) ? 1 : 0);
    const yb = th.baseY - 100;
    for (let i = 0; i < n; i++) {
      const side = r.sign();
      const off = r.range(16, 75);
      const x = side < 0 ? this.lx0 - off : this.lx1 + off;
      const z = r.range(s.zEnd, s.zStart);
      if (this.blocked(this.wrect(x - 26, x + 26, z - 26, z + 26))) continue;
      switch (th.id) {
        case 1: { // smokestacks with hazard bands, ladder, tanks and pipe racks
          const top = th.baseY + r.range(24, 70), H = top - yb, d = r.range(4, 7);
          this.cyl(x, yb + H / 2, z, d, H, 1, shade(th.body, 1.25), 0, MAT.CORRUGATED);
          for (let k = 0; k < 3; k++) this.cyl(x, top - 2 - k * 3.2, z, d + 0.25, 1.4, 1, k % 2 ? 0xffffff : th.accent, 2);
          this.cyl(x, top - 14, z, d + 0.2, 4, 1, 0xffffff, 0, MAT.HAZARD);
          this.cyl(x, top + 0.3, z, d + 0.5, 0.6, 1, shade(th.body, 0.7), 0, MAT.PLATE);
          this.box(x, top + 1.4, z, 0.7, 0.7, 0.7, 0xff3b2f, 2);
          this.box(x + (d / 2 + 0.15) * -side, yb + H / 2, z, 0.3, H, 0.8, shade(th.body, 0.6), 0, MAT.GRATE);
          this.cyl(x + side * (d + 9), th.baseY - 6, z + 8, 11, 14, 1, shade(th.body, 1.05), 0, MAT.CORRUGATED);
          this.cyl(x + side * (d + 9), th.baseY + 1.2, z + 8, 11.4, 0.6, 1, shade(th.body, 0.7), 0, MAT.PLATE);
          this.cyl(x + side * (d + 2), th.baseY - 2, z + 4, 0.9, 16, 2, shade(th.body, 0.9), 0, MAT.PLATE);
          break;
        }
        case 3: { // tower crane with lattice mast and jib
          const top = th.baseY + r.range(26, 55), H = top - yb;
          const m = 0.9;
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(x + sx * m, yb + H / 2, z + sz * m, 0.22, H, 0.22, th.edge, 0, MAT.PLATE);
          for (let yy = yb + 4; yy < top - 3; yy += 6) {
            this.bar(x - m, yy, z - m, x + m, yy + 6, z - m, 0.12, th.edge, 0, MAT.PLATE);
            this.bar(x + m, yy, z + m, x - m, yy + 6, z + m, 0.12, th.edge, 0, MAT.PLATE);
          }
          this.box(x, top + 1.5, z, 1.2, 3, 1.2, th.edge, 0, MAT.PLATE);
          const jib = r.range(26, 40);
          this.box(x - side * jib * 0.3, top + 3.2, z, jib, 1.3, 1.3, th.edge, 0, MAT.PLATE);
          for (let k = 0; k < jib; k += 3) this.bar(x - side * (jib * 0.3 - jib / 2 + k), top + 2.6, z, x - side * (jib * 0.3 - jib / 2 + k + 1.5), top + 3.8, z, 0.08, th.edge, 0, MAT.PLATE);
          this.box(x + side * 9, top + 3.2, z, 10, 1.3, 1.3, th.edge, 0, MAT.PLATE);
          this.box(x + side * 11, top + 0.8, z, 4, 3, 3, shade(th.body, 0.7), 0, MAT.CONCRETE);
          this.bar(x, top + 7, z, x - side * jib * 0.8, top + 3.2, z, 0.12, th.accent, 0, MAT.PLATE);
          this.box(x - side * jib * 0.45, top + 3.8, z, 0.6, 0.6, 0.6, 0xff3b2f, 2);
          break;
        }
        case 5: { // far elevated highway ribbon with piers
          const y = th.baseY - r.range(4, 14), len = r.range(70, 130);
          const xo = x + side * 20;
          this.box(xo, y, z, 9, 1.4, len, shade(th.roof, 1.1), 0, MAT.ASPHALT);
          this.box(xo, y - 1.1, z, 9.4, 0.8, len, shade(th.roof, 0.7), 0, MAT.CONCRETE);
          this.box(xo - 4.4, y + 0.9, z, 0.25, 0.3, len, th.accent, 2);
          this.box(xo + 4.4, y + 0.9, z, 0.25, 0.3, len, 0xffffff, 2);
          for (const sx of [-4.55, 4.55]) this.box(xo + sx, y + 0.6, z, 0.2, 0.9, len, shade(th.roof, 1.4), 0, MAT.CONCRETE);
          for (let k = -len / 2 + 6; k < len / 2; k += 22) { this.box(xo, y - 30, z + k, 3, 60, 3, shade(th.body, 1.1), 0, MAT.CONCRETE); this.box(xo, y - 1.7, z + k, 8, 0.9, 3.6, shade(th.body, 0.9), 0, MAT.CONCRETE); }
          break;
        }
        case 7: { // floating rings and islands
          const y = th.baseY + r.range(-10, 40);
          const rr = r.range(18, 34);
          this.cyl(x, y, z, rr, 1.0, 1, shade(th.roof, 1.2), 0, MAT.PANEL);
          this.cyl(x, y + 0.55, z, rr * 0.88, 0.2, 1, i % 2 ? th.accent : th.accent2, 2);
          this.cyl(x, y - 0.8, z, rr * 0.7, 0.6, 1, shade(th.roof, 0.7), 0, MAT.PANEL);
          this.box(x + side * 10, y - 16, z, 10, 18, 10, shade(th.body, 1.4), 0, MAT.PANEL);
          this.box(x + side * 10, y - 6.9, z, 9.6, 0.25, 9.6, th.accent2, 2);
          this.cyl(x + side * 10, y - 27, z, 3, 8, 1, shade(th.body, 1.1), 0, MAT.PANEL);
          break;
        }
        case 0: { // spires + hologram panels
          const top = th.baseY + r.range(40, 100), H = top - yb;
          this.cyl(x, yb + H / 2, z, 1.6, H, 1, shade(th.body, 1.5), 0, MAT.PANEL);
          for (let yy = top - 8; yy > top - 40; yy -= 9) this.cyl(x, yy, z, 2.1, 0.5, 1, th.accent, 2);
          this.box(x, top + 1, z, 0.6, 2, 0.6, th.accent, 2);
          const bh = r.range(8, 16);
          this.box(x - side * 2, top - 20, z, 0.4, bh, bh * 1.4, r.chance(0.5) ? th.accent : th.edge, 2);
          this.box(x - side * 1.8, top - 20, z, 0.2, bh + 0.8, bh * 1.4 + 0.8, shade(th.body, 0.5), 0, MAT.PANEL);
          break;
        }
        case 4: { // stepped glass spire
          const top = th.baseY + r.range(60, 140), H = top - yb, w = r.range(14, 24);
          this.box(x, yb + H / 2, z, w, H, w, shade(th.body, 1.1), 1);
          this.box(x, top + 8, z, w * 0.6, 16, w * 0.6, shade(th.body, 1.3), 1);
          this.box(x, top + 17, z, w * 0.35, 4, w * 0.35, shade(th.body, 1.0), 0, MAT.PANEL);
          this.cyl(x, top + 24, z, 0.5, 18, 1, 0xffffff, 0, MAT.PLATE);
          this.box(x, top + 33, z, 0.8, 0.8, 0.8, th.accent, 2);
          break;
        }
        case 2: { // neon sign towers
          const top = th.baseY + r.range(18, 40), H = top - yb;
          this.box(x, yb + H / 2, z, 12, H, 12, shade(th.body, 0.9), 1);
          this.box(x, top + 0.4, z, 12.4, 0.8, 12.4, shade(th.roof, 1.2), 0, MAT.CONCRETE);
          this.box(x - side * 6.2, top - 8, z, 0.5, 14, 6, i % 2 ? th.accent : th.accent2, 2);
          this.box(x - side * 6.0, top - 8, z, 0.3, 14.8, 6.8, shade(th.body, 0.5), 0, MAT.PANEL);
          this.cyl(x + 2, top + 4, z + 2, 3.2, 3.6, 1, shade(th.body, 1.2), 0, MAT.CORRUGATED); // water tank
          break;
        }
        default: break;
      }
    }
  }

  private skyline() {
    const th = this.th, r = this.deco, s = this.seg;
    if (th.skyline[0] === 0) return;
    this.landmarks();
    const n = th.skyline[0];
    const zs = s.zStart, ze = s.zEnd;
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const w = r.range(9, 26), dp = r.range(9, 26);
      const off = r.range(16, 120) + w / 2;
      const x = side < 0 ? this.lx0 - off : this.lx1 + off;
      // keep the building inside this segment's stretch so it can never reach a later leg
      const zlo = ze + dp / 2 + 1, zhi = zs - dp / 2 - 1;
      const z = zlo < zhi ? r.range(zlo, zhi) : (zs + ze) / 2;
      if (this.blocked(this.wrect(x - w / 2 - 6, x + w / 2 + 6, z - dp / 2 - 6, z + dp / 2 + 6))) continue;
      const low = r.chance(0.5);
      const top = low ? this.c.y - r.range(4, 34) : th.baseY + r.range(th.skyline[1], th.skyline[2]);
      const bottom = Math.min(top, this.c.y) - 120;
      const h = top - bottom;
      const col = shade(mix(th.body, 0x0a0c14, 0.35), r.range(0.8, 1.3));
      this.box(x, bottom + h / 2, z, w, h, dp, col, 1);
      this.box(x, top + 0.15, z, w + 0.3, 0.3, dp + 0.3, shade(th.roof, 1.1), 0, MAT.CONCRETE);
      this.box(x, top + 0.55, z, w - 0.3, 0.5, dp - 0.3, shade(th.roof, 0.85), 0, th.roofMat);
      // setback tier with its own crown
      let crown = top + 0.8, cw = w, cd = dp;
      if (h > 40 && r.chance(0.6)) {
        const tw = w * r.range(0.55, 0.8), td = dp * r.range(0.55, 0.8), tH = r.range(5, 18);
        this.box(x + r.range(-1, 1), top + 0.3 + tH / 2, z + r.range(-1, 1), tw, tH, td, shade(col, 1.12), 1);
        this.box(x, top + 0.3 + tH + 0.15, z, tw + 0.3, 0.3, td + 0.3, shade(th.roof, 1.1), 0, MAT.CONCRETE);
        crown = top + 0.6 + tH; cw = tw; cd = td;
      }
      // rooftop mechanical clutter
      const nm = r.int(1, 3);
      for (let k = 0; k < nm; k++) {
        const bw = r.range(1.6, 4.2), bd = r.range(1.6, 4.2), bh = r.range(1.2, 3.2);
        this.box(x + r.range(-cw * 0.32, cw * 0.32), crown + bh / 2, z + r.range(-cd * 0.32, cd * 0.32), bw, bh, bd, shade(th.roof, r.range(0.8, 1.35)), 0, MAT.PANEL);
      }
      if (r.chance(0.3)) { // water tank on legs
        const tx = x + r.range(-cw * 0.25, cw * 0.25), tz = z + r.range(-cd * 0.25, cd * 0.25);
        this.cyl(tx, crown + 3.4, tz, 3.2, 2.8, 1, shade(th.body, 1.3), 0, MAT.CORRUGATED);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) this.box(tx + sx * 1.2, crown + 1, tz + sz * 1.2, 0.2, 2, 0.2, shade(th.body, 0.8), 0, MAT.PLATE);
      }
      // glowing corner lines near the crown
      if (r.chance(0.45)) {
        const hs = r.range(10, 40);
        for (const sx of [-1, 1]) this.box(x + sx * (w / 2 + 0.05), top - hs / 2, z + (side < 0 ? dp / 2 : -dp / 2), 0.25, hs, 0.25, r.chance(0.5) ? th.accent : th.edge, 2);
      }
      if (r.chance(0.4)) {
        const bw = r.range(5, 11), bh = r.range(3, 7);
        const inner = side < 0 ? x + w / 2 + 0.2 : x - w / 2 - 0.2;
        const by = top - r.range(bh, Math.min(h, 40));
        const bc = r.chance(0.5) ? th.accent : th.accent2;
        this.box(inner, by, z, 0.3, bh, bw, bc, 2);
        this.box(inner - (side < 0 ? 0.05 : -0.05), by, z, 0.2, bh + 0.8, bw + 0.8, shade(th.body, 0.5), 0, MAT.PANEL);
      }
      if (r.chance(0.35)) this.cyl(x, crown + 5, z, 0.25, 10, 1, shade(th.body, 1.6), 0, MAT.PLATE);
      if (r.chance(0.3)) this.box(x, crown + 10.2, z, 0.5, 0.5, 0.5, th.accent, 2);
    }
  }

}
