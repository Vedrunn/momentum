# Publishing MOMENTUM to browser-game sites

MOMENTUM is a static HTML5 game: no server, no accounts, no external requests, no tracking. Everything (geometry,
textures, music, sound) is generated in the browser, so the whole game is a ~550 KB zip.

The game is also hosted for free on GitHub Pages at <https://vedrunn.github.io/momentum/> (deployed automatically on every
push to `main`), which is handy as the "play link" to put in listings, posts and portfolios.

## 1. Build the upload

```powershell
npm install
npm run package
```

This typechecks, builds, and writes **`release/momentum-web-v<version>.zip`**. The zip has `index.html` at its root,
uses relative paths (so it runs from any folder or sub-path) and includes the licence files. The same zip is attached
to every [GitHub release](https://github.com/Vedrunn/momentum/releases).

## 2. Store assets (in [`marketing/`](../marketing))

| File | Size | Use |
| --- | --- | --- |
| `cover-630x500.png` | 630x500 | itch.io cover image (recommended size) |
| `cover-315x250.png` | 315x250 | itch.io minimum cover / small thumbnails |
| `cover-1280x720.png` | 1280x720 | Game Jolt / Newgrounds / generic 16:9 thumbnail |
| `cover-1920x1080.png` | 1920x1080 | portals that ask for full-HD key art |
| `icon-256.png`, `../public/icon-512.png` | 256 / 512 | icon / avatar |
| `screenshot-1-run.png`, `screenshot-2-jetpack.png`, `screenshot-3-construction.png` | 1280x720 | gameplay screenshots |

## 3. Listing text (copy and paste)

**Title:** MOMENTUM

**Tagline:** Chain movement. Build speed. Never stop.

**Short description:** A fast 3D voxel parkour runner. Slide, wall-run, vault and grind rails, carve the corners, grab
powerups and outrun the collapse.

**Description:**
> MOMENTUM is an endless parkour runner about flow. Speed is real: every slide, wall-run, vault and rail grind builds
> your momentum, and every mistake costs it. The course is generated as you run, bends into sharp corners you carve with
> the mouse, and gets harder the further you go, while a collapse chases you from behind and speeds up with distance.
>
> * Eight procedural districts: neon rooftops, industrial complexes, rain streets, construction sites, high-rises,
>   highways, underground networks and floating platforms
> * Chain actions into a combo and build Flow to raise your top speed
> * Collect powerups: jetpack, turbo, spring boots, slow-motion focus and a safety net
> * Unlock outfits, trails and start locations as you level up
> * Blocky voxel look, procedural music and sound, no downloads, plays instantly
>
> Desktop only: keyboard and mouse.

**Controls:** `W A S D` move, mouse look/turn, `Space` jump (hold = higher), `Shift` sprint, `C` / `Ctrl` slide,
`Q` / `Enter` use powerup, `E` / `F` vault assist, `Esc` pause, `R` restart. All keys are rebindable in Settings.

**Suggested tags:** parkour, runner, endless-runner, 3d, voxel, procedural, singleplayer, fast-paced, webgl, arcade

**Genre / category:** Action / Platformer / Runner. **Players:** single. **Platforms:** desktop browsers (Chrome, Edge,
Firefox, Safari). **Mobile:** not supported (the game shows a notice on touch-only devices). **Language:** English.

## 4. Site-by-site

### itch.io  (the easiest; a good first stop)
1. Create a new project, **Kind of project: HTML**.
2. Upload `momentum-web-v<version>.zip` and tick **"This file will be played in the browser"**.
3. Embed options: viewport **1280 x 720**, enable **Fullscreen button**, enable **Click to launch in fullscreen** if you
   like, keep **Mobile friendly** off, enable **Automatically start on page load** off (the game needs a click to
   capture the mouse and start audio anyway).
4. Upload `cover-630x500.png` as the cover image and 3-5 screenshots; paste the description above. Set the visibility
   to Public when you are ready.

### Newgrounds
Submit as an HTML5 game, upload the same zip (index.html at the root), set the size to 1280 x 720, use the 1280x720
cover and the 256 px icon. Newgrounds requires a short description and rating tags; the game has no violence or mature
content.

### Game Jolt
Add a game, upload the zip as an **HTML** build, set the embed size to 1280 x 720 and upload the 1280x720 cover as
the thumbnail.

### Kongregate, Armor Games, and similar portals
They accept the same HTML5 zip. Use the cover and screenshot files above.

### CrazyGames, Poki, and other revenue-share portals
These curate their catalogue and require you to integrate **their SDK** (loading and gameplay events, ads hooks,
pause/mute on ad breaks) and pass a QA review before launch. MOMENTUM does **not** include any portal SDK, so it
will need that small integration for each such portal. A natural place is `src/main.ts` (start/stop events) and
`Game.pause()` / the mute setting in `src/app/game.ts`. The game is already portal-friendly in the other respects
they check: no external requests, relative paths, small download, auto-pause when the tab is hidden, working
fullscreen button, and no crashes when storage or WebGL is unavailable (a friendly message is shown instead).

### Your own site
Unzip anywhere and open it through any web server (it will not work from `file://` because browsers block ES modules
there). To embed it in a page:

```html
<iframe src="/games/momentum/index.html" width="1280" height="720" style="border:0"
        allowfullscreen allow="autoplay; fullscreen; gamepad"></iframe>
```

## 5. Notes

* **Saves** (records, unlocks, settings) live in the browser's `localStorage` for the site that hosts the game, so
  they persist per portal/browser and are not shared between sites.
* **Mouse capture:** the game uses the Pointer Lock API when the host allows it and falls back to click-drag looking
  otherwise.
* **Licence:** MOMENTUM is MIT licensed (see `LICENSE`); it bundles three.js (MIT), see `THIRD_PARTY_LICENSES.txt`.
  There are no third-party art or audio assets, so there is nothing else to credit.
