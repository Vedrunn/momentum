import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player, type PlayerEvent } from '../src/sim/player';
import { Flow } from '../src/sim/flow';
import { Bot } from '../src/sim/bot';

// Wall-run diagnostics: runs the bot and logs how every wall-run starts and ends.
const seeds = Number(process.argv[2] ?? 8), dist = Number(process.argv[3] ?? 2500), first = Number(process.argv[4] ?? 1);
const DT = 1 / 120;
let total = 0;
const durs: number[] = [];
for (let s = first; s < first + seeds; s++) {
  const gen = new Generator(s * 7919, (s - 1) % 8); gen.pickups = false;
  const world = new World(), p = new Player(), flow = new Flow(), bot = new Bot();
  let t = 0, start = 0, startY = 0, startV = 0, startS = 0, heading = 0;
  const loc: Located = { seg: null, s: 5 };
  p.emit = (e: PlayerEvent) => {
    flow.event(e);
    if (e.t === 'wallrunStart') { start = t; startY = p.y; startV = p.speed; startS = loc.s; heading = p.heading; }
    if (e.t === 'wallrunEnd') {
      const d = t - start; durs.push(d); total++;
      const why = p.grounded ? 'ground' : `air vy=${p.vy.toFixed(1)}`;
      console.log(`seed ${s} s=${startS.toFixed(0)} hd=${heading.toFixed(2)} dur=${d.toFixed(2)}s v0=${startV.toFixed(1)} v1=${p.speed.toFixed(1)} dy=${(p.y - startY).toFixed(2)} side=${p.wall.side} ${why}`);
    }
  };
  for (let i = 0; i < 3; i++) world.add(gen.next());
  p.reset(gen.spawn.x, gen.spawn.y, gen.spawn.z);
  let maxS = 5;
  while (maxS < dist && p.state !== 'dead' && t < 600) {
    world.locate(p.x, p.z, loc); if (loc.seg) maxS = Math.max(maxS, loc.s);
    while (gen.pathEnd < maxS + 300) { gen.speedEst = Math.max(10, p.speed); gen.perf = flow.value / 100; world.add(gen.next()); }
    while (world.segments.length > 3 && world.segments[0].sEnd < maxS - 120) world.removeSegment(world.segments[0]);
    world.updateMovers(t, p.x, p.z); p.step(DT, bot.update(DT, p, world), world); flow.update(DT, p); t += DT;
  }
  if (p.state === 'dead') console.log(`seed ${s} DIED at s=${maxS.toFixed(0)}`);
}
durs.sort((a, b) => a - b);
console.log(`wall-runs: ${total}, duration min ${durs[0]?.toFixed(2)} median ${durs[durs.length >> 1]?.toFixed(2)} max ${durs[durs.length - 1]?.toFixed(2)}`);
