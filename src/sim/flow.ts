import { clamp } from './math';
import { sprintCap } from './constants';
import type { Player, PlayerEvent } from './player';

export interface ActionInfo {
  name: string;
  label: string;
  points: number;
  mult: number;
  chain: number;
}

export const FLOW_TIERS = ['COLD', 'WARM', 'FLOWING', 'BLAZING', 'TRANSCENDENT'];

/** Flow meter, chain/multiplier and scoring. Pure logic, driven by player events. */
export class Flow {
  value = 0; // 0..100
  chain = 0;
  mult = 1;
  maxMult = 1;
  timer = 0;
  last = '';
  score = 0;
  actions = 0;
  maxSpeed = 0;
  distance = 0;
  lostAt = -9;
  onAction: (a: ActionInfo) => void = () => {};
  onLost: (why: string) => void = () => {};

  reset() {
    this.value = 0; this.chain = 0; this.mult = 1; this.maxMult = 1; this.timer = 0; this.last = '';
    this.score = 0; this.actions = 0; this.maxSpeed = 0; this.distance = 0;
  }

  get tier(): number {
    return this.value < 20 ? 0 : this.value < 40 ? 1 : this.value < 65 ? 2 : this.value < 88 ? 3 : 4;
  }

  private act(name: string, label: string, pts: number, flow: number) {
    let v = pts;
    if (name === this.last) v *= 0.5;
    else if (this.last) v *= 1.3;
    this.last = name;
    this.chain += v;
    this.mult = Math.min(15, 1 + Math.floor(this.chain / 2));
    if (this.mult > this.maxMult) this.maxMult = this.mult;
    this.timer = 3.4;
    this.value = clamp(this.value + flow, 0, 100);
    const points = Math.round(30 * pts * this.mult);
    this.score += points;
    this.actions++;
    this.onAction({ name, label, points, mult: this.mult, chain: this.chain });
  }

  /** Completed a corner: reward carrying speed through it. */
  carve(speed: number) {
    this.act('carve', speed > 20 ? 'FAST CARVE' : 'CARVE', clamp(0.7 + (speed - 10) / 14, 0.7, 1.8), 5 + clamp((speed - 10) * 0.45, 0, 7));
  }

  /** Slipped past an action-event hazard (bolt, barrel, strike, shock floor). */
  dodge(close: boolean) {
    this.act('dodge', close ? 'CLOSE CALL' : 'DODGE', close ? 1.4 : 0.9, close ? 9 : 5);
  }

  lose(why: string, amount = 38) {
    const had = this.chain > 1.5 || this.value > 25;
    this.value = Math.max(0, this.value - amount);
    this.chain = 0; this.mult = 1; this.last = ''; this.timer = 0;
    this.lostAt = performance.now();
    if (had) this.onLost(why);
  }

  event(e: PlayerEvent) {
    switch (e.t) {
      case 'land':
        if (e.quality === 'perfect') this.act('hop', 'PERFECT HOP', 0.9, 6);
        else if (e.quality === 'roll') this.act('roll', 'ROLL LANDING', 1.3, 9);
        else if (e.quality === 'hard') this.lose('HARD LANDING', 30);
        break;
      case 'slideStart': this.act('slide', e.landing ? 'SLIDE BOOST' : 'SLIDE', e.landing ? 1.4 : 0.9, e.landing ? 8 : 4); break;
      case 'wallrunStart': this.act('wallrun', 'WALL RUN', 2, 10); break;
      case 'wallJump': this.act('walljump', 'WALL JUMP', 2, 9); break;
      case 'vault': this.act(e.kind, e.kind === 'vault' ? (e.fast ? 'SPEED VAULT' : 'VAULT') : 'MANTLE', e.kind === 'vault' ? 1.3 : 0.6, 7); break;
      case 'grindStart': this.act('grind', 'RAIL GRIND', 2, 10); break;
      case 'smash': this.act('smash', 'SMASH', 1.5, 8); break;
      case 'boost': this.act('boost', 'BOOST', 0.5, 4); break;
      case 'pickup': this.act('pickup', 'POWERUP', 0.6, 5); break;
      case 'hit': if (e.impact > 6) this.lose('IMPACT', e.impact * 2.5); break;
      case 'stumble': this.lose('STUMBLE', 20); break;
      default: break;
    }
  }

  update(dt: number, p: Player) {
    const s = p.speed;
    if (s > this.maxSpeed) this.maxSpeed = s;
    // chain timer: runs mostly while grounded, pauses on wall/rail
    const k = p.state === 'wallrun' || p.state === 'grind' ? 0 : p.grounded ? 1 : 0.35;
    if (this.chain > 0) {
      this.timer -= dt * k;
      if (this.timer <= 0) { this.chain = 0; this.mult = 1; this.last = ''; }
    }
    if (p.state === 'wallrun' || p.state === 'grind') {
      this.value = clamp(this.value + 9 * dt, 0, 100);
      this.score += s * dt * this.mult * 0.6;
    } else {
      const slow = s < sprintCap(this.value / 100) * 0.65;
      const rate = s < 4 ? 18 : p.grounded ? (slow ? 8 : 3.6) : 1.1;
      this.value = clamp(this.value - rate * dt, 0, 100);
    }
    this.score += s * dt * this.mult * 0.35;
    p.flow = this.value / 100;
  }
}
