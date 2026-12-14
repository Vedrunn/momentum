import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player } from '../src/sim/player';
import { Flow } from '../src/sim/flow';
import { Bot } from '../src/sim/bot';
const gen = new Generator(7919, 0); const world = new World(); const p = new Player(); const flow = new Flow(); const bot = new Bot();
let got = 0; const first: number[] = [];
p.emit = (e) => { if (e.t === 'pickup') { got++; first.push(Math.round(p.z)); } flow.event(e); };
for (let i = 0; i < 3; i++) world.add(gen.next());
p.reset(gen.spawn.x, gen.spawn.y, gen.spawn.z);
const loc: Located = { seg: null, s: 5 }; let maxS = 5, t = 0;
let listed = 0;
while (maxS < 1500 && p.state !== 'dead' && t < 300) {
  world.locate(p.x, p.z, loc); if (loc.seg) maxS = Math.max(maxS, loc.s);
  while (gen.pathEnd < maxS + 300) { gen.speedEst = Math.max(10, p.speed); gen.perf = flow.value / 100; const s = gen.next(); world.add(s); for (const k of s.pickups) if (listed++ < 6) console.log('pickup', k.kind, k.x.toFixed(1), k.y.toFixed(1), k.z.toFixed(1)); }
  while (world.segments.length > 3 && world.segments[0].sEnd < maxS - 120) world.removeSegment(world.segments[0]);
  world.updateMovers(t, p.x, p.z); p.step(1 / 120, bot.update(1 / 120, p, world), world); flow.update(1 / 120, p); t += 1 / 120;
}
console.log('collected', got, 'at z', first.join(','), 'dist', maxS.toFixed(0), p.state);
