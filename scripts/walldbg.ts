import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { THEMES } from '../src/sim/themes';
const gen = new Generator(4242, 4); gen.pickups = false;
const world = new World();
while (gen.pathEnd < 5200) { gen.speedEst = 17; world.add(gen.next()); }
const target = Number(process.argv[2] ?? 4222);
for (const seg of world.segments) for (const h of seg.hints) if (h.action === 'wallrun' && Math.abs(h.s - target) < 3) {
  console.log('seg', seg.index, 'theme', THEMES[seg.theme].name, 'chunks', seg.chunks.join(','), 'leg', seg.leg, 'frame', seg.ca, seg.sa);
  console.log('hint', JSON.stringify({ s: h.s, x: h.x, y: h.y, z: h.z, side: h.side, untilS: h.untilS }));
  const out: any[] = [];
  world.query(h.x - 8, h.x + 8, h.z - 30, h.z + 14, out);
  for (const c of out) console.log(`  collider id=${c.id} x[${c.minX.toFixed(1)},${c.maxX.toFixed(1)}] y[${c.minY.toFixed(1)},${c.maxY.toFixed(1)}] z[${c.minZ.toFixed(1)},${c.maxZ.toFixed(1)}] wall=${c.wallRun}`);
}
