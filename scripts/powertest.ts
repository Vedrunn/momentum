import { Generator } from '../src/sim/generator';
import { World } from '../src/sim/world';
import { Player, type PlayerInput, type PlayerEvent } from '../src/sim/player';
import type { PowerKind } from '../src/sim/powers';

const DT = 1 / 120;
function setup(seed = 5) {
  const gen = new Generator(seed, 0);
  const world = new World();
  for (let i = 0; i < 5; i++) world.add(gen.next());
  const p = new Player();
  const events: PlayerEvent[] = [];
  p.emit = (e) => { if (e.t !== 'step') events.push(e); };
  p.reset(gen.spawn.x, gen.spawn.y, gen.spawn.z);
  return { gen, world, p, events };
}
const inp = (o: Partial<PlayerInput> = {}): PlayerInput => ({ moveX: 0, moveZ: 1, yaw: 0, jumpHeld: false, jumpPressed: false, sprint: true, slideHeld: false, slidePressed: false, vaultPressed: false, ...o });
function run(p: Player, w: World, t: number, f: (i: number) => Partial<PlayerInput>) {
  let t0 = 0, maxY = -1e9, maxV = 0;
  for (let i = 0; i < t / DT && p.state !== 'dead'; i++) { w.updateMovers(t0, p.x, p.z); p.step(DT, inp(f(i)), w); t0 += DT; maxY = Math.max(maxY, p.y); maxV = Math.max(maxV, p.speed); }
  return { maxY, maxV };
}
let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!cond) fails++; };

// pickups exist in generated courses
{
  const gen = new Generator(11, 0);
  let n = 0; const kinds: Record<string, number> = {};
  for (let i = 0; i < 40; i++) { const s = gen.next(); for (const k of s.pickups) { n++; kinds[k.kind] = (kinds[k.kind] ?? 0) + 1; } }
  ok('pickups generated', n >= 12, `${n} in 40 segments ${JSON.stringify(kinds)}`);
}
// jetpack
{
  const { p, world } = setup();
  run(p, world, 2.5, () => ({}));
  const y0 = p.y;
  p.grant('jetpack');
  run(p, world, 0.02, () => ({ usePressed: true }));
  const r = run(p, world, 3, () => ({ jumpHeld: true }));
  ok('jetpack climbs', r.maxY - y0 > 12, `climbed ${(r.maxY - y0).toFixed(1)} m`);
  const r2 = run(p, world, 8, () => ({ jumpHeld: true }));
  ok('jetpack runs out of fuel', p.power === null, `power=${JSON.stringify(p.power)} state=${p.state}`);
  void r2;
}
// turbo
{
  const { p, world } = setup();
  run(p, world, 4, () => ({}));
  const base = p.speed;
  p.grant('turbo');
  const r = run(p, world, 3, (i) => ({ usePressed: i === 0 }));
  ok('turbo is faster', r.maxV > base + 5, `base ${base.toFixed(1)} -> ${r.maxV.toFixed(1)} m/s`);
}
// springs
{
  const a = setup(), b = setup();
  for (const s of [a, b]) run(s.p, s.world, 1.2, () => ({}));
  const yA = a.p.y, yB = b.p.y;
  const ra = run(a.p, a.world, 1.2, (i) => ({ jumpPressed: i === 0, jumpHeld: i < 40 }));
  b.p.grant('springs');
  run(b.p, b.world, 0.01, () => ({ usePressed: true }));
  const rb = run(b.p, b.world, 1.2, (i) => ({ jumpPressed: i === 0 || i === 45, jumpHeld: i < 90 }));
  ok('springs jump higher + double jump', rb.maxY - yB > (ra.maxY - yA) * 1.8, `normal ${(ra.maxY - yA).toFixed(2)} m, springs ${(rb.maxY - yB).toFixed(2)} m`);
}
// safety net
{
  const { p, world, events } = setup();
  run(p, world, 3, () => ({}));
  p.grant('net');
  p.y -= 500; // fall into the void
  run(p, world, 0.05, () => ({}));
  const saved = events.some((e) => e.t === 'netSave');
  ok('safety net saves a fall', saved && p.state !== 'dead' && p.held === null, `state=${p.state} y=${p.y.toFixed(1)}`);
  p.y -= 500;
  run(p, world, 0.05, () => ({}));
  ok('second fall is fatal', p.state === 'dead');
}
// pickup collection
{
  const gen = new Generator(11, 0);
  const world = new World();
  for (let i = 0; i < 6; i++) world.add(gen.next());
  const pk = world.segments.flatMap((s) => s.pickups)[0];
  const p = new Player();
  const evs: PlayerEvent[] = [];
  p.emit = (e) => evs.push(e);
  p.reset(pk.x, pk.y - 1.15, pk.z);
  p.step(DT, inp(), world);
  ok('pickup collected on touch', pk.taken && p.held === pk.kind && evs.some((e) => e.t === 'pickup'), `kind=${pk.kind}`);
}
console.log(fails ? `\n${fails} FAILED` : '\nall powerup checks passed');
process.exit(fails ? 1 : 0);
