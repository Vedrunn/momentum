import type { Collider, Pad, Rail, SegmentData } from './types';
import type { Pickup } from './powers';
import { C } from './constants';

/** Result of locating a world position on the course. */
export interface Located { seg: SegmentData | null; s: number }

/** Collision world: an ordered list of generated segments plus spatial queries. */
export class World {
  segments: SegmentData[] = [];
  time = 0;

  add(seg: SegmentData) {
    this.segments.push(seg);
  }

  removeSegment(seg: SegmentData) {
    const i = this.segments.indexOf(seg);
    if (i >= 0) this.segments.splice(i, 1);
  }

  clear() {
    this.segments.length = 0;
  }

  /** Collect enabled colliders overlapping the XZ rectangle (all heights). */
  query(minX: number, maxX: number, minZ: number, maxZ: number, out: Collider[]): Collider[] {
    out.length = 0;
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.zMax < minZ || s.zMin > maxZ || s.xMax < minX || s.xMin > maxX) continue;
      const cs = s.colliders;
      for (let j = 0; j < cs.length; j++) {
        const c = cs[j];
        if (c.enabled && c.maxX > minX && c.minX < maxX && c.maxZ > minZ && c.minZ < maxZ) out.push(c);
      }
    }
    return out;
  }

  forRails(x: number, z: number, range: number, cb: (r: Rail) => void) {
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.rails.length === 0 || s.zMax < z - range || s.zMin > z + range || s.xMax < x - range || s.xMin > x + range) continue;
      for (let j = 0; j < s.rails.length; j++) cb(s.rails[j]);
    }
  }

  forPads(x: number, z: number, cb: (p: Pad) => void) {
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.pads.length === 0 || s.zMax < z - 3 || s.zMin > z + 3 || s.xMax < x - 3 || s.xMin > x + 3) continue;
      for (let j = 0; j < s.pads.length; j++) cb(s.pads[j]);
    }
  }

  forPickups(x: number, z: number, cb: (p: Pickup) => void) {
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.pickups.length === 0 || s.zMax < z - 2 || s.zMin > z + 2 || s.xMax < x - 2 || s.xMin > x + 2) continue;
      for (let j = 0; j < s.pickups.length; j++) cb(s.pickups[j]);
    }
  }

  /** Update moving platforms. Deltas are stored on each mover for riders. */
  updateMovers(t: number, x: number, z: number) {
    this.time = t;
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.movers.length === 0 || s.zMax < z - 160 || s.zMin > z + 160 || s.xMax < x - 160 || s.xMin > x + 160) continue;
      for (let j = 0; j < s.movers.length; j++) {
        const m = s.movers[j];
        const k = Math.sin((t / m.period) * Math.PI * 2 + m.phase);
        const nx = m.ax * k, ny = m.ay * k, nz = m.az * k;
        m.dx = nx - m.ox; m.dy = ny - m.oy; m.dz = nz - m.oz;
        m.ox = nx; m.oy = ny; m.oz = nz;
        const c = m.collider, b = m.base;
        c.minX = b[0] + nx; c.maxX = b[3] + nx;
        c.minY = b[1] + ny; c.maxY = b[4] + ny;
        c.minZ = b[2] + nz; c.maxZ = b[5] + nz;
      }
    }
  }

  /** Death plane: well below the lowest walkable surface near (x, z). */
  deathY(x: number, z: number): number {
    let low = Infinity;
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.zMax < z - 120 || s.zMin > z + 120 || s.xMax < x - 120 || s.xMin > x + 120) continue;
      if (s.minTop < low) low = s.minTop;
    }
    if (low === Infinity) return -1000;
    return low - C.KILL_DEPTH;
  }

  /**
   * Locate a world position on the course: the segment whose footprint holds it and the
   * path distance there. When several segments overlap (corner plazas) the furthest wins.
   */
  locate(x: number, z: number, out: Located): Located {
    let best = -Infinity;
    let bs: SegmentData | null = null;
    const segs = this.segments;
    for (let i = 0; i < segs.length; i++) {
      const g = segs[i];
      if (x < g.xMin - 3 || x > g.xMax + 3 || z < g.zMin - 3 || z > g.zMax + 3) continue;
      const lz = (x - g.ox) * g.sa + (z - g.oz) * g.ca;
      const s = g.sOrigin - lz; // no clamping: stays exact across segment borders of one leg
      if (s > best) { best = s; bs = g; }
    }
    out.seg = bs;
    out.s = bs ? best : out.s;
    return out;
  }
}

/** Ramp top height at world position (x, z). */
export function rampTop(c: Collider, x: number, z: number): number {
  const r = c.ramp!;
  let t: number;
  if (r.ax === 2) t = (c.maxZ - z) / (c.maxZ - c.minZ);
  else t = (c.maxX - x) / (c.maxX - c.minX);
  if (!r.hi) t = 1 - t;
  return r.y0 + (r.y1 - r.y0) * (t < 0 ? 0 : t > 1 ? 1 : t);
}

/** Highest surface height of collider c over the square footprint of half-size r around (x, z). */
export function topUnder(c: Collider, x: number, z: number, r: number): number {
  if (!c.ramp) return c.maxY;
  if (c.ramp.ax === 2) {
    const a = Math.max(z - r, c.minZ), b = Math.min(z + r, c.maxZ);
    const ta = rampTop(c, x, a), tb = rampTop(c, x, b);
    return ta > tb ? ta : tb;
  }
  const a = Math.max(x - r, c.minX), b = Math.min(x + r, c.maxX);
  const ta = rampTop(c, a, z), tb = rampTop(c, b, z);
  return ta > tb ? ta : tb;
}
