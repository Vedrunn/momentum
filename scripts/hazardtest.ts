import { Generator } from '../src/sim/generator';
import { World } from '../src/sim/world';
import { Player, type PlayerInput } from '../src/sim/player';
import { HazardDirector, clearAhead, floorAt, type HazardEvent, type Threat } from '../src/sim/hazards';

const DT = 1 / 120;
// a long stretch without obstacles to stage the tests on
let world!: World;
let spot: { h: any; seg: any } | null = null;
for (let sd = 1; sd < 40 && !spot; sd++) {
  const gen = new Generator(sd * 7919, sd % 8); gen.pickups = false;
  const w = new World();
  while (gen.pathEnd < 1700) { gen.speedEst = 16; w.add(gen.next()); }
  for (const seg of w.segments) for (const h of seg.hints) {
    if (spot || h.action !== 'run' || h.s < 300 || h.s > 1400 || clearAhead(w, h.s) < 70) continue;
    // flat, wide floor for the whole run-up
    let flat = true; const buf: any[] = []; let prev = h.y;
    for (let d = 0; d <= 62 && flat; d += 6) for (const k of [-1.2, 0, 1.2]) { const y = floorAt(w, h.x + seg.fx * d + -seg.fz * k, h.z + seg.fz * d + seg.fx * k, prev, buf, 1.2, 1.2); if (Number.isNaN(y)) flat = false; else if (k === 0) prev = y; }
    if (flat) { spot = { h, seg }; world = w; }
  }
}
if (!spot) throw new Error('no clear stretch found');
console.log('staging at path s =', spot.h.s.toFixed(0), 'clear ahead', clearAhead(world, spot.h.s).toFixed(0), 'm');

type Act = 'none' | 'jump' | 'slide' | 'left' | 'right';
function run(kind: 'volley' | 'strike' | 'barrel' | 'shock', opts: { high?: boolean; act: Act; seconds?: number; dist?: number }) {
  const { h, seg } = spot!;
  const p = new Player();
  const fx = seg.fx, fz = seg.fz, yaw = Math.atan2(-fx, -fz);
  p.reset(h.x - fx * 4, h.y, h.z - fz * 4);
  p.vx = fx * 16; p.vz = fz * 16;
  const ev: HazardEvent[] = [];
  const hits: string[] = [];
  p.emit = (e) => { if (e.t === 'hit') hits.push('hit'); };
  for (let i = 0; i < 60; i++) p.step(DT, mk(yaw, {}), world); // settle onto the floor
  const d = new HazardDirector(5); d.enabled = false; d.reset(5);
  d.onEvent = (e) => ev.push(e);
  const dist = opts.dist ?? 800;
  d.step(DT, p, world, { dist, clear: 200, fx: seg.fx, fz: seg.fz }); // learns the floor height under the player
  const priv = d as any;
  const spawned = kind === 'volley' ? priv.spawnVolley(p, dist) : kind === 'strike' ? priv.spawnStrike(p, world, dist) : kind === 'barrel' ? priv.spawnBarrel(p, world, dist) : priv.spawnShock(p, world, dist);
  if (!spawned) return { spawned: false, hit: false, dodge: false, close: false };
  if (kind === 'volley') for (const h of d.hazards) if (h.kind === 'volley') for (const b of h.bolts) b.high = !!opts.high;
  if (kind === 'volley') for (const h of d.hazards) if (h.kind === 'volley') h.bolts.length = 1; // one bolt is enough for the test
  let t = 0, jumpAt = -1, slideUntil = -1;
  const th: Threat[] = [];
  const total = (opts.seconds ?? 3.6) / DT;
  for (let i = 0; i < total; i++) {
    const inp: Partial<PlayerInput> = {};
    d.threats(p, th);
    const near = th[0];
    if (opts.act === 'jump' && near && near.eta < (near.kind === 'shock' ? 0.18 : 0.3) && jumpAt < 0 && p.grounded) { inp.jumpPressed = true; jumpAt = t; }
    if (jumpAt >= 0 && t - jumpAt < 0.5) inp.jumpHeld = true;
    if (opts.act === 'slide' && near && near.eta < 0.32 && slideUntil < 0 && p.grounded) { inp.slidePressed = true; slideUntil = t + 0.6; }
    if (slideUntil > t) inp.slideHeld = true;
    if ((opts.act === 'left' || opts.act === 'right') && near && near.eta < 1.1) inp.moveX = opts.act === 'left' ? -1 : 1;
    p.step(DT, mk(yaw, inp), world);
    d.step(DT, p, world, { dist, clear: 200, fx: seg.fx, fz: seg.fz });
    t += DT;
  }
  return { spawned: true, hit: ev.some((e) => e.t === 'hit'), dodge: ev.some((e) => e.t === 'dodge'), close: ev.some((e) => e.t === 'dodge' && e.close) };
}
function mk(yaw: number, o: Partial<PlayerInput>): PlayerInput {
  return { moveX: 0, moveZ: 1, yaw, jumpHeld: false, jumpPressed: false, sprint: true, slideHeld: false, slidePressed: false, vaultPressed: false, ...o };
}
let fails = 0;
const check = (name: string, ok: boolean, info: unknown) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + '  ' + JSON.stringify(info)); if (!ok) fails++; };

let r = run('volley', { high: false, act: 'none' });         check('low bolt hits a runner who does nothing', r.hit, r);
r = run('volley', { high: false, act: 'jump' });             check('jumping clears a low bolt', r.spawned && !r.hit && r.dodge, r);
r = run('volley', { high: false, act: 'slide' });            check('sliding does NOT clear a low bolt', r.hit, r);
r = run('volley', { high: true, act: 'none' });              check('high bolt hits a standing runner', r.hit, r);
r = run('volley', { high: true, act: 'slide' });             check('sliding clears a high bolt', r.spawned && !r.hit && r.dodge, r);
r = run('barrel', { act: 'none' });                          check('barrel hits a runner who does nothing', r.hit, r);
r = run('barrel', { act: 'jump' });                          check('jumping clears a barrel', r.spawned && !r.hit && r.dodge, r);
r = run('strike', { act: 'none' });                          check('strike blast catches a runner who ignores it', r.spawned && (r.hit || r.dodge), r);
const sl = run('strike', { act: 'left' }), sr = run('strike', { act: 'right' });
check('a strike can be dodged by strafing (one of the two sides is safe)', sl.spawned && (!sl.hit || !sr.hit), { left: sl, right: sr });
r = run('shock', { act: 'none' });                           check('shock floor hurts a runner who stays on the ground', r.hit, r);
r = run('shock', { act: 'jump', dist: 800 });                check('jumping over the shock floor is safe', r.spawned && !r.hit, r);
console.log(fails ? `\n${fails} FAILED` : '\nall hazard checks passed');
process.exit(fails ? 1 : 0);
