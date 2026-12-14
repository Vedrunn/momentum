import type { PlayerInput, Player } from './player';
import { type Located, type World } from './world';
import type { RouteHint } from './types';
import { clamp } from './math';

function jumpDistance(v: number, hold: number, dy: number): number {
  let y = 0, vy = 10.4 + clamp(v - 8, 0, 16) * 0.05, z = 0, t = 0;
  const dt = 1 / 120;
  while (t < 2.5) {
    let g = 30;
    if (vy > 0) { if (t >= hold) g *= 2.5; } else g *= 1.12;
    vy -= g * dt; y += vy * dt; z += v * dt; t += dt;
    if (vy < 0 && y <= dy) return z;
  }
  return z;
}

function planHold(v: number, dist: number, dy: number): number {
  let best = 0.7, bd = 1e9;
  for (let h = 0; h <= 0.71; h += 0.025) {
    const e = Math.abs(jumpDistance(v, h, dy) - dist);
    if (e < bd) { bd = e; best = h; }
  }
  return best;
}

/**
 * Simple route-following bot used for automated feasibility tests and the in-game autopilot.
 * It works in the frame of the leg it is on (so corners are just a change of frame) and
 * carves corners with pure pursuit towards the exit lane.
 */
export class Bot {
  private done = new Set<RouteHint>();
  private jumpHold = 0;
  private slideOn = false;
  private slideHold = 0;
  private wallSide = 0;
  private landL = 0;
  private landLeg = -1;
  private landUntilS = -1e9;
  private wallUntilS = -Infinity;
  private corner: RouteHint | null = null;
  private cornerFrame = { ca: 1, sa: 0, ox: 0, oz: 0, sOrigin: 0 };
  private loc: Located = { seg: null, s: 0 };
  private lastLeg = 0;
  skill = { lead: 0.0, sprint: true };

  update(dt: number, p: Player, world: World): PlayerInput {
    const inp: PlayerInput = { moveX: 0, moveZ: 1, yaw: 0, jumpHeld: false, jumpPressed: false, sprint: true, slideHeld: false, slidePressed: false, vaultPressed: false };
    const loc = world.locate(p.x, p.z, this.loc);
    const seg = loc.seg;
    const ps = loc.s;
    let ca = 1, sa = 0, ox = 0, oz = 0, leg = this.lastLeg;
    if (seg) { ca = seg.ca; sa = seg.sa; ox = seg.ox; oz = seg.oz; leg = seg.leg; this.lastLeg = leg; }
    // player position and lateral velocity in the leg frame
    const lx = (p.x - ox) * ca - (p.z - oz) * sa;
    const vl = p.vx * ca - p.vz * sa;
    let yaw = Math.atan2(sa, ca);

    // gather nearby hints (ascending along the path)
    const hints: RouteHint[] = [];
    for (const s of world.segments) {
      if (s.sEnd < ps - 60 || s.sStart > ps + 60) continue;
      for (const h of s.hints) hints.push(h);
    }
    hints.sort((a, b) => a.s - b.s);
    const speed = Math.hypot(p.vx, p.vz);

    // lateral target: nearest upcoming hint of this leg
    let target = lx;
    for (const h of hints) {
      if (h.s < ps + 1.0) continue;
      if (h.leg === leg) target = h.l;
      break;
    }
    if (!p.grounded && p.state === 'air' && ps < this.landUntilS && this.landLeg === leg) target = this.landL;

    const lead = speed * 0.045 + this.skill.lead;
    for (let i = 0; i < hints.length; i++) {
      const h = hints[i];
      if (this.done.has(h)) continue;
      if (h.action === 'jump' && ps >= h.s - lead && ps < h.s + 3 && (p.grounded || p.state === 'ground')) {
        inp.jumpPressed = true; this.jumpHold = 0.7; this.done.add(h);
        // plan the hold time so the jump lands on the next platform
        for (let k = i + 1; k < hints.length; k++) {
          const n = hints[k];
          if (n.action === 'jump' && n.hop) { // moving stones: hop onto the next one and land near its middle
            const dist = Math.max(1, n.s - ps - n.hop * 0.5);
            this.jumpHold = planHold(speed, dist, n.y - p.y);
            this.landL = n.l; this.landLeg = n.leg; this.landUntilS = n.s;
            break;
          }
          if (n.action === 'run' || n.action === 'grind') {
            const dist = Math.max(1, (n.s - ps) + 0.2 + (n.len ? Math.min(n.len * 0.4, 2.8) : 0));
            this.jumpHold = n.action === 'grind' ? 0.7 : planHold(speed, dist, n.y - p.y);
            this.landL = n.l; this.landLeg = n.leg; this.landUntilS = n.s;
            break;
          }
        }
      } else if (h.action === 'wallrun' && ps >= h.s - lead && ps < h.s + 3 && p.grounded) {
        inp.jumpPressed = true; this.jumpHold = 0.5; this.done.add(h);
        this.wallSide = h.side ?? 0; this.wallUntilS = h.untilS ?? (ps + 25);
      } else if (h.action === 'slide' && ps >= h.s && ps < (h.untilS ?? h.s + 8) && p.grounded) {
        if (!this.slideOn) { inp.slidePressed = true; this.slideOn = true; }
        this.slideHold = 0.25;
      } else if (h.action === 'turn' && !this.corner && ps >= h.s - 1) {
        this.corner = h; this.done.add(h);
        if (seg) this.cornerFrame = { ca, sa, ox, oz, sOrigin: seg.sOrigin };
      }
    }
    if (this.slideHold > 0) { inp.slideHeld = true; this.slideHold -= dt; } else this.slideOn = false;
    if (this.jumpHold > 0) { inp.jumpHeld = true; this.jumpHold -= dt; }

    // steering
    const err = target - lx;
    const vxDes = clamp(err * 1.0, -3.5, 3.5);
    inp.moveX = clamp((vxDes - vl) * 0.5, -1, 1);
    if (Math.abs(err) < 0.15 && Math.abs(vl) < 0.5) inp.moveX = 0;
    // kick off the wall just before it ends so the player clears the landing ledge
    if (p.state === 'wallrun' && ps >= this.wallUntilS - 4.5) inp.jumpPressed = true;
    if (p.state === 'wallrun' || (this.wallSide !== 0 && ps < this.wallUntilS && !p.grounded)) {
      inp.moveX = this.wallSide * 0.7;
    }
    if (p.grounded && ps >= this.wallUntilS) this.wallSide = 0;
    if (p.state === 'grind') inp.moveX = 0;

    // corner: pursue a point a short way ahead on the ideal arc through the plaza
    const k = this.corner;
    if (k) {
      const along = (p.x - k.ex!) * k.nfx! + (p.z - k.ez!) * k.nfz!;
      if (along > 3) this.corner = null;
      else {
        const f = this.cornerFrame, R = k.rad!, side = k.side!;
        const zP = f.sOrigin - k.s, x0 = k.l, cxA = x0 + side * R;
        const clx = (p.x - f.ox) * f.ca - (p.z - f.oz) * f.sa;
        const clz = (p.x - f.ox) * f.sa + (p.z - f.oz) * f.ca;
        const phi = Math.atan2(-(clz - zP), (clx - cxA) * -side);
        const pa = Math.max(0, phi) + 9 / R;
        let alx: number, alz: number;
        if (pa <= Math.PI / 2) { alx = cxA - side * R * Math.cos(pa); alz = zP - R * Math.sin(pa); }
        else { alx = cxA + side * R * (pa - Math.PI / 2); alz = zP - R; }
        const aX = f.ox + alx * f.ca + alz * f.sa, aZ = f.oz - alx * f.sa + alz * f.ca;
        yaw = Math.atan2(-(aX - p.x), -(aZ - p.z));
        inp.moveX = 0;
      }
    }
    inp.yaw = yaw;
    return inp;
  }
}
