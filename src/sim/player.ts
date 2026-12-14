import { C, Surface, sprintCap, type SurfaceId } from './constants';
import { clamp, damp, lerp, wrapAngle } from './math';
import type { Collider, Rail } from './types';
import { topUnder, type World } from './world';
import { POWERS, type PowerKind } from './powers';

export interface PlayerInput {
  moveX: number; // +1 = right
  moveZ: number; // +1 = forward
  yaw: number; // camera yaw
  jumpHeld: boolean;
  jumpPressed: boolean;
  sprint: boolean;
  slideHeld: boolean;
  slidePressed: boolean;
  vaultPressed: boolean;
  /** use the held powerup */
  usePressed?: boolean;
}

export type LandQuality = 'soft' | 'perfect' | 'roll' | 'hard';

export type PlayerEvent =
  | { t: 'jump'; air: boolean; fromSlide: boolean }
  | { t: 'land'; quality: LandQuality; impact: number; speed: number; surface: SurfaceId }
  | { t: 'slideStart'; boost: number; landing: boolean }
  | { t: 'slideEnd' }
  | { t: 'wallrunStart'; side: number }
  | { t: 'wallrunEnd' }
  | { t: 'wallJump'; chained: number }
  | { t: 'vault'; kind: 'vault' | 'mantle'; fast: boolean }
  | { t: 'grindStart' }
  | { t: 'grindEnd'; jumped: boolean }
  | { t: 'hit'; impact: number }
  | { t: 'smash'; collider: Collider; speed: number }
  | { t: 'boost'; amount: number }
  | { t: 'stumble' }
  | { t: 'step'; surface: SurfaceId; speed: number }
  | { t: 'pickup'; kind: PowerKind }
  | { t: 'powerStart'; kind: PowerKind }
  | { t: 'powerEnd'; kind: PowerKind }
  | { t: 'netSave' }
  | { t: 'die'; cause: 'fall' | 'stall' | 'collapse' };

export type PState = 'ground' | 'air' | 'wallrun' | 'vault' | 'grind' | 'dead';

interface WallHit {
  c: Collider;
  nx: number; // outward normal (wall -> player)
  nz: number;
  gap: number;
}

interface Hit {
  c: Collider;
  nx: number;
  nz: number;
  impact: number;
}

const EPS = 1e-4;
const hyp = Math.hypot;

export class Player {
  x = 0; y = 0; z = 0;
  vx = 0; vy = 0; vz = 0;
  state: PState = 'air';
  grounded = false;
  groundC: Collider | null = null;
  groundSurface: SurfaceId = Surface.CONCRETE;
  height = C.H;
  sliding = false;
  heading = 0; // yaw of travel (0 faces -Z)
  flow = 0; // 0..1 provided by game
  time = 0;
  stumble = 0;
  hurtCool = 0;
  airTime = 0;
  safeY = 0;
  slopeAlong = 0;
  hasInput = false;
  landedAt = -9;
  lastLandImpact = 0;

  // powerups
  held: PowerKind | null = null;
  power: { kind: PowerKind; t: number; dur: number } | null = null;
  thrusting = false;
  private airJumps = 0;
  private jetY0 = 0;
  private spots: { x: number; y: number; z: number; h: number; t: number }[] = [];
  private spotT = 0;

  // wall run
  wall = { c: null as Collider | null, nx: 0, nz: 0, tx: 0, tz: -1, t: 0, lost: 0, side: 1 };
  // vault
  vault = { c: null as Collider | null, t: 0, dur: 0.4, startY: 0, topY: 0, dx: 0, dz: -1, speed: 0, kind: 'vault' as 'vault' | 'mantle' };
  // grind
  grind = { rail: null as Rail | null, p: 0, dir: 1, speed: 0, t: 0 };

  emit: (e: PlayerEvent) => void = () => {};

  private input!: PlayerInput;
  private world!: World;
  private coyote = 0;
  private jbuf = 0;
  private sbuf = 0;
  private vaultIntent = 0;
  private wallCool = 0;
  private grindCool = 0;
  private vaultCool = 0;
  private padCool = 0;
  private slideEndT = -9;
  private lastVaultT = -9;
  private wallJumps = 0;
  private lastWallC: Collider | null = null;
  private lastWallT = -9;
  private lastRail: Rail | null = null;
  private wishX = 0;
  private wishZ = -1;
  private stepAcc = 0;
  private hits: Hit[] = [];
  private cand: Collider[] = [];
  private wallHits: WallHit[] = [];
  private ignore: Collider | null = null;
  private lastJumpAir = false;

  reset(x: number, y: number, z: number) {
    this.x = x; this.y = y; this.z = z;
    this.vx = this.vy = this.vz = 0;
    this.state = 'ground';
    this.grounded = true;
    this.groundC = null;
    this.height = C.H;
    this.sliding = false;
    this.heading = 0;
    this.stumble = 0; this.hurtCool = 0;
    this.airTime = 0;
    this.safeY = y;
    this.slopeAlong = 0;
    this.coyote = this.jbuf = this.sbuf = this.vaultIntent = 0;
    this.wallCool = this.grindCool = this.vaultCool = this.padCool = 0;
    this.wallJumps = 0;
    this.lastWallC = null;
    this.lastRail = null;
    this.ignore = null;
    this.flow = 0;
    this.landedAt = -9;
    this.held = null; this.power = null; this.thrusting = false;
    this.airJumps = 0; this.spots.length = 0; this.spotT = 0;
  }

  /** Hit by a hazard (bolt, blast, barrel, shock floor): lose momentum, flow and stumble. Returns false while still recovering. */
  hazardHit(power = 1): boolean {
    if (this.state === 'dead' || this.hurtCool > 0) return false;
    const k = 1 - clamp(0.3 + 0.1 * power, 0.3, 0.52);
    if (this.state === 'grind') this.grind.speed *= k; else { this.vx *= k; this.vz *= k; }
    this.stumble = Math.max(this.stumble, 0.4 + 0.1 * power);
    this.hurtCool = 0.9;
    if (this.sliding) this.endSlide();
    this.emit({ t: 'hit', impact: 7 + 2.2 * power });
    this.emit({ t: 'stumble' });
    return true;
  }

  get speed() {
    return this.state === 'grind' ? this.grind.speed : hyp(this.vx, this.vz);
  }

  // ------------------------------------------------------------------ step
  step(dt: number, inp: PlayerInput, world: World) {
    if (this.state === 'dead') return;
    this.input = inp;
    this.world = world;
    this.time += dt;

    this.jbuf = inp.jumpPressed ? C.JBUF : Math.max(0, this.jbuf - dt);
    this.sbuf = inp.slidePressed ? C.SBUF : Math.max(0, this.sbuf - dt);
    this.vaultIntent = inp.vaultPressed ? 0.3 : Math.max(0, this.vaultIntent - dt);
    this.stumble = Math.max(0, this.stumble - dt);
    this.hurtCool = Math.max(0, this.hurtCool - dt);
    this.wallCool = Math.max(0, this.wallCool - dt);
    this.grindCool = Math.max(0, this.grindCool - dt);
    this.vaultCool = Math.max(0, this.vaultCool - dt);
    this.padCool = Math.max(0, this.padCool - dt);

    if (inp.usePressed) this.usePower();
    this.tickPower(dt);

    // desired direction in world space
    const sn = Math.sin(inp.yaw), cs = Math.cos(inp.yaw);
    let wx = -sn * inp.moveZ + cs * inp.moveX;
    let wz = -cs * inp.moveZ - sn * inp.moveX;
    const wl = hyp(wx, wz);
    this.hasInput = wl > 0.1;
    if (wl > 1) { wx /= wl; wz /= wl; }
    if (wl > 0.05) { this.wishX = wx / Math.max(wl, 1); this.wishZ = wz / Math.max(wl, 1); }
    const hn = hyp(this.wishX, this.wishZ) || 1;
    this.wishX /= hn; this.wishZ /= hn;

    // ride moving platforms
    if (this.grounded && this.groundC && this.groundC.mover) {
      const m = this.groundC.mover;
      this.x += m.dx; this.y += m.dy; this.z += m.dz;
    }

    switch (this.state) {
      case 'grind': this.updateGrind(dt); break;
      case 'vault': this.updateVault(dt); break;
      case 'wallrun': this.updateWallRun(dt); break;
      default: this.updateFree(dt); break;
    }

    this.depenetrate();
    this.updateHeight();

    // pads + pickups
    if (this.padCool <= 0 && this.state !== 'grind') this.checkPads();
    this.checkPickups();
    if (this.grounded && this.state === 'ground' && !this.sliding && !this.groundC?.mover && this.time - this.spotT > 0.2) {
      this.spotT = this.time;
      this.spots.push({ x: this.x, y: this.y, z: this.z, h: this.heading, t: this.time });
      if (this.spots.length > 18) this.spots.shift();
    }

    // heading follows travel direction
    const s = hyp(this.vx, this.vz);
    if (s > 0.8) this.heading = Math.atan2(-this.vx, -this.vz);

    // death
    if ((this.state as PState) !== 'dead' && this.y < world.deathY(this.x, this.z)) {
      if (!(this.held === 'net' && this.rescue())) {
        this.state = 'dead';
        this.power = null; this.thrusting = false;
        this.emit({ t: 'die', cause: 'fall' });
      }
    }
  }

  // ------------------------------------------------------- free (ground/air)
  private updateFree(dt: number) {
    const inp = this.input;
    let s = hyp(this.vx, this.vz);
    let hx: number, hz: number;
    if (s > 0.05) { hx = this.vx / s; hz = this.vz / s; } else { hx = this.wishX; hz = this.wishZ; }

    // ---- jump / wall jump -------------------------------------------------
    if (this.jbuf > 0) {
      if (this.grounded || this.coyote > 0) {
        this.doJump(s);
        s = hyp(this.vx, this.vz);
      } else if (this.wallJumps < C.WJ_MAX) {
        const hit = this.bestWall(false);
        if (hit) { this.wallJump(hit.nx, hit.nz, hit.c); s = hyp(this.vx, this.vz); if (s > 0.05) { hx = this.vx / s; hz = this.vz / s; } }
        else if (this.power?.kind === 'springs' && this.airJumps < 1) this.airJump();
      } else if (this.power?.kind === 'springs' && this.airJumps < 1) this.airJump();
    }
    const jet = this.power?.kind === 'jetpack';
    if (jet && this.grounded && inp.jumpHeld) {
      // lift off with the jetpack
      this.grounded = false; this.groundC = null; this.state = 'air'; this.coyote = 0;
      if (this.sliding) this.endSlide();
      this.vy = Math.max(this.vy, 4.5);
    }

    // ---- slide ---------------------------------------------------------------
    if (this.grounded) {
      if (!this.sliding) {
        if (inp.slidePressed && (s >= C.SLIDE_MIN || (this.hasInput && inp.slideHeld)) && this.stumble <= 0) this.startSlide(s, false);
      } else {
        if ((!inp.slideHeld || (s < 1.8 && !this.hasInput)) && this.canStand()) this.endSlide();
      }
    } else if (this.sliding && !inp.slideHeld && this.canStand()) {
      this.endSlide();
    }

    // ---- horizontal velocity -------------------------------------------------
    if (this.grounded) {
      if (this.sliding) {
        const slopeG = C.SLIDE_SLOPE_G * this.slopeAlong;
        s = Math.max(0, s - (C.SLIDE_FRIC + (s < 5 ? 1.5 : 0)) * dt - slopeG * dt);
        // forced crouch (low ceiling) keeps a minimum crawl speed so tunnels stay passable
        if (s < 3.2 && (!this.canStand() || (inp.slideHeld && this.hasInput))) s = Math.min(3.2, s + 10 * dt);
        if (this.hasInput) {
          const ang = Math.atan2(hx * this.wishZ - hz * this.wishX, hx * this.wishX + hz * this.wishZ);
          const turn = clamp(ang, -1.3 * dt, 1.3 * dt);
          const c = Math.cos(turn), sn = Math.sin(turn);
          const nx = hx * c - hz * sn, nz = hx * sn + hz * c;
          hx = nx; hz = nz;
        }
      } else {
        const turbo = this.power?.kind === 'turbo';
        const cap = (inp.sprint ? sprintCap(this.flow) : C.JOG) + (turbo ? 9 : 0);
        if (this.hasInput) {
          if (s < 0.6) { hx = this.wishX; hz = this.wishZ; s = Math.max(s, 0.01); }
          const dot = hx * this.wishX + hz * this.wishZ;
          const ang = Math.atan2(hx * this.wishZ - hz * this.wishX, dot);
          const rate = lerp(C.TURN_LO, C.TURN_HI, clamp((s - 3) / 15, 0, 1)) * (this.stumble > 0 ? 0.4 : 1);
          const turn = clamp(ang, -rate * dt, rate * dt);
          const c = Math.cos(turn), sn = Math.sin(turn);
          const nx = hx * c - hz * sn, nz = hx * sn + hz * c;
          hx = nx; hz = nz;
          if (s > 4) s *= 1 - C.TURN_LOSS * Math.abs(turn);
          const remaining = Math.abs(ang) - Math.abs(turn);
          if (Math.abs(ang) > 1.9 && s > 2.5) s = Math.max(0, s - C.BRAKE * dt);
          if (s < cap) {
            let a = lerp(C.ACCEL_LO, C.ACCEL_HI, clamp(s / cap, 0, 1));
            a *= 0.35 + 0.65 * Math.max(0, Math.cos(remaining));
            if (turbo) a *= 2.6;
            if (this.stumble > 0) a *= 0.35;
            s = Math.min(cap, s + a * dt);
          } else if (s > cap) {
            s = Math.max(cap, s - Math.max(C.OVER_DECAY, (s - cap) * 0.3) * dt);
          }
        } else {
          s = Math.max(0, s - C.FRICTION * dt);
        }
        s -= C.SLOPE_G * this.slopeAlong * dt;
        if (s < 0) s = 0;
      }
    } else if (this.hasInput && this.state === 'air') {
      const dot = hx * this.wishX + hz * this.wishZ;
      const ang = Math.atan2(hx * this.wishZ - hz * this.wishX, dot);
      const rate = lerp(C.AIR_TURN_LO, C.AIR_TURN_HI, clamp((s - 4) / 16, 0, 1)) * (jet ? 2.6 : 1);
      if (s < 0.6) { hx = this.wishX; hz = this.wishZ; }
      const turn = clamp(ang, -rate * dt, rate * dt);
      const c = Math.cos(turn), sn = Math.sin(turn);
      const nx = hx * c - hz * sn, nz = hx * sn + hz * c;
      hx = nx; hz = nz;
      s *= 1 - 0.02 * Math.abs(turn);
      const airLim = jet ? 18 : 9, airAcc = jet ? 16 : C.AIR_ACCEL;
      if (s < airLim) s = Math.min(airLim, s + airAcc * Math.max(0, Math.cos(Math.abs(ang) - Math.abs(turn))) * dt);
    }
    if (s > C.HARD_MAX) s = C.HARD_MAX;
    this.vx = hx * s;
    this.vz = hz * s;

    // ---- gravity ---------------------------------------------------------------
    if (!this.grounded) {
      let g = C.G;
      if (jet) {
        if (inp.jumpHeld && this.y < this.jetY0 + 30) {
          this.vy = Math.min(9.5, this.vy + 54 * dt);
          this.thrusting = true;
          g = 0;
        } else {
          g *= 0.22;
        }
        this.vy = Math.max(-5.5, this.vy - g * dt);
      } else {
        if (this.vy > 0) { if (!inp.jumpHeld) g *= C.CUT_MULT; } else g *= C.FALL_MULT;
        this.vy = Math.max(-C.TERMINAL, this.vy - g * dt);
      }
      this.airTime += dt;
    }

    // ---- movement + collision ------------------------------------------------
    const s0 = s, hx0 = hx, hz0 = hz;
    this.hits.length = 0;
    this.moveH(this.vx * dt, this.vz * dt, null);
    if (this.hits.length) this.processHits(s0, hx0, hz0);
    if (this.state === 'vault') return;

    const wasGrounded = this.grounded;
    const prevSlope = this.slopeAlong;
    const preVy = this.vy;
    this.resolveVertical(dt);

    if (this.grounded) {
      this.coyote = C.COYOTE;
      this.safeY = this.y;
      this.state = 'ground';
      if (!wasGrounded) this.onLand(-preVy);
      this.footsteps(dt);
    } else {
      this.coyote = Math.max(0, this.coyote - dt);
      if (this.state !== 'air') this.state = 'air';
      if (wasGrounded && this.vy <= 0.01) {
        // walked off an edge or ramp lip: inherit slope vertical speed
        const sp = hyp(this.vx, this.vz);
        this.vy = clamp(sp * prevSlope, -10, 13);
        this.airTime = 0;
        this.wallJumps = 0;
      }
    }

    if (!this.grounded) {
      this.tryGrind();
      if (this.state === 'air' && !this.thrusting) this.tryWallRun();
      if (this.state === 'air' && this.vaultIntent > 0) this.tryMantleAssist();
    }
  }

  // ---------------------------------------------------------------- powerups
  private usePower() {
    const kind = this.held;
    if (!kind || kind === 'net' || this.power) return;
    const def = POWERS[kind];
    this.held = null;
    this.power = { kind, t: def.dur, dur: def.dur };
    if (kind === 'turbo') this.addSpeed(7);
    if (kind === 'jetpack') {
      this.jetY0 = this.y;
      if (this.grounded) { this.grounded = false; this.groundC = null; this.state = 'air'; this.coyote = 0; if (this.sliding) this.endSlide(); this.vy = 7; }
      else this.vy = Math.max(this.vy, 4);
    }
    this.emit({ t: 'powerStart', kind });
  }

  private tickPower(dt: number) {
    this.thrusting = false;
    const pw = this.power;
    if (!pw) return;
    pw.t -= dt * (pw.kind === 'jetpack' ? (this.input.jumpHeld ? 1.4 : 0.45) : 1);
    if (this.grounded && pw.kind === 'jetpack') this.jetY0 = Math.max(this.jetY0, this.y);
    if (pw.t <= 0) { this.power = null; this.emit({ t: 'powerEnd', kind: pw.kind }); }
  }

  /** Give a powerup directly (used by tests and the game). */
  grant(kind: PowerKind) { this.held = kind; }

  private airJump() {
    this.vy = C.JUMP_V * 1.22;
    this.airJumps++;
    this.jbuf = 0;
    this.airTime = 0;
    this.emit({ t: 'jump', air: true, fromSlide: false });
  }

  private checkPickups() {
    this.world.forPickups(this.x, this.z, (pk) => {
      if (pk.taken) return;
      const dx = this.x - pk.x, dz = this.z - pk.z;
      if (dx * dx + dz * dz > 1.1 * 1.1) return;
      if (this.y > pk.y + 0.9 || this.y + this.height < pk.y - 0.9) return;
      pk.taken = true;
      this.held = pk.kind;
      this.emit({ t: 'pickup', kind: pk.kind });
    });
  }

  /** Safety net: put the runner back on solid ground a moment before the fall. */
  private rescue(): boolean {
    let pick: { x: number; y: number; z: number; h: number; t: number } | null = null;
    for (let i = this.spots.length - 1; i >= 0; i--) if (this.time - this.spots[i].t > 1.1) { pick = this.spots[i]; break; }
    if (!pick) pick = this.spots[0] ?? null;
    if (!pick) return false;
    this.held = null;
    this.x = pick.x; this.y = pick.y; this.z = pick.z;
    this.vx = -Math.sin(pick.h) * 11; this.vz = -Math.cos(pick.h) * 11; this.vy = 0;
    this.state = 'ground'; this.grounded = true; this.groundC = null;
    this.sliding = false; this.height = C.H; this.stumble = 0; this.airTime = 0;
    this.spots.length = 0;
    this.emit({ t: 'netSave' });
    return true;
  }

  private doJump(s: number) {
    const jv = (C.JUMP_V + clamp(s - 8, 0, 16) * 0.05) * (this.power?.kind === 'springs' ? 1.42 : 1);
    const fromSlide = this.sliding;
    this.vy = jv;
    this.grounded = false;
    this.groundC = null;
    this.state = 'air';
    this.coyote = 0;
    this.jbuf = 0;
    this.airTime = 0;
    if (this.sliding) { this.endSlide(); this.addSpeed(0.5); }
    this.emit({ t: 'jump', air: false, fromSlide });
  }

  private startSlide(s: number, landing: boolean) {
    this.sliding = true;
    this.height = C.H_SLIDE;
    let boost = C.SLIDE_BOOST + (landing ? 1.3 : 0);
    if (this.time - this.slideEndT < 0.7) boost *= 0.3;
    this.addSpeed(boost);
    this.emit({ t: 'slideStart', boost, landing });
  }

  private endSlide() {
    this.sliding = false;
    this.slideEndT = this.time;
    this.emit({ t: 'slideEnd' });
  }

  private updateHeight() {
    if (this.sliding) { this.height = C.H_SLIDE; return; }
    if (this.height < C.H) {
      if (this.canStand()) this.height = C.H;
    }
  }

  private canStand(): boolean {
    const r = C.R;
    const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
    const top = this.y + C.H;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (c === this.ignore) continue;
      if (c.minY < top - EPS && c.maxY > this.y + 0.05) {
        const t = topUnder(c, this.x, this.z, r);
        if (t - this.y <= C.STEP + EPS) continue;
        return false;
      }
    }
    return true;
  }

  addSpeed(dv: number) {
    const s = hyp(this.vx, this.vz);
    if (dv > 0) dv *= clamp((C.HARD_MAX - s) / (C.HARD_MAX - C.SOFT_MAX), 0.08, 1);
    const ns = Math.max(0, s + dv);
    if (s > 0.05) { const k = ns / s; this.vx *= k; this.vz *= k; } else { this.vx = this.wishX * ns; this.vz = this.wishZ * ns; }
    if (this.state === 'grind') this.grind.speed = Math.max(0, this.grind.speed + dv);
  }

  scaleSpeed(k: number) {
    this.vx *= k; this.vz *= k;
    if (this.state === 'grind') this.grind.speed *= k;
  }

  // -------------------------------------------------------------- landing
  private onLand(impact: number) {
    let s = hyp(this.vx, this.vz);
    const roll = this.sbuf > 0 && s >= C.SLIDE_MIN;
    const hop = this.jbuf > 0;
    let quality: LandQuality = 'soft';
    if (impact > C.ROLL_LAND) quality = 'hard';
    else if (impact > C.HARD_LAND && !roll) quality = 'hard';
    else if (roll) quality = 'roll';
    else if (hop && impact > 4) quality = 'perfect';
    this.landedAt = this.time;
    this.lastLandImpact = impact;
    this.wallJumps = 0;
    this.lastWallC = null;
    this.airTime = 0;
    if (quality === 'hard' && this.power?.kind === 'springs') quality = 'soft';
    this.airJumps = 0;
    this.emit({ t: 'land', quality, impact, speed: s, surface: this.groundSurface });

    if (quality === 'hard') {
      this.scaleSpeed(0.62);
      this.stumble = 0.55;
      if (this.sliding) this.endSlide();
      this.emit({ t: 'stumble' });
      return;
    }
    if (quality === 'roll') {
      this.startSlide(s, true);
      return;
    }
    if (quality === 'perfect') {
      if (s >= 5 && s < sprintCap(this.flow) + 6) this.addSpeed(0.5);
      // chain straight into the next hop
      this.doJump(hyp(this.vx, this.vz));
      return;
    }
    if (impact > 9 && !this.sliding) {
      s *= 1 - clamp((impact - 9) * 0.004, 0, 0.1);
      const cur = hyp(this.vx, this.vz);
      if (cur > 0.01) { const k = s / cur; this.vx *= k; this.vz *= k; }
    }
    if (this.input.slideHeld && !this.sliding && hyp(this.vx, this.vz) >= C.SLIDE_MIN) {
      this.startSlide(hyp(this.vx, this.vz), false);
    }
  }

  private footsteps(dt: number) {
    if (this.sliding || this.state !== 'ground') { this.stepAcc = 0; return; }
    const s = hyp(this.vx, this.vz);
    if (s < 1.2) { this.stepAcc = 0; return; }
    this.stepAcc += s * dt;
    const stride = 1.15 + s * 0.055;
    if (this.stepAcc >= stride) {
      this.stepAcc -= stride;
      this.emit({ t: 'step', surface: this.groundSurface, speed: s });
    }
  }

  // ---------------------------------------------------- collision primitives
  private blocks(c: Collider, x: number, z: number): boolean {
    const r = C.R;
    if (c === this.ignore) return false;
    if (!(c.enabled && x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ)) return false;
    if (this.y + this.height <= c.minY + EPS) return false;
    const top = c.ramp ? topUnder(c, x, z, r) : c.maxY;
    return top - this.y > (this.grounded ? C.STEP : C.STEP_AIR) + EPS;
  }

  private moveH(dx: number, dz: number, ignore: Collider | null) {
    this.ignore = ignore;
    const r = C.R;
    if (dx !== 0) {
      this.x += dx;
      const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        if (!this.blocks(c, this.x, this.z)) continue;
        if (this.trySmash(c)) continue;
        const oz = Math.min(this.z + r - c.minZ, c.maxZ - (this.z - r));
        if (oz > 0 && oz < 0.16 && c.maxY - this.y > C.STEP) { this.z += (this.z > (c.minZ + c.maxZ) / 2 ? 1 : -1) * (oz + EPS); continue; }
        const impact = Math.abs(this.vx);
        this.x = dx > 0 ? c.minX - r - EPS : c.maxX + r + EPS;
        this.vx = 0;
        this.hits.push({ c, nx: dx > 0 ? -1 : 1, nz: 0, impact });
      }
    }
    if (dz !== 0) {
      this.z += dz;
      const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        if (!this.blocks(c, this.x, this.z)) continue;
        if (this.trySmash(c)) continue;
        const ox = Math.min(this.x + r - c.minX, c.maxX - (this.x - r));
        if (ox > 0 && ox < 0.16 && c.maxY - this.y > C.STEP) { this.x += (this.x > (c.minX + c.maxX) / 2 ? 1 : -1) * (ox + EPS); continue; }
        const impact = Math.abs(this.vz);
        this.z = dz > 0 ? c.minZ - r - EPS : c.maxZ + r + EPS;
        this.vz = 0;
        this.hits.push({ c, nx: 0, nz: dz > 0 ? -1 : 1, impact });
      }
    }
    this.ignore = null;
  }

  private trySmash(c: Collider): boolean {
    if (!c.breakable) return false;
    const s = hyp(this.vx, this.vz);
    if (s < C.SMASH_SPEED) return false;
    c.enabled = false;
    c.breakable = false;
    this.scaleSpeed(0.94);
    this.emit({ t: 'smash', collider: c, speed: s });
    return true;
  }

  private processHits(s0: number, hx0: number, hz0: number) {
    let best: Hit | null = null;
    for (const h of this.hits) if (!best || h.impact > best.impact) best = h;
    if (!best) return;
    // air wall contact is remembered for wall-jump coyote
    if (this.canVault(best, s0, hx0, hz0)) { this.startVault(best, s0, hx0, hz0); return; }
    if (best.impact > 3.5) {
      const pen = clamp((best.impact - 3.5) / 10, 0, 1);
      const k = 1 - 0.55 * pen;
      this.vx *= k; this.vz *= k;
      this.emit({ t: 'hit', impact: best.impact });
      if (best.impact > 8) { this.stumble = 0.35 + 0.02 * best.impact; this.emit({ t: 'stumble' }); }
      if (this.sliding && best.impact > 6) this.endSlide();
    }
  }

  private canVault(h: Hit, s0: number, hx0: number, hz0: number): boolean {
    const c = h.c;
    if (!c.vaultable || c.ramp || this.vaultCool > 0 || this.state === 'wallrun') return false;
    if (c === this.vault.c && this.time - this.lastVaultT < 0.5) return false;
    const delta = c.maxY - this.y;
    const assist = this.vaultIntent > 0;
    if (delta < C.VAULT_MIN || delta > (assist ? 1.85 : C.VAULT_MAX)) return false;
    if (s0 < (assist ? 1.5 : 3.2) && !(this.grounded && this.hasInput && delta <= C.VAULT_MAX)) return false;
    if (!this.hasInput && !assist) return false;
    if (hx0 * -h.nx + hz0 * -h.nz < 0.4) return false;
    if (!this.grounded && this.vy < -19) return false;
    // headroom above the obstacle
    const r = C.R;
    const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
    for (const o of cs) {
      if (o === c) continue;
      if (o.minY < c.maxY + C.H && o.maxY > c.maxY + 0.05) return false;
    }
    return true;
  }

  private startVault(h: Hit, s0: number, hx0: number, hz0: number, forceKind?: 'vault' | 'mantle') {
    const kind: 'vault' | 'mantle' = forceKind ?? (this.grounded ? 'vault' : 'mantle');
    const fast = s0 >= 9;
    const v = this.vault;
    v.c = h.c; v.t = 0; v.kind = kind;
    v.startY = this.y; v.topY = h.c.maxY;
    v.dur = kind === 'vault' ? clamp(0.44 - s0 * 0.009, 0.26, 0.42) : 0.5;
    if (s0 < 3.2) v.dur = 0.5;
    v.dx = hx0; v.dz = hz0;
    v.speed = Math.max(3.4, kind === 'vault' ? (fast ? s0 : s0 * 0.94) : s0 * 0.72);
    if (this.sliding) this.endSlide();
    this.state = 'vault';
    this.grounded = false;
    this.groundC = null;
    this.vx = hx0 * v.speed; this.vz = hz0 * v.speed; this.vy = 0;
    this.vaultCool = 0; this.lastVaultT = this.time;
    this.emit({ t: 'vault', kind, fast });
  }

  private updateVault(dt: number) {
    const v = this.vault;
    v.t += dt;
    const u = Math.min(1, v.t / v.dur);
    // re-aim slightly with input, keep speed
    this.hits.length = 0;
    this.vx = v.dx * v.speed; this.vz = v.dz * v.speed;
    this.moveH(this.vx * dt, this.vz * dt, v.c);
    if (this.hits.length) {
      // ran into something else mid-vault: chain into another vault if possible
      let best: Hit | null = null;
      for (const h of this.hits) if (!best || h.impact > best.impact) best = h;
      this.state = 'air'; this.vy = 0; this.vaultCool = 0;
      if (best && this.canVault(best, v.speed, v.dx, v.dz)) { this.startVault(best, v.speed, v.dx, v.dz, v.kind); return; }
      this.vaultCool = 0;
      this.processHitsSimple();
      return;
    }
    const e = 1 - Math.pow(1 - Math.min(1, u / 0.6), 3);
    this.y = v.startY + (v.topY - v.startY) * e + Math.sin(Math.PI * u) * 0.1;
    if (u >= 1) {
      this.y = Math.max(this.y, v.topY);
      this.state = 'air';
      this.vy = 0;
      this.vaultCool = 0;
      this.wallJumps = 0;
      this.resolveVertical(0.0001);
      if (this.grounded) { this.state = 'ground'; this.safeY = this.y; }
    }
  }

  private processHitsSimple() {
    let best: Hit | null = null;
    for (const h of this.hits) if (!best || h.impact > best.impact) best = h;
    if (best && best.impact > 3.5) {
      this.scaleSpeed(0.6);
      this.emit({ t: 'hit', impact: best.impact });
    }
  }

  private tryMantleAssist() {
    // manual vault key pressed in the air next to an obstacle: handled via vaultIntent in canVault on next hit
  }

  private findSupport(oldY: number, snap: number, tol: number): Collider | null {
    const r = C.R;
    const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
    const lo = this.y - snap;
    const hi = Math.max(this.y + tol, oldY + 0.001);
    let best = -Infinity;
    let bc: Collider | null = null;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[i];
      if (c === this.ignore) continue;
      const top = c.ramp ? topUnder(c, this.x, this.z, r) : c.maxY;
      if (top > hi || top < lo - EPS) continue;
      if (c.minY > top) continue;
      if (top > best) { best = top; bc = c; }
    }
    if (bc) this.supportTop = best;
    return bc;
  }
  private supportTop = 0;

  private resolveVertical(dt: number) {
    const oldY = this.y;
    const wasGrounded = this.grounded;
    const dy = this.vy * dt;
    this.y += dy;
    const r = C.R;
    if (dy > 0) {
      const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
      const head = this.y + this.height;
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        if (c.ramp) continue;
        if (c.minY < head && c.minY >= oldY + this.height - 0.02) {
          this.y = c.minY - this.height - EPS;
          this.vy = Math.min(0, this.vy);
          break;
        }
      }
    }
    this.grounded = false;
    if (this.vy <= 0) {
      const snap = wasGrounded ? C.SNAP : 0.001;
      const c = this.findSupport(oldY, snap, wasGrounded ? C.STEP : C.STEP_AIR);
      if (c) {
        this.y = this.supportTop;
        this.vy = 0;
        this.grounded = true;
        this.groundC = c;
        this.groundSurface = c.surface;
        if (c.ramp) {
          const rp = c.ramp;
          const len = rp.ax === 2 ? c.maxZ - c.minZ : c.maxX - c.minX;
          const slope = (rp.y1 - rp.y0) / len; // height change per metre towards the far (y1) end
          const s = hyp(this.vx, this.vz);
          const vAx = rp.ax === 2 ? this.vz : this.vx;
          const toward = rp.hi ? -vAx : vAx; // velocity component heading to the y1 end
          this.slopeAlong = s > 0.1 ? slope * (toward / s) : 0;
        } else this.slopeAlong = 0;
      }
    }
    if (!this.grounded) { this.groundC = null; this.slopeAlong = this.slopeAlong; }
  }

  private depenetrate() {
    if (this.state === 'vault' || this.state === 'grind') return;
    const r = C.R;
    for (let iter = 0; iter < 2; iter++) {
      const cs = this.world.query(this.x - r, this.x + r, this.z - r, this.z + r, this.cand);
      let moved = false;
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        if (!this.blocks(c, this.x, this.z)) continue;
        const top = c.ramp ? topUnder(c, this.x, this.z, r) : c.maxY;
        // penetration depths on each axis
        const pxp = this.x + r - c.minX, pxn = c.maxX - (this.x - r);
        const pzp = this.z + r - c.minZ, pzn = c.maxZ - (this.z - r);
        const py = top - this.y;
        const m = Math.min(pxp, pxn, pzp, pzn, py);
        if (m === py) { this.y = top; if (this.vy < 0) this.vy = 0; }
        else if (m === pxp) this.x = c.minX - r - EPS;
        else if (m === pxn) this.x = c.maxX + r + EPS;
        else if (m === pzp) this.z = c.minZ - r - EPS;
        else this.z = c.maxZ + r + EPS;
        moved = true;
      }
      if (!moved) break;
    }
  }

  // -------------------------------------------------------------- wall run
  private probeWalls(runOnly: boolean, reachOverride?: number): WallHit[] {
    const out = this.wallHits;
    out.length = 0;
    const r = C.R, reach = reachOverride ?? C.WALL_REACH;
    for (let d = 0; d < 4; d++) {
      const dx = d === 0 ? 1 : d === 1 ? -1 : 0;
      const dz = d === 2 ? 1 : d === 3 ? -1 : 0;
      const minX = this.x - r - (dx < 0 ? reach : 0), maxX = this.x + r + (dx > 0 ? reach : 0);
      const minZ = this.z - r - (dz < 0 ? reach : 0), maxZ = this.z + r + (dz > 0 ? reach : 0);
      const cs = this.world.query(minX, maxX, minZ, maxZ, this.cand);
      let bestGap = Infinity;
      let bc: Collider | null = null;
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i];
        if (c.ramp || (runOnly && !c.wallRun)) continue;
        if (c.maxY < this.y + 1.2 || c.minY > this.y + 0.5) continue;
        let gap: number;
        if (dx > 0) gap = c.minX - (this.x + r);
        else if (dx < 0) gap = (this.x - r) - c.maxX;
        else if (dz > 0) gap = c.minZ - (this.z + r);
        else gap = (this.z - r) - c.maxZ;
        if (gap < -0.05 || gap > reach) continue;
        if (gap < bestGap) { bestGap = gap; bc = c; }
      }
      if (bc) out.push({ c: bc, nx: -dx, nz: -dz, gap: Math.max(0, bestGap) });
    }
    return out;
  }

  private bestWall(runOnly: boolean): WallHit | null {
    const hits = this.probeWalls(runOnly);
    let best: WallHit | null = null;
    for (const h of hits) {
      if (h.c === this.lastWallC && this.time - this.lastWallT < 0.28) continue;
      if (!best || h.gap < best.gap) best = h;
    }
    return best;
  }

  private tryWallRun() {
    if (this.wallCool > 0 || this.input.moveZ < 0.1 && !this.hasInput) return;
    const s = hyp(this.vx, this.vz);
    if (s < C.WALL_MIN || this.vy > 9) return;
    const hits = this.probeWalls(true, C.WALL_ASSIST);
    let best: WallHit | null = null;
    let bestAlign = 0.72;
    let btx = 0, btz = 0;
    for (const h of hits) {
      if (h.c === this.lastWallC && this.time - this.lastWallT < 0.5) continue;
      let tx = -h.nz, tz = h.nx;
      if (tx * this.vx + tz * this.vz < 0) { tx = -tx; tz = -tz; }
      const align = (tx * this.vx + tz * this.vz) / s;
      // a wall that is not right next to us has to be run almost parallel to it
      if (align < bestAlign || (h.gap > C.WALL_REACH && align < 0.85)) continue;
      // moving away from the wall quickly: skip
      if ((this.vx * h.nx + this.vz * h.nz) > 3.5) continue;
      bestAlign = align; best = h; btx = tx; btz = tz;
    }
    if (!best) return;
    const w = this.wall;
    w.c = best.c; w.nx = best.nx; w.nz = best.nz; w.tx = btx; w.tz = btz; w.t = 0; w.lost = 0;
    const rx = -btz, rz = btx;
    w.side = (-best.nx * rx + -best.nz * rz) > 0 ? 1 : -1;
    this.state = 'wallrun';
    this.vx = btx * s; this.vz = btz * s;
    if (this.vy < -2) this.vy = -2;
    if (this.sliding) this.endSlide();
    this.addSpeed(0.4);
    this.emit({ t: 'wallrunStart', side: w.side });
  }

  private endWallRun() {
    this.state = 'air';
    this.wallCool = 0.2;
    this.lastWallC = this.wall.c;
    this.lastWallT = this.time;
    this.emit({ t: 'wallrunEnd' });
  }

  private updateWallRun(dt: number) {
    const w = this.wall;
    const inp = this.input;
    w.t += dt;
    let s = hyp(this.vx, this.vz);

    const hits = this.probeWalls(true, C.WALL_ASSIST);
    let cur: WallHit | null = null;
    for (const h of hits) if (h.c === w.c) cur = h;
    if (cur) { w.lost = 0; w.nx = cur.nx; w.nz = cur.nz; } else w.lost += dt;

    if (this.jbuf > 0 || inp.jumpPressed) { this.wallJump(w.nx, w.nz, w.c!); return; }
    if (w.lost > 0.1 || s < C.WALL_KEEP || w.t > C.WALL_MAX_T || inp.slideHeld || (inp.moveZ < 0.05 && !this.hasInput)) {
      this.endWallRun();
      return;
    }

    s = Math.max(C.WALL_KEEP, s - 0.45 * dt);
    this.vx = w.tx * s; this.vz = w.tz * s;
    this.vy = damp(this.vy, w.t < 0.35 ? 1.6 : -1.5, 6, dt);

    // stick to the wall
    if (cur && cur.gap > 0.02) {
      const pull = Math.min(cur.gap, clamp(cur.gap * 9, 5, 12) * dt);
      this.x -= w.nx * pull; this.z -= w.nz * pull;
    }

    this.hits.length = 0;
    this.moveH(this.vx * dt, this.vz * dt, null);
    if (this.hits.length) {
      // end of wall / obstacle ahead
      this.processHitsSimple();
      this.endWallRun();
    }
    const oldY = this.y;
    this.resolveVertical(dt);
    if (this.grounded && this.state === 'wallrun') {
      this.state = 'ground';
      this.emit({ t: 'wallrunEnd' });
      this.lastWallC = w.c; this.lastWallT = this.time;
      this.onLand(0);
    }
    void oldY;
    if (this.state === 'wallrun') this.safeY = Math.max(this.safeY, this.y - 2);
  }

  private wallJump(nx: number, nz: number, c: Collider) {
    const wasRunning = this.state === 'wallrun';
    const s = hyp(this.vx, this.vz);
    // keep tangential component, cancel into-wall component, add push-off
    const into = this.vx * nx + this.vz * nz; // negative when moving into the wall
    let tvx = this.vx - into * nx;
    let tvz = this.vz - into * nz;
    const ts = hyp(tvx, tvz);
    const keep = Math.max(ts, s * 0.55);
    if (ts > 0.01) { tvx = (tvx / ts) * keep; tvz = (tvz / ts) * keep; }
    this.vx = tvx + nx * C.WJ_PUSH;
    this.vz = tvz + nz * C.WJ_PUSH;
    this.vy = C.WJ_UP;
    this.state = 'air';
    this.grounded = false;
    this.groundC = null;
    this.jbuf = 0;
    this.coyote = 0;
    this.wallCool = 0.25;
    this.lastWallC = c;
    this.lastWallT = this.time;
    this.wallJumps++;
    this.airTime = 0;
    this.addSpeed(0.7);
    if (wasRunning) this.emit({ t: 'wallrunEnd' });
    this.emit({ t: 'wallJump', chained: this.wallJumps });
  }

  // ----------------------------------------------------------------- grind
  private tryGrind() {
    if (this.grindCool > 0) return;
    const s = hyp(this.vx, this.vz);
    if (s < 3.5 || this.vy > 4) return;
    let found: Rail | null = null;
    let fp = 0, fdir = 1, best = Infinity;
    this.world.forRails(this.x, this.z, 40, (rl) => {
      if (rl === this.lastRail && this.grindCool > 0) return;
      const ex = this.x - rl.ax, ey = this.y - rl.ay, ez = this.z - rl.az;
      let p = ex * rl.dx + ey * rl.dy + ez * rl.dz;
      if (p < -0.3 || p > rl.len + 0.3) return;
      p = clamp(p, 0, rl.len);
      const cx = rl.ax + rl.dx * p, cy = rl.ay + rl.dy * p, cz = rl.az + rl.dz * p;
      const dh = hyp(this.x - cx, this.z - cz);
      const dv = this.y - cy;
      if (dh > C.RAIL_REACH || dv < -0.35 || dv > 0.55) return;
      const along = this.vx * rl.dx + this.vz * rl.dz;
      const hd = hyp(rl.dx, rl.dz) || 1;
      if (Math.abs(along) / (s * hd) < 0.3) return;
      const score = dh + Math.abs(dv) * 0.5;
      if (score < best) { best = score; found = rl; fp = p; fdir = along >= 0 ? 1 : -1; }
    });
    if (!found) return;
    const g = this.grind;
    g.rail = found; g.p = fp; g.dir = fdir; g.speed = Math.max(s * 0.98, 4.5); g.t = 0;
    this.state = 'grind';
    this.grounded = false;
    this.groundC = null;
    this.vy = 0;
    if (this.sliding) this.endSlide();
    this.lastRail = found;
    this.wallJumps = 0;
    this.emit({ t: 'grindStart' });
  }

  private updateGrind(dt: number) {
    const g = this.grind;
    const rl = g.rail!;
    const inp = this.input;
    g.t += dt;
    const slope = rl.dy * g.dir; // negative = downhill
    g.speed += (-slope * 16) * dt;
    const cap = sprintCap(this.flow) + 1;
    if (g.speed < cap) g.speed += C.RAIL_ACCEL * dt;
    else g.speed -= 0.5 * dt;
    g.speed = clamp(g.speed, 3.5, C.HARD_MAX);
    g.p += g.dir * g.speed * dt;

    if (this.jbuf > 0 || inp.jumpPressed) { this.leaveRail(true); return; }
    if (inp.slideHeld && g.t > 0.3) { this.leaveRail(false); return; }
    if (g.p <= 0 || g.p >= rl.len) {
      g.p = clamp(g.p, 0, rl.len);
      this.leaveRail(false);
      return;
    }
    this.x = rl.ax + rl.dx * g.p;
    this.y = rl.ay + rl.dy * g.p;
    this.z = rl.az + rl.dz * g.p;
    this.vx = rl.dx * g.dir * g.speed;
    this.vz = rl.dz * g.dir * g.speed;
    this.safeY = this.y;
  }

  private leaveRail(jumped: boolean) {
    const g = this.grind;
    const rl = g.rail!;
    this.vx = rl.dx * g.dir * g.speed;
    this.vz = rl.dz * g.dir * g.speed;
    this.vy = rl.dy * g.dir * g.speed;
    if (jumped) {
      this.vy = Math.max(this.vy, 0) + C.RAIL_JUMP;
      this.addSpeed(0.6);
    }
    this.state = 'air';
    this.grindCool = jumped ? 0.35 : 0.5;
    this.lastRail = rl;
    this.jbuf = 0;
    this.airTime = 0;
    this.emit({ t: 'grindEnd', jumped });
  }

  // ------------------------------------------------------------------ pads
  private checkPads() {
    const r = C.R;
    this.world.forPads(this.x, this.z, (p) => {
      if (this.padCool > 0) return;
      if (this.x + r > p.minX && this.x - r < p.maxX && this.z + r > p.minZ && this.z - r < p.maxZ && Math.abs(this.y - p.y) < 1.6) {
        this.padCool = 1.2;
        const before = hyp(this.vx, this.vz);
        this.addSpeed(p.boost);
        const after = hyp(this.vx, this.vz);
        this.emit({ t: 'boost', amount: after - before });
      }
    });
  }
}
