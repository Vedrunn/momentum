import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player, type PlayerEvent } from '../src/sim/player';
import { Flow } from '../src/sim/flow';
import { Bot } from '../src/sim/bot';
import { THEMES } from '../src/sim/themes';

const DT = 1 / 120;

function run(seed: number, startTheme: number, maxDist: number) {
  const gen = new Generator(seed, startTheme);
  gen.pickups = false;
  const world = new World();
  const player = new Player();
  const flow = new Flow();
  const bot = new Bot();
  const counts: Record<string, number> = {};
  player.emit = (e: PlayerEvent) => { counts[e.t] = (counts[e.t] ?? 0) + 1; flow.event(e); };
  for (let i = 0; i < 3; i++) world.add(gen.next());
  player.reset(gen.spawn.x, gen.spawn.y, gen.spawn.z);
  const loc: Located = { seg: null, s: 5 };
  let maxS = 5, maxLeg = 0;
  let t = 0;
  let result = 'ok';
  let lastX = player.x, lastZ = player.z, stuck = 0;
  while (maxS < maxDist) {
    world.locate(player.x, player.z, loc);
    if (loc.seg) { maxS = Math.max(maxS, loc.s); maxLeg = Math.max(maxLeg, loc.seg.leg); }
    while (gen.pathEnd < maxS + 300) { gen.speedEst = Math.max(10, player.speed); gen.perf = flow.value / 100; world.add(gen.next()); }
    while (world.segments.length > 3 && world.segments[0].sEnd < maxS - 120) world.removeSegment(world.segments[0]);
    world.updateMovers(t, player.x, player.z);
    const inp = bot.update(DT, player, world);
    player.step(DT, inp, world);
    flow.update(DT, player);
    t += DT;
    if (player.state === 'dead') {
      let where = '';
      if (loc.seg) { let best = ''; for (const ch of loc.seg.chunks) { const d = Number(ch.split('@')[1]); if (d <= loc.s + 3) best = ch; } if (best) where = `[${best}] theme=${THEMES[loc.seg.theme].name}`; }
      result = `DEAD at s=${loc.s.toFixed(0)} pos=(${player.x.toFixed(1)},${player.y.toFixed(1)},${player.z.toFixed(1)}) t=${t.toFixed(1)} speed=${player.speed.toFixed(1)} ${where}`;
      break;
    }
    if (Math.hypot(player.x - lastX, player.z - lastZ) < 0.001) { stuck += DT; if (stuck > 6) { result = `STUCK at s=${loc.s.toFixed(0)} pos=(${player.x.toFixed(1)},${player.z.toFixed(1)}) state=${player.state}`; break; } } else { stuck = 0; lastX = player.x; lastZ = player.z; }
    if (t > 900) { result = 'TIMEOUT'; break; }
  }
  return { result, t, dist: maxS, legs: maxLeg, maxSpeed: flow.maxSpeed, counts, score: flow.score, mult: flow.maxMult };
}

const args = process.argv.slice(2);
const seeds = Number(args[0] ?? 10);
const dist = Number(args[1] ?? 2500);
const first = Number(args[2] ?? 1);
let fails = 0;
const failChunks: Record<string, number> = {};
let corners = 0;
for (let s = first; s < first + seeds; s++) {
  const theme = (s - 1) % THEMES.length;
  const r = run(s * 7919, theme, dist);
  const ok = r.result === 'ok';
  corners += r.legs;
  if (!ok) { fails++; const m = /\[(\w+)@/.exec(r.result); if (m) failChunks[m[1]] = (failChunks[m[1]] ?? 0) + 1; }
  console.log(`seed ${s} theme ${theme}: ${ok ? 'OK ' : 'FAIL'} dist=${r.dist.toFixed(0)} corners=${r.legs} vmax=${r.maxSpeed.toFixed(1)} score=${r.score.toFixed(0)} mult=${r.mult} ${ok ? '' : r.result}`);
  if (s === first) console.log('   events', JSON.stringify(r.counts));
}
console.log(`\n${seeds - fails}/${seeds} runs completed ${dist} m, ${corners} corners carved`, fails ? JSON.stringify(failChunks) : '');
