import { Rng, clamp, lerp } from './math';
import { C } from './constants';
import { topUnder, type World } from './world';
import type { Player } from './player';
import type { Collider } from './types';

/**
 * Action events: random hazards that appear along a straight, quiet stretch of the course and demand a specific
 * reaction. They are deterministic given the seed and the player's movement, never lethal on their own (a hit costs
 * momentum, flow and a stumble), and get denser, faster and more varied with distance.
 *
 *  - volley : a sentry drone ahead fires colour-coded bolts. LOW (amber) = jump, HIGH (cyan) = slide (or sidestep).
 *  - strike : red circles on the floor, a blast follows. Get out of the circle.
 *  - barrel : barrels roll down the lane towards you. Jump (or sidestep) them.
 *  - shock  : a floor strip electrifies. Jump across it, or time your run.
 */
export type HazardKind = 'volley' | 'strike' | 'barrel' | 'shock';
export type HazardAction = 'jump' | 'slide' | 'dodge' | 'hop';

export type HazardEvent =
  | { t: 'intro'; kind: HazardKind }
  | { t: 'wave'; level: number; kinds: HazardKind[] }
  | { t: 'charge'; high: boolean; x: number; y: number; z: number }
  | { t: 'fire'; high: boolean; x: number; y: number; z: number }
  | { t: 'strikeWarn'; x: number; y: number; z: number; r: number }
  | { t: 'blast'; x: number; y: number; z: number; r: number }
  | { t: 'barrel'; x: number; y: number; z: number }
  | { t: 'shockWarn'; x: number; y: number; z: number }
  | { t: 'shockOn'; x: number; y: number; z: number }
  | { t: 'dodge'; kind: HazardKind; close: boolean; x: number; y: number; z: number }
  | { t: 'hit'; kind: HazardKind; x: number; y: number; z: number };

export interface Bolt {
  high: boolean;
  chargeAt: number; // volley-relative time the charge-up starts
  fireAt: number;
  state: 'wait' | 'charge' | 'fly' | 'done';
  x: number; y: number; z: number; // y = floor height under the bolt
  dx: number; dz: number; speed: number;
  prevD: number; minClear: number; resolved: boolean; age: number;
}

interface Base { id: number; t: number; done: boolean }
export interface Volley extends Base {
  kind: 'volley';
  x: number; y: number; z: number; // drone position
  fx: number; fz: number; // course direction (towards the drone)
  dd: number; speed: number; charge: number;
  bolts: Bolt[];
  state: 'arrive' | 'fire' | 'leave';
  leaveT: number; aim: number;
}
export interface Strike extends Base {
  kind: 'strike';
  x: number; y: number; z: number; r: number; warn: number;
  state: 'warn' | 'blast' | 'done'; blastT: number; resolved: boolean;
}
export interface Barrel extends Base {
  kind: 'barrel';
  x: number; y: number; z: number; // y = floor height under it
  dx: number; dz: number; speed: number; roll: number;
  prevD: number; minClear: number; resolved: boolean; falling: boolean; delay: number;
}
export interface Shock extends Base {
  kind: 'shock';
  x: number; y: number; z: number; fx: number; fz: number; len: number; wid: number;
  warn: number; live: number; state: 'warn' | 'on' | 'off'; resolved: boolean; slope: number;
}
export type Hazard = Volley | Strike | Barrel | Shock;

export interface Threat { kind: HazardKind; action: HazardAction; eta: number; side: number; high?: boolean; hold?: number; mx?: number; mz?: number; r?: number }

export const HAZARD_UNLOCK: Record<HazardKind, number> = { volley: 150, strike: 450, barrel: 800, shock: 1200 };
const WEIGHT: Record<HazardKind, number> = { volley: 3, strike: 2.2, barrel: 2, shock: 1.6 };

const BOLT_HW = 0.45, BOLT_HL = 0.4;
const LOW: [number, number] = [0.12, 0.72];
const HIGH: [number, number] = [0.98, 1.58];
const BARREL_R = 0.55;

/** 0..1 difficulty of the hazards at a given run distance (metres). */
export function hazardLevel(dist: number): number {
  return clamp(dist / 6000, 0, 1);
}

/**
 * Distance (m) to the next course obstacle that needs the player's full attention (jump, slide, vault, rail,
 * wall-run, glass...). Corners count from 40 m before the plaza. Hazards only start in clear stretches.
 */
export function clearAhead(world: World, ps: number, soft = false): number {
  let best = 260;
  const segs = world.segments;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.sEnd < ps - 3 || s.sStart > ps + best + 40) continue;
    const hs = s.hints;
    for (let j = 0; j < hs.length; j++) {
      const h = hs[j];
      if (h.action === 'run' || (soft && h.action === 'vault')) continue; // vaults are automatic: soft hazards may overlap them
      const ahead = h.s - ps;
      // a corner blocks from 40 m before its arc until the plaza has been left behind
      if (ahead < (h.action === 'turn' ? -50 : -3)) continue;
      const d = ahead - (h.action === 'turn' ? 40 : 0);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Height of the walkable surface at (x, z) near refY, or NaN when there is none (a gap). */
export function floorAt(world: World, x: number, z: number, refY: number, buf: Collider[], up = 0.9, down = 7): number {
  const cs = world.query(x - 0.12, x + 0.12, z - 0.12, z + 0.12, buf);
  let best = NaN;
  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    const top = topUnder(c, x, z, 0.12);
    if (top > refY + up || top < refY - down) continue;
    if (!(top <= best)) best = top;
  }
  return best;
}

export class HazardDirector {
  enabled = true;
  hazards: Hazard[] = [];
  onEvent: (e: HazardEvent) => void = () => {};
  stats = { waves: 0, volley: 0, strike: 0, barrel: 0, shock: 0, hits: 0, dodges: 0, close: 0 };
  time = 0;
  private rng: Rng;
  private id = 1;
  private cool = 0;
  private lastKind: HazardKind | '' = '';
  private seen = new Set<HazardKind>();
  private queued: { at: number; kind: HazardKind }[] = [];
  private buf: Collider[] = [];
  private gy = 0; // last floor height under the player
  private clear = 260; // distance to the next obstacle
  private soft = 260; // same, ignoring automatic vaults
  private course: { fx: number; fz: number } | null = null; // direction of the lane under the player

  constructor(private seed = 1) {
    this.rng = new Rng(seed ^ 0x7a2d41);
  }

  reset(seed?: number) {
    if (seed !== undefined) this.seed = seed;
    this.rng = new Rng(this.seed ^ 0x7a2d41);
    this.hazards.length = 0; this.queued.length = 0; this.seen.clear();
    this.cool = 2; this.time = 0; this.lastKind = ''; this.id = 1;
    this.stats = { waves: 0, volley: 0, strike: 0, barrel: 0, shock: 0, hits: 0, dodges: 0, close: 0 };
  }

  // ------------------------------------------------------------------ step
  /**
   * ctx.dist  = run distance, ctx.clear = metres to the next obstacle, ctx.fx/fz = direction of the lane at the player.
   * The lane direction is used (not the player's heading) so that sidestepping does not skew where hazards appear.
   */
  step(dt: number, p: Player, world: World, ctx: { dist: number; clear: number; clearSoft?: number; fx?: number; fz?: number }) {
    this.time += dt;
    this.clear = ctx.clear;
    this.soft = ctx.clearSoft ?? ctx.clear;
    if (ctx.fx !== undefined && ctx.fz !== undefined) this.course = { fx: ctx.fx, fz: ctx.fz };
    if (p.grounded) this.gy = p.y; else if (this.gy === 0 && p.y !== 0) this.gy = p.y;
    for (let i = 0; i < this.hazards.length; i++) {
      const h = this.hazards[i];
      switch (h.kind) {
        case 'volley': this.stepVolley(h, dt, p, world); break;
        case 'strike': this.stepStrike(h, dt, p); break;
        case 'barrel': this.stepBarrel(h, dt, p, world); break;
        case 'shock': this.stepShock(h, dt, p); break;
      }
    }
    for (let i = this.hazards.length - 1; i >= 0; i--) if (this.hazards[i].done) this.hazards.splice(i, 1);

    if (!this.enabled || p.state === 'dead') return;
    // delayed second hazards of a combo wave
    for (let i = this.queued.length - 1; i >= 0; i--) {
      if (this.time >= this.queued[i].at) {
        const q = this.queued.splice(i, 1)[0];
        if (p.grounded) this.spawn(q.kind, p, world, ctx.dist);
      }
    }
    if (ctx.dist < HAZARD_UNLOCK.volley) return;
    this.cool -= dt;
    if (this.cool > 0) return;
    const L = hazardLevel(ctx.dist);
    const room = this.hazards.length <= (L > 0.55 ? 1 : 0);
    if (!room || (ctx.clearSoft ?? ctx.clear) < lerp(30, 22, L) || !p.grounded || p.sliding || p.speed < 7 || this.queued.length > 0) return;
    this.spawnWave(p, world, ctx.dist);
  }

  private spawnWave(p: Player, world: World, dist: number) {
    const rng = this.rng;
    const L = hazardLevel(dist);
    const avail = (Object.keys(HAZARD_UNLOCK) as HazardKind[]).filter((k) => dist >= HAZARD_UNLOCK[k]);
    const pick = (excl: HazardKind | '') => {
      let tot = 0;
      for (const k of avail) if (k !== excl) tot += WEIGHT[k];
      let r = rng.next() * tot;
      for (const k of avail) { if (k === excl) continue; r -= WEIGHT[k]; if (r <= 0) return k; }
      return avail[0];
    };
    const first = pick(avail.length > 1 ? this.lastKind : '');
    if (!this.spawn(first, p, world, dist)) { this.cool = 0.35; return; }
    const kinds: HazardKind[] = [first];
    this.lastKind = first;
    // later in the run waves chain a second (and third) hazard behind the first
    const combo = clamp((dist - 2300) / 4200, 0, 0.75);
    let extra = 0;
    while (extra < 2 && avail.length > 1 && rng.chance(extra === 0 ? combo : combo * 0.55)) {
      const k = pick(kinds[kinds.length - 1]);
      kinds.push(k);
      this.queued.push({ at: this.time + rng.range(0.7, 1.5) * (extra + 1), kind: k });
      extra++;
    }
    this.stats.waves++;
    this.onEvent({ t: 'wave', level: 1 + Math.floor(dist / 600), kinds });
    this.cool = lerp(11, 3.2, Math.pow(L, 0.6)) * rng.range(0.75, 1.25);
  }

  private spawn(kind: HazardKind, p: Player, world: World, dist: number): boolean {
    const ok = kind === 'volley' ? this.spawnVolley(p, dist)
      : kind === 'strike' ? this.spawnStrike(p, world, dist)
        : kind === 'barrel' ? this.spawnBarrel(p, world, dist)
          : this.spawnShock(p, world, dist);
    if (ok) {
      this.stats[kind]++;
      if (!this.seen.has(kind)) { this.seen.add(kind); this.onEvent({ t: 'intro', kind }); }
    }
    return ok;
  }

  // ------------------------------------------------------------- helpers
  private dir(p: Player) {
    const fx = this.course ? this.course.fx : -Math.sin(p.heading), fz = this.course ? this.course.fz : -Math.cos(p.heading);
    return { fx, fz, rx: -fz, rz: fx };
  }

  /** Walkable half-extents (left, right) of the lane around base point b. */
  private lane(world: World, bx: number, bz: number, rx: number, rz: number, refY: number): { l: number; r: number; y: number } | null {
    const y = floorAt(world, bx, bz, refY, this.buf, 6, 7); // generous: slopes and stairs
    if (Number.isNaN(y)) return null;
    let r = 0, l = 0;
    for (let k = 0.4; k <= 7.2; k += 0.4) { if (Number.isNaN(floorAt(world, bx + rx * k, bz + rz * k, y, this.buf))) break; r = k; }
    for (let k = 0.4; k <= 7.2; k += 0.4) { if (Number.isNaN(floorAt(world, bx - rx * k, bz - rz * k, y, this.buf))) break; l = k; }
    return { l, r, y };
  }

  /** Narrowest walkable half-extents (left, right of the player's line) over the stretch from the player to dist ahead. */
  private laneAlong(world: World, p: Player, fx: number, fz: number, rx: number, rz: number, dist: number, refY: number): { l: number; r: number; y: number } | null {
    let l = 99, r = 99, y = refY;
    for (let d = 0; d <= dist + 2; d += 4) {
      const e = this.lane(world, p.x + fx * d, p.z + fz * d, rx, rz, y);
      if (!e) return null;
      if (Math.abs(e.y - y) > 1.6) return null; // a ledge or drop on the way
      y = e.y;
      if (e.l < l) l = e.l;
      if (e.r < r) r = e.r;
    }
    return { l, r, y };
  }

  /** Is there continuous floor from the player out to `dist` metres ahead? */
  private floorAhead(p: Player, world: World, fx: number, fz: number, dist: number, refY: number): number {
    let y = refY;
    for (let d = 4; d <= dist; d += 4) {
      const n = floorAt(world, p.x + fx * d, p.z + fz * d, y, this.buf, 1.4, 3);
      if (Number.isNaN(n)) return NaN;
      y = n;
    }
    return y;
  }

  // ---------------------------------------------------------------- volley
  private spawnVolley(p: Player, dist: number): boolean {
    const rng = this.rng, L = hazardLevel(dist), Lx = dist / 6000;
    if (this.soft < lerp(38, 28, L)) return false;
    const { fx, fz } = this.dir(p);
    const n = Math.min(8, 1 + Math.floor(Lx * 4.4 + rng.next() * 0.9));
    const spacing = lerp(1.25, 0.5, L);
    const charge = lerp(0.95, 0.38, L);
    const dd = lerp(30, 25, L);
    const speed = lerp(15, 31, L);
    const bolts: Bolt[] = [];
    const t0 = 0.9; // drone flies in
    let high = rng.chance(0.5);
    for (let i = 0; i < n; i++) {
      // early on the pattern alternates, later it is random (and repeats)
      high = L < 0.25 ? (i === 0 ? high : !high) : rng.chance(0.5);
      const fireAt = t0 + charge + i * spacing;
      bolts.push({ high, chargeAt: fireAt - Math.min(charge, 0.7), fireAt, state: 'wait', x: 0, y: this.gy, z: 0, dx: -fx, dz: -fz, speed, prevD: 99, minClear: 99, resolved: false, age: 0 });
    }
    const v: Volley = {
      id: this.id++, kind: 'volley', t: 0, done: false,
      x: p.x + fx * (dd + 22), y: this.gy + 3.2, z: p.z + fz * (dd + 22), fx, fz, dd, speed, charge,
      bolts, state: 'arrive', leaveT: 0, aim: L,
    };
    this.hazards.push(v);
    return true;
  }

  private stepVolley(v: Volley, dt: number, p: Player, world: World) {
    v.t += dt;
    const { fx, fz } = this.dir(p);
    const rx = -fz, rz = fx;
    // the drone hovers ahead, over the player's line
    const spd = Math.max(p.speed, 8);
    const tx = p.x + fx * v.dd, tz = p.z + fz * v.dd;
    const k = 1 - Math.exp(-4 * dt);
    if (v.state !== 'leave') {
      v.x += (tx - v.x) * k; v.z += (tz - v.z) * k;
      v.y += (this.gy + 3.1 + Math.sin(v.t * 3) * 0.12 - v.y) * k;
    } else {
      v.leaveT += dt;
      v.x += v.fx * 26 * dt; v.z += v.fz * 26 * dt; v.y += 7 * dt;
    }
    let live = false;
    for (const b of v.bolts) {
      if (b.state === 'done') continue;
      live = true;
      // an obstacle is coming up: stop firing (later in the run the drone keeps shooting regardless)
      if ((b.state === 'wait' || b.state === 'charge') && this.soft < (v.aim > 0.5 ? 14 : 27)) { b.state = 'done'; continue; }
      if (b.state === 'wait' && v.t >= b.chargeAt) {
        b.state = 'charge';
        this.onEvent({ t: 'charge', high: b.high, x: v.x, y: v.y, z: v.z });
      }
      if (b.state === 'charge' && v.t >= b.fireAt) {
        b.state = 'fly';
        // launch from the drone, along the player's lane (with a bit of lead on later volleys)
        const vlat = p.vx * rx + p.vz * rz;
        const flight = v.dd / (v.speed + spd);
        const lead = vlat * flight * clamp(v.aim * 1.4, 0, 1);
        const noise = (this.rng.next() - 0.5) * 0.8 * (1 - v.aim * 0.6);
        b.x = p.x + fx * v.dd + rx * (lead + noise);
        b.z = p.z + fz * v.dd + rz * (lead + noise);
        b.dx = -fx; b.dz = -fz; b.y = this.gy;
        b.prevD = v.dd;
        this.onEvent({ t: 'fire', high: b.high, x: b.x, y: b.y, z: b.z });
      }
      if (b.state === 'fly') this.stepBolt(b, dt, p, world, 'volley');
    }
    if (v.state === 'arrive' && v.t >= 0.9) v.state = 'fire';
    if (v.state === 'fire' && v.bolts.every((b) => b.state !== 'wait' && b.state !== 'charge')) v.state = 'leave';
    if (v.state === 'leave' && !live && v.leaveT > 1.4) v.done = true;
  }

  private stepBolt(b: Bolt, dt: number, p: Player, world: World, kind: HazardKind) {
    b.age += dt;
    b.x += b.dx * b.speed * dt; b.z += b.dz * b.speed * dt;
    const g = floorAt(world, b.x, b.z, b.y, this.buf);
    if (!Number.isNaN(g)) b.y = g;
    const fbx = -b.dx, fbz = -b.dz, rbx = -fbz, rbz = fbx;
    const ex = b.x - p.x, ez = b.z - p.z;
    const d = ex * fbx + ez * fbz;
    const lat = ex * rbx + ez * rbz;
    const span = b.high ? HIGH : LOW;
    const by0 = b.y + span[0], by1 = b.y + span[1];
    const lo = Math.min(d, b.prevD), hi = Math.max(d, b.prevD);
    const reach = BOLT_HL + C.R;
    if (!b.resolved) {
      const near = Math.abs(d) < 2.6 || (lo < 2.6 && hi > -2.6);
      if (near) {
        const latClear = Math.abs(lat) - (BOLT_HW + C.R);
        const vertClear = Math.max(by0 - (p.y + p.height), p.y - by1);
        const clear = Math.max(latClear, vertClear);
        if (clear < b.minClear) b.minClear = clear;
      }
      if (hi > -reach && lo < reach && Math.abs(lat) < BOLT_HW + C.R && p.y < by1 && p.y + p.height > by0) {
        b.resolved = true;
        if (p.hazardHit(1)) { this.stats.hits++; this.onEvent({ t: 'hit', kind, x: p.x, y: p.y + 0.9, z: p.z }); }
      } else if (d < -reach && b.prevD >= -reach) {
        b.resolved = true;
        this.credit(kind, b.minClear, p);
      }
    }
    b.prevD = d;
    if (d < -12 || b.age > 7) b.state = 'done';
  }

  private credit(kind: HazardKind, minClear: number, p: Player) {
    const close = minClear < 0.3;
    this.stats.dodges++; if (close) this.stats.close++;
    this.onEvent({ t: 'dodge', kind, close, x: p.x, y: p.y + 1, z: p.z });
  }

  // ---------------------------------------------------------------- strike
  private spawnStrike(p: Player, world: World, dist: number): boolean {
    const rng = this.rng, L = hazardLevel(dist), Lx = dist / 6000;
    const { fx, fz, rx, rz } = this.dir(p);
    const ref = this.gy;
    const count = Math.min(6, 1 + Math.floor(Lx * 3.3 + rng.next() * 0.9));
    const v = Math.max(p.speed, 12);
    const warn0 = lerp(1.15, 0.55, L);
    const stagger = lerp(0.5, 0.28, L);
    let side = rng.sign();
    const made: Strike[] = [];
    for (let i = 0; i < count; i++) {
      const warn = warn0 + i * stagger;
      const D = v * warn;
      if (D + 4 > this.soft) { if (i === 0) return false; break; }
      const bx = p.x + fx * D, bz = p.z + fz * D;
      // the player has to sidestep somewhere on the way there: use the narrowest part of that stretch
      const lane = this.laneAlong(world, p, fx, fz, rx, rz, D, ref);
      if (!lane || lane.l + lane.r < 2.6) { if (i === 0) return false; break; }
      // The circle covers the player's line, shifted to one side so that >= 1.1 m of floor stays free on the other.
      let rad = lerp(1.55, 2.3, L);
      const room = (sd: number) => (sd > 0 ? lane.l : lane.r); // floor on the side opposite to the shift
      if (room(side) < 1.3) side = -side;
      if (room(side) < 1.3) { if (i === 0) return false; break; }
      rad = Math.min(rad, room(side) + 0.9);
      const off = Math.max(0.3, rad - room(side) + 1.1);
      const x = bx + rx * side * off, z = bz + rz * side * off;
      const y = floorAt(world, x, z, lane.y, this.buf, 1.2, 2);
      if (Number.isNaN(y)) { if (i === 0) return false; break; }
      const s: Strike = { id: this.id++, kind: 'strike', t: 0, done: false, x, y, z, r: rad, warn, state: 'warn', blastT: 0, resolved: false };
      made.push(s);
      side = -side; // weave: the next one covers the other side
    }
    if (!made.length) return false;
    for (const s of made) { this.hazards.push(s); this.onEvent({ t: 'strikeWarn', x: s.x, y: s.y, z: s.z, r: s.r }); }
    return true;
  }

  private stepStrike(s: Strike, dt: number, p: Player) {
    s.t += dt;
    let first = false;
    if (s.state === 'warn' && s.t >= s.warn) {
      s.state = 'blast'; s.blastT = 0; first = true;
      this.onEvent({ t: 'blast', x: s.x, y: s.y, z: s.z, r: s.r });
    }
    if (s.state === 'blast') {
      if (!first) s.blastT += dt;
      const dx = p.x - s.x, dz = p.z - s.z;
      const dist = Math.hypot(dx, dz);
      if (!s.resolved) {
        if (dist < s.r + C.R * 0.6 && p.y < s.y + 3.4) {
          s.resolved = true;
          if (p.hazardHit(1.4)) { this.stats.hits++; this.onEvent({ t: 'hit', kind: 'strike', x: p.x, y: p.y + 0.9, z: p.z }); }
        } else if (first && dist < s.r + 3.2) {
          // first blast frame, player outside: a near miss counts as a dodge
          s.resolved = true; this.credit('strike', dist - s.r - C.R * 0.6, p);
        }
      }
      if (s.blastT > 0.5) { s.state = 'done'; s.done = true; }
    }
  }

  // ---------------------------------------------------------------- barrels
  private spawnBarrel(p: Player, world: World, dist: number): boolean {
    const rng = this.rng, L = hazardLevel(dist), Lx = dist / 6000;
    const { fx, fz, rx, rz } = this.dir(p);
    const ref = this.gy;
    const D = lerp(26, 32, L) + p.speed * 0.2;
    if (this.clear < D + 3 || Number.isNaN(this.floorAhead(p, world, fx, fz, D, ref))) return false;
    const count = Math.min(6, 1 + Math.floor(Lx * 3.6 + rng.next() * 0.9));
    const speed = lerp(9, 17, L);
    const lane = this.lane(world, p.x + fx * D, p.z + fz * D, rx, rz, ref);
    if (!lane) return false;
    const spacing = lerp(8, 5, L);
    let side = rng.sign();
    for (let i = 0; i < count; i++) {
      // zig-zag across the lane so both a jump and a sidestep are possible
      const off = clamp(side * rng.range(0.2, 1.0) * Math.min(lane.l, lane.r, 1.6), -lane.l + 0.7, lane.r - 0.7);
      side = -side;
      const dd = D + i * spacing;
      const x = p.x + fx * dd + rx * off, z = p.z + fz * dd + rz * off;
      const y = floorAt(world, x, z, lane.y, this.buf, 1.4, 3);
      if (Number.isNaN(y)) break;
      const b: Barrel = {
        id: this.id++, kind: 'barrel', t: 0, done: false, x, y, z, dx: -fx, dz: -fz, speed, roll: 0,
        prevD: dd, minClear: 99, resolved: false, falling: false, delay: 0,
      };
      this.hazards.push(b);
    }
    this.onEvent({ t: 'barrel', x: p.x + fx * D, y: ref, z: p.z + fz * D });
    return true;
  }

  private stepBarrel(b: Barrel, dt: number, p: Player, world: World) {
    b.t += dt;
    b.x += b.dx * b.speed * dt; b.z += b.dz * b.speed * dt;
    b.roll += (b.speed * dt) / BARREL_R;
    if (!b.falling) {
      const g = floorAt(world, b.x, b.z, b.y, this.buf);
      if (Number.isNaN(g)) b.falling = true; else b.y = g;
    }
    if (b.falling) { b.delay += dt; b.y -= 14 * b.delay * dt * 3; if (b.delay > 1.2) { b.done = true; return; } }
    const fbx = -b.dx, fbz = -b.dz, rbx = -fbz, rbz = fbx;
    const ex = b.x - p.x, ez = b.z - p.z;
    const d = ex * fbx + ez * fbz;
    const lat = ex * rbx + ez * rbz;
    const lo = Math.min(d, b.prevD), hi = Math.max(d, b.prevD);
    const reach = BARREL_R + C.R;
    const top = b.y + BARREL_R * 2;
    if (!b.resolved && !b.falling) {
      if (Math.abs(d) < 2.6) {
        const latClear = Math.abs(lat) - (BARREL_R + C.R);
        const vertClear = Math.max(b.y - (p.y + p.height), p.y - top);
        const clear = Math.max(latClear, vertClear);
        if (clear < b.minClear) b.minClear = clear;
      }
      if (hi > -reach && lo < reach && Math.abs(lat) < BARREL_R + C.R && p.y < top && p.y + p.height > b.y) {
        b.resolved = true;
        if (p.hazardHit(1.2)) { this.stats.hits++; this.onEvent({ t: 'hit', kind: 'barrel', x: p.x, y: p.y + 0.9, z: p.z }); }
        b.done = true; // smashed
        return;
      } else if (d < -reach && b.prevD >= -reach) {
        b.resolved = true;
        this.credit('barrel', b.minClear, p);
      }
    }
    b.prevD = d;
    if (d < -14 || b.t > 14) b.done = true;
  }

  // ----------------------------------------------------------------- shock
  private spawnShock(p: Player, world: World, dist: number): boolean {
    const rng = this.rng, L = hazardLevel(dist), Lx = dist / 6000;
    const { fx, fz, rx, rz } = this.dir(p);
    const ref = this.gy;
    const count = Math.min(4, 1 + Math.floor(Lx * 2.4 + rng.next() * 0.8));
    const v = Math.max(p.speed, 12);
    const warn0 = lerp(1.25, 0.55, L);
    const live = lerp(1.7, 1.2, L);
    // short enough that a jump (about 0.55 s of flight) clears it with a margin, even at low speed
    const len = clamp(lerp(3, 4.6, L), 2.6, v * 0.55 - 3);
    let dAlong = v * warn0 + 6;
    const made: Shock[] = [];
    for (let i = 0; i < count; i++) {
      if (dAlong + len + 5 > this.soft) { if (i === 0) return false; break; }
      const cx = p.x + fx * (dAlong + len / 2), cz = p.z + fz * (dAlong + len / 2);
      const lane = this.lane(world, cx, cz, rx, rz, ref);
      if (!lane || lane.l + lane.r < 2.6) { if (i === 0) return false; break; }
      // the strip must have floor along its whole length (a gentle slope is fine)
      const y0 = floorAt(world, cx - fx * len / 2, cz - fz * len / 2, lane.y, this.buf, 1.2, 1.2);
      const y1 = floorAt(world, cx + fx * len / 2, cz + fz * len / 2, lane.y, this.buf, 1.2, 1.2);
      if (Number.isNaN(y0) || Number.isNaN(y1) || Math.abs(y1 - y0) > len * 0.3) { if (i === 0) return false; break; }
      const W = Math.min(lane.l + lane.r, 9);
      const centre = (lane.r - lane.l) / 2;
      const x = cx + rx * centre, z = cz + rz * centre;
      const warn = warn0 + i * 0.55;
      made.push({ id: this.id++, kind: 'shock', t: 0, done: false, x, y: lane.y, z, fx, fz, len, wid: W, warn, live, state: 'warn', resolved: false, slope: (y1 - y0) / len });
      dAlong += len + rng.range(5, 8);
    }
    if (!made.length) return false;
    for (const s of made) { this.hazards.push(s); this.onEvent({ t: 'shockWarn', x: s.x, y: s.y, z: s.z }); }
    return true;
  }

  private stepShock(s: Shock, dt: number, p: Player) {
    s.t += dt;
    if (s.state === 'warn' && s.t >= s.warn) { s.state = 'on'; this.onEvent({ t: 'shockOn', x: s.x, y: s.y, z: s.z }); }
    if (s.state === 'on' && s.t >= s.warn + s.live) s.state = 'off';
    const ex = p.x - s.x, ez = p.z - s.z;
    const along = ex * s.fx + ez * s.fz;
    const lat = ex * -s.fz + ez * s.fx;
    if (s.state === 'on') {
      const onFloor = (p.grounded || p.state === 'ground') && p.y < s.y + s.slope * along + 0.5;
      if (onFloor && Math.abs(along) < s.len / 2 + 0.2 && Math.abs(lat) < s.wid / 2 + 0.3) {
        s.resolved = true; // no credit for this one
        if (p.hazardHit(1)) { this.stats.hits++; this.onEvent({ t: 'hit', kind: 'shock', x: p.x, y: p.y + 0.9, z: p.z }); }
      }
    }
    // a clean pass: the player is beyond the strip, and it was (about to be) live
    if (!s.resolved && along > s.len / 2 + 0.4) {
      s.resolved = true;
      if (s.state === 'on' || (s.state === 'warn' && s.warn - s.t < 0.9)) this.credit('shock', 0.5, p);
    }
    if ((s.state === 'off' && s.t > s.warn + s.live + 0.4) || along > s.len + 14 || s.t > s.warn + s.live + 6) s.done = true;
  }

  // -------------------------------------------------------------- threats
  /** Upcoming hazards that need a reaction from the player, soonest first. */
  threats(p: Player, out: Threat[]): Threat[] {
    out.length = 0;
    const { fx, fz, rx, rz } = this.dir(p);
    const v = Math.max(p.speed, 6);
    for (const h of this.hazards) {
      if (h.kind === 'volley') {
        for (const b of h.bolts) {
          if (b.state === 'wait' || b.state === 'done' || b.resolved) continue;
          let eta: number, lat = 0;
          if (b.state === 'charge') eta = Math.max(0, b.fireAt - h.t) + h.dd / (h.speed + v);
          else {
            const ex = b.x - p.x, ez = b.z - p.z;
            const d = ex * -b.dx + ez * -b.dz;
            lat = ex * (b.dz) + ez * (-b.dx);
            if (d < -0.3) continue;
            eta = d / (b.speed + v);
            if (Math.abs(lat) > BOLT_HW + C.R + 0.9) continue;
          }
          out.push({ kind: 'volley', action: b.high ? 'slide' : 'jump', eta, side: lat > 0 ? -1 : 1, high: b.high });
        }
      } else if (h.kind === 'barrel') {
        if (h.resolved || h.falling) continue;
        const ex = h.x - p.x, ez = h.z - p.z;
        const d = ex * -h.dx + ez * -h.dz;
        const lat = ex * h.dz + ez * -h.dx;
        if (d < -0.3 || Math.abs(lat) > BARREL_R + C.R + 0.8) continue;
        out.push({ kind: 'barrel', action: 'jump', eta: d / (h.speed + v), side: lat > 0 ? -1 : 1 });
      } else if (h.kind === 'strike') {
        if (h.state !== 'warn') continue;
        const eta = h.warn - h.t;
        const px = p.x + fx * v * eta, pz = p.z + fz * v * eta;
        const dist = Math.hypot(px - h.x, pz - h.z);
        const now = Math.hypot(p.x - h.x, p.z - h.z);
        // relevant until the player is clear of the circle by a hand's width (the free floor beside it is only ~1.1 m)
        if (dist > h.r + 0.5 && now > h.r + 0.5) continue;
        const lat = (h.x - p.x) * rx + (h.z - p.z) * rz;
        out.push({ kind: 'strike', action: 'dodge', eta, side: lat > 0.15 ? -1 : lat < -0.15 ? 1 : 0, mx: h.x, mz: h.z, r: h.r });
      } else if (h.kind === 'shock') {
        const ex = h.x - p.x, ez = h.z - p.z;
        const along = ex * fx + ez * fz;
        const lat = ex * rx + ez * rz;
        if (Math.abs(lat) > h.wid / 2 + 0.6) continue;
        const near = along - h.len / 2;
        if (near < -h.len - 0.5) continue;
        const arrive = Math.max(0, near) / v, leave = (along + h.len / 2) / v;
        const onFrom = h.state === 'warn' ? h.warn - h.t : 0;
        const onTo = h.state === 'off' ? -1 : h.warn + h.live - h.t;
        if (h.state === 'off' || !(arrive < onTo + 0.15 && leave > onFrom - 0.1)) continue;
        out.push({ kind: 'shock', action: 'hop', eta: arrive, side: 0, hold: h.len });
      }
    }
    out.sort((a, b) => a.eta - b.eta);
    return out;
  }
}
