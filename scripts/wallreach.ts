import { Generator } from '../src/sim/generator';
import { World, type Located } from '../src/sim/world';
import { Player, type PlayerInput } from '../src/sim/player';
import { THEMES } from '../src/sim/themes';

// How forgiving is wall-run entry? Vary the lateral take-off position and whether the player strafes into the wall.
const DT = 1 / 120;
const gen = new Generator(4242, 4); gen.pickups = false;
const world = new World();
while (gen.pathEnd < 3300) { gen.speedEst = 17; world.add(gen.next()); }
const hints: { h: any; seg: any }[] = [];
for (const seg of world.segments) if (!THEMES[seg.theme].enclosed) for (const h of seg.hints) if (h.action === 'wallrun' && h.s < 3300) hints.push({ h, seg });
console.log('chunks', hints.length);
const offs = [0.4, 0.8, 1.2, 1.7];
for (const strafe of [false, true]) {
  for (const off of offs) {
    let ok = 0, n = 0, wr = 0;
    for (const { h, seg } of hints) for (const v0 of [14, 20]) {
      const fx = seg.fx, fz = seg.fz, yaw = Math.atan2(-fx, -fz);
      const rx = -fz, rz = fx; // right-hand vector
      // hint lateral is 0.55 from the wall (w/2 - 0.55 from centre); move away from the wall by (off - 0.55)
      const side = h.side;
      const p = new Player(); let t = 0;
      const px = h.x - fx * 11 - side * rx * (off - 0.55), pz = h.z - fz * 11 - side * rz * (off - 0.55);
      p.reset(px, h.y, pz); p.vx = fx * v0; p.vz = fz * v0;
      let jumped = false, hold = 0, started = false;
      const loc: Located = { seg: null, s: 0 };
      p.emit = (e) => { if (e.t === 'wallrunStart') started = true; };
      for (let i = 0; i < 6 * 120 && p.state !== 'dead'; i++) {
        world.locate(p.x, p.z, loc);
        const inp: PlayerInput = { moveX: strafe && jumped && p.state !== 'ground' ? side : 0, moveZ: 1, yaw, jumpHeld: hold > 0, jumpPressed: false, sprint: true, slideHeld: false, slidePressed: false, vaultPressed: false };
        if (!jumped && loc.s >= h.s - (p.speed * 0.045 + 0.2) && p.grounded) { inp.jumpPressed = true; jumped = true; hold = 0.18; }
        if (hold > 0) hold -= DT;
        p.step(DT, inp, world); t += DT;
        if (loc.s > (h.untilS ?? h.s + 30) + 14) break;
      }
      n++; if (started) wr++; if (p.state !== 'dead' && loc.s > (h.untilS ?? 0) + 10) ok++;
    }
    console.log(`strafe=${strafe} takeoff ${off.toFixed(1)} m from wall: wall-run started ${wr}/${n}, crossed ${ok}/${n}`);
  }
}
