import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player, type PlayerEvent, type PlayerInput } from '../src/sim/player';

// A "human-like" wall-run test: straight run-up, one jump at the lip, W held, no lateral steering, no wall-jump.
const DT = 1 / 120;
const speeds = (process.argv[2] ?? '12,17,22').split(',').map(Number);
const gen = new Generator(4242, 4); gen.pickups = false;
const world = new World();
while (gen.pathEnd < 5200) { gen.speedEst = 17; world.add(gen.next()); }
const hints: { h: any; seg: any }[] = [];
for (const seg of world.segments) for (const h of seg.hints) if (h.action === 'wallrun') hints.push({ h, seg });
console.log('wall-run chunks:', hints.length);
let fails = 0, runs = 0;
for (const { h, seg } of hints.slice(0, 14)) {
  for (const v0 of speeds) {
    const p = new Player();
    const ev: string[] = [];
    let t = 0;
    p.emit = (e: PlayerEvent) => { if (e.t === 'wallrunStart') ev.push(`WR+@${t.toFixed(2)}`); if (e.t === 'wallrunEnd') ev.push(`WR-@${t.toFixed(2)}`); if (e.t === 'land') ev.push(`land@${t.toFixed(2)}`); if (e.t === 'wallJump') ev.push('wj'); if (e.t === 'hit') ev.push('hit'); };
    world.updateMovers(0, 0, 0);
    const fx = seg.fx, fz = seg.fz, yaw = Math.atan2(-fx, -fz);
    const back = 11;
    p.reset(h.x - fx * back, h.y + 0.0, h.z - fz * back);
    p.vx = fx * v0; p.vz = fz * v0;
    const loc: Located = { seg: null, s: 0 };
    let jumped = false, jumpHold = 0, maxY = -1e9, minY = 1e9, y0 = h.y, wrT = 0, ended = '';
    for (let i = 0; i < 6 * 120 && p.state !== 'dead'; i++) {
      world.locate(p.x, p.z, loc);
      const inp: PlayerInput = { moveX: 0, moveZ: 1, yaw, jumpHeld: jumpHold > 0, jumpPressed: false, sprint: true, slideHeld: false, slidePressed: false, vaultPressed: false };
      if (!jumped && loc.s >= h.s - (p.speed * 0.045 + 0.2) && p.grounded) { inp.jumpPressed = true; jumped = true; jumpHold = 0.18; }
      if (jumpHold > 0) jumpHold -= DT;
      p.step(DT, inp, world); t += DT;
      if (p.state === 'wallrun') wrT += DT;
      maxY = Math.max(maxY, p.y); minY = Math.min(minY, p.y);
      if (loc.s > (h.untilS ?? h.s + 30) + 14) { ended = 'passed'; break; }
    }
    runs++;
    const ok = p.state !== 'dead' && ended === 'passed';
    if (!ok) fails++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} s=${h.s.toFixed(0)} side=${h.side} v0=${v0} wallTime=${wrT.toFixed(2)}s climb=${(maxY - y0).toFixed(2)} low=${(minY - y0).toFixed(2)} gap->${((h.untilS ?? 0) - h.s).toFixed(1)} ${p.state} ${ev.join(' ')}`);
  }
}
console.log(`${runs - fails}/${runs} passed`);
