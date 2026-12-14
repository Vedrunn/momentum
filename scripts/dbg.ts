import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player } from '../src/sim/player';
import { Flow } from '../src/sim/flow';
import { Bot } from '../src/sim/bot';

// usage: tsx scripts/dbg.ts <seed> <theme> <maxDist> <tailLines>
const seed = Number(process.argv[2] ?? 7919 * 2), theme = Number(process.argv[3] ?? 1), maxDist = Number(process.argv[4] ?? 700), tail = Number(process.argv[5] ?? 60);
const DT = 1 / 120;
const gen = new Generator(seed, theme);
gen.pickups = false;
const world = new World();
const player = new Player();
const flow = new Flow();
const bot = new Bot();
const lines: string[] = [];
let t = 0;
player.emit = (e) => { if (e.t !== 'step') lines.push(`t=${t.toFixed(2)} EVENT ${JSON.stringify(e).slice(0, 150)}`); flow.event(e); };
for (let i = 0; i < 3; i++) world.add(gen.next());
player.reset(gen.spawn.x, gen.spawn.y, gen.spawn.z);
const loc: Located = { seg: null, s: 5 };
let maxS = 5, lastLog = 0, stuck = 0, lastX = 0, lastZ = 0;
while (maxS < maxDist && t < 600) {
  world.locate(player.x, player.z, loc);
  if (loc.seg) maxS = Math.max(maxS, loc.s);
  while (gen.pathEnd < maxS + 300) { gen.speedEst = Math.max(10, player.speed); gen.perf = flow.value / 100; world.add(gen.next()); }
  while (world.segments.length > 3 && world.segments[0].sEnd < maxS - 120) world.removeSegment(world.segments[0]);
  world.updateMovers(t, player.x, player.z);
  const inp = bot.update(DT, player, world);
  player.step(DT, inp, world);
  flow.update(DT, player);
  t += DT;
  if (t - lastLog > 0.12) { lastLog = t; lines.push(`t=${t.toFixed(2)} s=${loc.s.toFixed(0)} pos=(${player.x.toFixed(2)},${player.y.toFixed(2)},${player.z.toFixed(2)}) v=${player.speed.toFixed(1)} yaw=${inp.yaw.toFixed(2)} ${player.state}${player.sliding ? '/slide' : ''}`); }
  if (player.state === 'dead') break;
  if (Math.hypot(player.x - lastX, player.z - lastZ) < 0.001) { stuck += DT; if (stuck > 3) break; } else { stuck = 0; lastX = player.x; lastZ = player.z; }
}
console.log(lines.slice(-tail).join('\n'));
const out: any[] = [];
world.query(player.x - 6, player.x + 6, player.z - 8, player.z + 8, out);
for (const c of out) console.log('collider', c.id, `x[${c.minX.toFixed(2)},${c.maxX.toFixed(2)}] y[${c.minY.toFixed(1)},${c.maxY.toFixed(2)}] z[${c.minZ.toFixed(2)},${c.maxZ.toFixed(2)}] vault=${c.vaultable} wall=${c.wallRun} ramp=${c.ramp ? JSON.stringify(c.ramp) : '-'} mover=${!!c.mover}`);
if (loc.seg) console.log('segment', loc.seg.index, 'leg', loc.seg.leg, 'chunks', loc.seg.chunks.join(','));
for (const s of world.segments) for (const h of s.hints) if (Math.abs(h.s - loc.s) < 25) console.log('hint', h.action, `s=${h.s.toFixed(1)}`, h.x.toFixed(2), h.z.toFixed(2));
