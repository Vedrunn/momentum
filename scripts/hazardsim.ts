import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player } from '../src/sim/player';
import { Flow } from '../src/sim/flow';
import { Bot } from '../src/sim/bot';
import { HazardDirector, clearAhead } from '../src/sim/hazards';

// Bot + hazard director over whole courses: how many hazards appear per kilometre, how often the bot is hit.
const seeds = Number(process.argv[2] ?? 6), dist = Number(process.argv[3] ?? 4000), first = Number(process.argv[4] ?? 1);
const DT = 1 / 120;
const bins = Math.ceil(dist / 1000);
const agg = Array.from({ length: bins }, () => ({ waves: 0, volley: 0, strike: 0, barrel: 0, shock: 0, hits: 0, dodges: 0, close: 0, metres: 0 }));
let completed = 0;
for (let s = first; s < first + seeds; s++) {
  const gen = new Generator(s * 7919, (s - 1) % 8); gen.pickups = false;
  const world = new World(), p = new Player(), flow = new Flow(), bot = new Bot();
  const hz = new HazardDirector(s); hz.reset(s);
  const loc: Located = { seg: null, s: 5 };
  let t = 0, maxS = 5, bin = 0, clear = 260, soft = 260, n = 0, cause = '';
  const lines: string[] = [];
  hz.onEvent = (e) => {
    lines.push(`t=${t.toFixed(2)} s=${(maxS - 5).toFixed(0)} HZ ${e.t}${'kind' in e ? ' ' + (e as any).kind : ''}${'high' in e ? ' high=' + (e as any).high : ''}`);
    const b = agg[Math.min(bins - 1, Math.floor((maxS - 5) / 1000))];
    if (e.t === 'wave') b.waves++;
    else if (e.t === 'hit') { b.hits++; flow.event({ t: 'hit', impact: 12 }); }
    else if (e.t === 'dodge') { b.dodges++; if (e.close) b.close++; }
    else if (e.t === 'intro') { /* first of its kind */ }
  };
  p.emit = (e) => { flow.event(e); if (e.t === 'die') cause = e.cause; };
  for (let i = 0; i < 3; i++) world.add(gen.next());
  p.reset(gen.spawn.x, gen.spawn.y, gen.spawn.z);
  let lastS = 5;
  while (maxS - 5 < dist && p.state !== 'dead' && t < 900) {
    world.locate(p.x, p.z, loc); if (loc.seg) maxS = Math.max(maxS, loc.s);
    while (gen.pathEnd < maxS + 300) { gen.speedEst = Math.max(10, p.speed); gen.perf = flow.value / 100; world.add(gen.next()); }
    while (world.segments.length > 3 && world.segments[0].sEnd < maxS - 120) world.removeSegment(world.segments[0]);
    world.updateMovers(t, p.x, p.z);
    p.step(DT, bot.update(DT, p, world, hz), world); flow.update(DT, p);
    if ((n++ & 7) === 0) { clear = clearAhead(world, maxS); soft = clearAhead(world, maxS, true); }
    hz.step(DT, p, world, { dist: maxS - 5, clear, clearSoft: soft, fx: loc.seg?.fx, fz: loc.seg?.fz });
    t += DT;
    if ((n & 15) === 0) lines.push(`t=${t.toFixed(2)} s=${(maxS - 5).toFixed(0)} pos=(${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}) v=${p.speed.toFixed(1)} ${p.state}${p.sliding ? '/slide' : ''} stumble=${p.stumble.toFixed(2)} clear=${clear.toFixed(0)}`);
    const bi = Math.min(bins - 1, Math.floor((maxS - 5) / 1000)); agg[bi].metres += maxS - lastS; lastS = maxS;
    void bin;
  }
  for (const k of ['volley', 'strike', 'barrel', 'shock'] as const) { /* per-kind counts come from the director stats */ }
  const st = hz.stats;
  // spread this run's per-kind spawn counts over bins proportionally (spawn events carry no distance)
  for (let i = 0; i < bins; i++) { const share = agg[i].metres > 0 ? 0 : 0; void share; }
  console.log(`seed ${s}: ${p.state === 'dead' ? 'DIED ' + cause + ' at ' + (maxS - 5).toFixed(0) + ' m' : 'ok ' + (maxS - 5).toFixed(0) + ' m'}  waves=${st.waves} volley=${st.volley} strike=${st.strike} barrel=${st.barrel} shock=${st.shock} hits=${st.hits} dodges=${st.dodges} close=${st.close}`);
  if (p.state !== 'dead') completed++; else if (process.env.TRACE) console.log(lines.slice(-110).join('\n'));
}
console.log(`\n${completed}/${seeds} runs survived ${dist} m`);
console.log('per 1000 m   waves  hits  dodges  close  hit-rate');
agg.forEach((b, i) => { const tot = b.hits + b.dodges; console.log(`${String(i * 1000).padStart(5)}-${String((i + 1) * 1000).padEnd(5)} ${String(b.waves).padStart(6)} ${String(b.hits).padStart(5)} ${String(b.dodges).padStart(7)} ${String(b.close).padStart(6)}  ${tot ? ((100 * b.hits) / tot).toFixed(0) + '%' : '-'}`); });
