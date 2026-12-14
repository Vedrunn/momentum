# MOMENTUM

A 3D endless parkour game about *flow*. Chain movement, build speed, never stop.
TypeScript + Vite + Three.js. No backend, no assets, no paid APIs: geometry, textures, animation and
audio are all procedural. The look is voxel / pixel-art: the runner is a blocky Minecraft-style character with a
64x64 pixel skin that is repainted for every outfit, and the world uses chunky pixel-art textures.

![MOMENTUM](marketing/cover-1280x720.png)

### [Play it in your browser: vedrunn.github.io/momentum](https://vedrunn.github.io/momentum/)

Desktop only (keyboard and mouse). Every push to `main` is deployed to GitHub Pages by
[.github/workflows/pages.yml](.github/workflows/pages.yml).

```powershell
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # typecheck + production bundle in dist/
npm run simtest    # headless bot playtest of the generator + physics (see below)
npm run package    # build + release/momentum-web-vX.Y.Z.zip, ready for itch.io & co.
```

The build uses relative paths, so the contents of `dist/` (or the zip) can be hosted from any folder.
See [docs/PUBLISHING.md](docs/PUBLISHING.md) for store assets, listing text and a per-site guide.

## Controls (all rebindable in-game)

| Action | Key |
|---|---|
| Move / strafe | `W A S D` (camera-relative) |
| Look | Mouse (pointer lock; falls back to click-drag if unavailable) |
| Jump / wall-jump / leave rail | `Space` (hold = higher jump) |
| Sprint | `Shift` (or enable Auto-sprint) |
| Slide | `C` or `Ctrl` (hold) |
| Vault / clamber assist | `E` / `F` (vaulting is also automatic) |
| Use powerup | `Q` or `Enter` |
| Wall-run, rail-grind | automatic (see below) |
| Pause / restart | `Esc` / `R` |

## Movement model

Speed is a physical quantity, not an animation state.

* **Sprint cap grows with Flow** (11 m/s at 0 flow, 24 m/s at full). Flow is earned by chaining actions and
  decays when you coast.
* **Turning costs speed** (about 11 % per radian), braking is strong, and ground friction only slowly bleeds speed that
  is *above* the cap, so momentum from slides, hops, rails and pads persists.
* **Slide**: keeps speed, boosts on a slide-landing, gains speed downhill (slope gravity), slips under gates (1.02 m
  clearance, 0.82 m body). Holding slide + forward crawls through low tunnels from any speed.
* **Wall-run**: airborne + holding forward + beside a lit wall + >= 6 m/s. A wall within ~1.8 m that you are moving
  roughly parallel to grabs you (magnet), so you do not have to hug the edge when you jump. Lasts up to 2.6 s, then drops.
  **Wall-jump** off any wall, up to 6 in a row per airtime.
* **Vault / mantle**: low obstacles (0.2-1.45 m) are cleared automatically, preserving most speed; in the air it
  becomes a slower mantle. Chains across stairs.
* **Rail grind**: land on a rail while airborne; slope adds/removes speed, jump to leave.
* **Landing quality**: *perfect hop* (jump pressed <= 130 ms before touchdown, +speed and chains into the next hop),
  *roll* (slide pressed just before landing, +speed boost), *hard* (> ~7 m fall without a roll: -38 % speed + stumble).
* **Collisions**: head-on hits at speed cost up to 55 % momentum and cause a stumble. Glass panes shatter if hit at
  > 6.5 m/s. Falling below the course ends the run; so does stalling below 2.5 m/s for 4 s.

## Architecture

```
src/
  sim/        pure TS, no DOM / no Three.js (runs headless in Node)
    constants.ts   tuning table, jump-reach maths
    player.ts      movement controller: ground/air/slide/wall-run/vault/grind, AABB + ramp collision
    world.ts       segment container, spatial queries, moving platforms
    generator.ts   procedural chunk grammar, difficulty scaling, theme dressing, route hints
    themes.ts      8 environment definitions + chunk weights
    flow.ts        flow meter, combo chain, multiplier, score
    bot.ts         route-following bot (QA only)
  render/     Three.js
    meshBuilder.ts merges each segment into ~4 draw calls (solid / facade / emissive / glass)
    environment.ts sky dome, theme-blended fog + lights, ground glow
    playerModel.ts procedural humanoid + layered pose animation (cycle overlay on damped base pose)
    camera.ts      chase camera: speed-driven distance/FOV/roll, trauma shake, boom collision
    fx.ts          pooled GPU particles, trail ribbon, wind streaks, shockwave rings
  app/        game flow, input, audio (WebAudio, procedural), UI, settings, saves, cosmetics
```

**Why a custom controller instead of a physics engine:** the course is axis-aligned boxes + ramps, and the
feel depends on exact, deterministic rules (step-up, coyote time, vault windows, slope gravity). A purpose-built
fixed-step AABB controller (120 Hz sub-stepping) is simpler, faster and far more tunable than a rigid-body engine.

**World streaming:** segments (~92 m) are generated on demand ~340 m ahead and disposed behind the player; only
~5 are alive at once. Memory and draw calls stay flat on long runs (verified over 7 km / 24 000 frames: bounded
geometry count, flat heap, ~2 ms CPU/frame, ~42 draw calls, ~11 k triangles).

**Fair generation:** every chunk is built from jump-distance maths (`jumpReach`) against a *reference speed*,
obstacle spacing scales with the player's estimated speed, pillars/stones are sized so they remain landable at 24 m/s
(a jump cannot be shortened below ~8 m at that speed), lateral offsets shrink with speed, and tunnel walls are
constant width. "Advanced" chunks (wide wall-run gaps, rail gaps, canyons) only appear after the difficulty ramp.

## Turns, powerups and rising difficulty

* **Corners**: the course is a staircase of straight legs joined by square corner plazas. A HUD warning counts down to
  each turn ("TURN RIGHT 55 M"); carve it by moving the mouse (or holding A / D) through the floor chevrons.
  Progress is measured as path distance, so heading changes never break the score or the generator.
* **Powerups** (glowing pickups on platforms and mid-gap; hold one at a time, press `Q` to use it):
  **Jetpack** (hold Space to climb, release to glide, 6.5 s of fuel), **Turbo** (+9 m/s sprint cap and a burst),
  **Spring boots** (1.4x jump and one extra air jump), **Focus** (slow motion) and **Safety net** (passive: rescues
  you from one fall).
* **Difficulty keeps rising with distance**: shorter run-ups, more hard chunk types, narrower lanes and longer
  vault/slide/mover sequences, with an extra "overdrive" ramp after 2400 m. A **collapse** chases the runner from
  the start, accelerating from 6 to 20 m/s with distance; if it catches you the run ends ("ENGULFED"). The HUD
  shows the threat level (+1 every 600 m) and the collapse distance.

## Action events (random hazards)

On quiet straight stretches the course throws telegraphed hazards at you, and each one demands a specific move. A
big prompt on screen tells you what to do. A hit costs momentum, flow and a stumble (it never kills you directly), a
clean dodge adds to your combo ("DODGE" / "CLOSE CALL"):

* **Sentry drone** (from 150 m): amber shots are low, so **jump**; cyan shots are high, so **slide**. Later volleys fire faster, in random order.
* **Orbital strike** (450 m): red circles appear on the floor, then blast. **Get out of the circle** (the prompt arrow points to the free side).
* **Rolling barrels** (800 m): **jump** them or sidestep.
* **Shock floor** (1200 m): a striped strip arms and electrifies; **jump across** it.

Waves get more frequent, faster, longer and start chaining two or three hazards after 2300 m (full ramp at 6000 m).
They are deterministic given the run seed (`src/sim/hazards.ts`) and the bot reacts to them, so `npm run`-style
checks still apply: `npx tsx scripts/hazardtest.ts` unit-tests each hazard (hit if you do nothing, avoidable with the
right move) and `npx tsx scripts/hazardsim.ts 8 4000` runs the bot through whole courses with hazards on.

## Automated playtest

`npm run simtest -- 32 2500` generates 32 random courses (cycling through all 8 starting themes) and drives the real
player physics with a route-following bot (it uses the generator's route hints and a ballistic jump planner).
Current result: **16/16 complete 2200 m and 6/6 complete 5200 m** (the overdrive regime; powerups are disabled in
the bot test so the safety net cannot mask failures). `scripts/powertest.ts` unit-checks each powerup headlessly. `scripts/dbg.ts <seed> <theme> <dist>` prints the moments before a failure.

## Browser QA hooks

`window.momentum` exposes `game`, `player`, `flow`, `autopilot(true)` (bot drives the real game) and
`virtual('jump', true)` for scripted input.

## Progression

Records (distance, speed, combo, score, lifetime totals) and settings persist in `localStorage`. Level/XP
unlocks cosmetic outfits, trails, landing effects and start environments. Nothing affects physics.

## License

MIT, see [LICENSE](LICENSE). The game bundles [three.js](https://threejs.org) (MIT, see
`public/THIRD_PARTY_LICENSES.txt`). There are no third-party art or audio assets: everything is generated in code.
