import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { World, topUnder, type Located } from '../sim/world';
import { Generator } from '../sim/generator';
import { Player, type PlayerEvent, type PlayerInput } from '../sim/player';
import { Flow, FLOW_TIERS, type ActionInfo } from '../sim/flow';
import { Bot } from '../sim/bot';
import { HazardDirector, clearAhead, type HazardEvent, type HazardKind, type Threat } from '../sim/hazards';
import { POWERS } from '../sim/powers';
import { makePowerIcons, PickupFactory, type PickupView } from '../render/pickups';
import { THEMES } from '../sim/themes';
import { clamp, damp } from '../sim/math';
import { sprintCap } from '../sim/constants';
import type { SegmentData } from '../sim/types';

import { buildSegmentMeshes, createMaterials, type SegmentMeshes } from '../render/meshBuilder';
import { Environment } from '../render/environment';
import { PlayerModel } from '../render/playerModel';
import { GameFx } from '../render/fx';
import { CameraRig } from '../render/camera';
import { HazardView } from '../render/hazardView';

import { Input } from './input';
import { AudioManager } from './audio';
import { UI, type HudData } from './ui';
import { OUTFITS, TRAILS, LAND_FX, START_ENVS } from './cosmetics';
import { allUnlockIds, levelOf, loadSave, loadSettings, persistSave, saveSettings, type Save, type Settings } from './storage';

type State = 'menu' | 'countdown' | 'playing' | 'paused' | 'dead';

interface View { seg: SegmentData; meshes: SegmentMeshes; pickups: PickupView[] }

const ACTION_COLORS: Record<string, string> = {
  hop: '#19e6ff', roll: '#ffd23f', slide: '#ffd23f', wallrun: '#d45cff', walljump: '#d45cff', vault: '#ffd23f', mantle: '#ffd23f',
  grind: '#c8fbff', smash: '#6af0ff', boost: '#b6ff2b', carve: '#ff9a3c', dodge: '#ff8a5c',
};
const HZ_NAME: Record<HazardKind, string> = { volley: 'SENTRY DRONE', strike: 'ORBITAL STRIKE', barrel: 'ROLLING BARRELS', shock: 'SHOCK FLOOR' };
const HZ_TIP: Record<HazardKind, string> = { volley: 'JUMP AMBER SHOTS · SLIDE CYAN SHOTS', strike: 'GET OUT OF THE RED CIRCLE', barrel: 'JUMP OR SIDESTEP', shock: 'JUMP ACROSS THE LIVE FLOOR' };
const HZ_COLOR: Record<HazardKind, string> = { volley: '#ffb23f', strike: '#ff3b2b', barrel: '#ff8a3c', shock: '#19e6ff' };
const TUT_BITS: Record<string, number> = { jump: 1, slide: 2, wallrun: 4, vault: 8, grind: 16, smash: 32, sprint: 64, turn: 128, power: 256 };

export class Game {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  readonly settings: Settings = loadSettings();
  readonly save: Save = loadSave();
  readonly input: Input;
  readonly audio: AudioManager;
  readonly ui: UI;
  readonly world = new World();
  gen!: Generator;
  readonly player = new Player();
  readonly flow = new Flow();
  readonly model = new PlayerModel();
  readonly fx = new GameFx();
  readonly cam = new CameraRig();
  readonly env: Environment;
  private mats = createMaterials();
  private views: View[] = [];
  private blob: THREE.Mesh;
  private bot = new Bot();
  readonly hazards = new HazardDirector(1);
  private hview = new HazardView();
  private threatBuf: Threat[] = [];
  private clearD = 260;
  private clearSoft = 260;
  autopilot = false;

  state: State = 'menu';
  private last = 0;
  private time = 0;
  private simTime = 0;
  private timeScale = 1;
  private icons = makePowerIcons();
  private pickupFactory = new PickupFactory(this.icons);
  private collapseS = 0;
  private collapseGap = 99;
  private threatLevel = 1;
  private focusScale = 1;
  private focusOn = false;
  private jetAcc = 0;
  private lastJetSfx = 0;
  private lastRumble = 0;
  private collapseWall!: THREE.Mesh;
  private tmpNoz = new THREE.Vector3();
  private spawnS = 5;
  private progressS = 5;
  private loc: Located = { seg: null, s: 5 };
  private lastLeg = 0;
  distance = 0;
  private startThemeId = 0;
  private seed = 1;
  private deathTimer = 0;
  private deathCause: 'fall' | 'stall' | 'collapse' = 'fall';
  private stallT = 0;
  private stalled = false;
  private runTime = 0;
  private recordFlags = { dist: false, speed: false, combo: false };
  private prevBest = { distance: 0, speed: 0, combo: 1, score: 0 };
  private smoothSpeed = 11;
  private fpsAcc = 0; private fpsN = 0; private fpsShown = 0;
  private lastTier = 0;
  private countdownT = 0;
  private countdownN = 0;
  private lastMult = 1;
  private inputFirst = true;
  private menuMode: 'menu' | 'custom' = 'menu';
  private lockFallback = false;
  private genQueue = 0;
  private hintCooldown = 0;
  private ready = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.env = new Environment(this.scene);
    this.scene.add(this.model.root, this.fx.root, this.cam.camera, this.hview.root);
    const bg = new THREE.CircleGeometry(0.6, 20);
    bg.rotateX(-Math.PI / 2);
    this.blob = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.blob.renderOrder = 1;
    this.scene.add(this.blob);

    this.input = new Input(canvas, this.settings);
    this.audio = new AudioManager(this.settings);
    this.ui = new UI(this.settings, this.save, {
      play: () => this.beginRun(false),
      resume: () => this.resume(),
      restart: () => this.beginRun(true),
      toMenu: () => this.toMenu(),
      select: (k, id) => this.select(k, id),
      settingsChanged: () => this.applySettings(true),
      camera: (m) => { this.menuMode = m; this.setMenuCamera(); },
      captureLock: () => { this.input.requestLock(); },
      click: () => this.audio.click(),
      hover: () => { if (this.audio.ready) this.audio.hover(); },
      back: () => this.audio.back(),
    });

    this.input.onLockChange = (locked) => {
      if (!locked && this.state === 'playing') this.pause();
      if (locked) this.ui.showLock(false);
    };
    this.input.onPausePressed = () => {
      if (this.state === 'playing' || this.state === 'countdown') this.pause();
      else if (this.state === 'paused' && this.ui.screen === 'pause') this.resume();
      else if (this.state === 'menu' && this.ui.screen !== 'menu') { this.audio.back(); this.ui.go(this.ui.settingsFrom === 'pause' ? 'menu' : 'menu'); }
    };
    this.input.onRestartPressed = () => {
      if (this.state === 'playing' || this.state === 'dead' || this.state === 'paused') this.beginRun(true);
    };
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'playing') this.pause(); });

    window.addEventListener('resize', () => this.resize());
    this.ui.setPowerIcons(this.icons.url);
    this.buildCollapseWall();
    this.wirePlayerEvents();
    this.flow.onAction = (a) => this.onAction(a);
    this.flow.onLost = (why) => this.onLost(why);
    this.hazards.onEvent = (e) => this.onHazard(e);

    this.applySettings(false);
    this.resize();
    this.setCosmetics();
    this.newWorld(this.envTheme());
    this.setMenuCamera();
    this.ui.go('menu');
    this.ui.showHud(false);
    this.ready = true;
    requestAnimationFrame((t) => { this.last = t; this.loop(t); });
    setTimeout(() => this.ui.loaded(), 300);
  }

  // ------------------------------------------------------------------ setup
  private envTheme(): number {
    const e = START_ENVS.find((x) => x.id === this.save.selected.env) ?? START_ENVS[0];
    return e.theme;
  }

  private setCosmetics() {
    const o = OUTFITS.find((x) => x.id === this.save.selected.outfit) ?? OUTFITS[0];
    const t = TRAILS.find((x) => x.id === this.save.selected.trail) ?? TRAILS[1];
    const l = LAND_FX.find((x) => x.id === this.save.selected.land) ?? LAND_FX[0];
    this.model.setOutfit(o);
    this.fx.trail.setTrail(t);
    this.fx.landFx = l;
  }

  private select(kind: 'outfit' | 'trail' | 'land' | 'env', id: string) {
    this.save.selected[kind] = id;
    persistSave(this.save);
    this.setCosmetics();
    if (kind === 'env') this.newWorld(this.envTheme());
  }

  applySettings(persist: boolean) {
    const s = this.settings;
    this.cam.baseFov = s.fov;
    this.cam.shakeScale = s.shake;
    this.fx.windAmount = s.speedLines ? 1 : 0;
    this.audio.applySettings();
    this.ui.fps(s.showFps ? '' : null);
    const q = s.quality;
    const dpr = window.devicePixelRatio || 1;
    this.renderer.setPixelRatio(q === 'low' ? 1 : Math.min(dpr, q === 'medium' ? 1.5 : 2));
    this.renderer.shadowMap.enabled = q !== 'low';
    this.env.setShadows(q !== 'low', q === 'high' ? 2048 : 1024);
    this.blob.visible = q === 'low' || true;
    this.rebuildComposer();
    this.resize();
    if (persist) saveSettings(s);
  }

  private rebuildComposer() {
    const q = this.settings.quality;
    this.composer?.dispose();
    this.composer = null;
    this.bloom = null;
    if (q === 'low') return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q === 'high' ? 4 : 0 });
    const c = new EffectComposer(this.renderer, rt);
    c.addPass(new RenderPass(this.scene, this.cam.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.4, 0.55, 0.85);
    c.addPass(this.bloom);
    c.addPass(new OutputPass());
    this.composer = c;
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.cam.camera.aspect = w / h;
    this.cam.camera.updateProjectionMatrix();
    const sl = document.getElementById('speedlines') as HTMLCanvasElement;
    sl.width = Math.floor(w / 2); sl.height = Math.floor(h / 2);
  }

  // ------------------------------------------------------------------ world
  private disposeViews() {
    for (const v of this.views) {
      this.scene.remove(v.meshes.group);
      v.meshes.dispose();
    }
    this.views.length = 0;
    this.world.clear();
  }

  private addSegment(seg: SegmentData) {
    this.world.add(seg);
    const meshes = buildSegmentMeshes(seg, this.mats);
    const pv = seg.pickups.map((pk) => { const v = this.pickupFactory.create(pk); meshes.group.add(v.root); return v; });
    this.scene.add(meshes.group);
    this.views.push({ seg, meshes, pickups: pv });
  }

  newWorld(theme: number) {
    this.disposeViews();
    this.seed = (Math.random() * 0xffffffff) >>> 0;
    this.hazards.reset(this.seed);
    this.hview.clear();
    this.ui.actionPrompt(null);
    this.gen = new Generator(this.seed, theme);
    this.startThemeId = theme;
    for (let i = 0; i < 4; i++) this.addSegment(this.gen.next());
    const g = this.gen.spawn;
    this.player.reset(g.x, g.y, g.z);
    this.spawnS = -g.z;
    this.progressS = this.spawnS;
    this.loc.seg = null; this.loc.s = this.spawnS;
    this.lastLeg = 0;
    this.flow.reset();
    this.distance = 0;
    this.model.reset();
    this.cam.snapTo(this.player);
    this.fx.reset(new THREE.Vector3(g.x, g.y + 1, g.z));
    this.input.yaw = 0;
    this.input.pitch = -0.2;
    this.stallT = 0; this.stalled = false; this.runTime = 0;
    this.smoothSpeed = 11;
    this.lastTier = 0;
    this.lastMult = 1;
    this.time = 0; this.simTime = 0;
    this.collapseS = this.spawnS - 45; this.collapseGap = 99; this.threatLevel = 1;
    this.focusScale = 1; this.focusOn = false; this.ui.setFocus(false); this.model.setJet(false);
    this.collapseWall.visible = false;
  }

  private streamWorld(initial = false) {
    const p = this.player;
    this.world.locate(p.x, p.z, this.loc);
    if (this.loc.seg) this.progressS = this.loc.s;
    this.gen.speedEst = clamp(Math.max(this.smoothSpeed, 0.55 * sprintCap(this.flow.value / 100)), 10, 30);
    this.gen.perf = this.flow.value / 100;
    // generate at most one segment per frame (spreads cost)
    if (this.gen.pathEnd < this.progressS + 340) this.addSegment(this.gen.next());
    // cull behind
    while (this.views.length > 3 && this.views[0].seg.sEnd < this.progressS - 120) {
      const v = this.views.shift()!;
      this.scene.remove(v.meshes.group);
      v.meshes.dispose();
      this.world.removeSegment(v.seg);
    }
    void initial;
  }

  // --------------------------------------------------------------- run flow
  private beginRun(fast: boolean) {
    this.audio.init();
    this.audio.start();
    this.ui.hideAll();
    this.ui.showHud(true);
    this.ui.countdown(null);
    this.input.enabled = true;
    this.newWorld(this.envTheme());
    this.prevBest = { ...this.save.best };
    this.recordFlags = { dist: false, speed: false, combo: false };
    this.cam.menu.active = false;
    this.state = 'countdown';
    this.countdownT = fast ? 0.55 : 1.9;
    this.countdownN = fast ? 0 : 3;
    this.timeScale = 1;
    if (!this.input.locked) { this.input.requestLock(); }
    this.audio.playingMusic = true;
    this.ui.flash();
    this.ui.setActionLabel('');
    this.ui.vignette(true);
    this.input.clearPressed();
    this.model.reset();
    this.cam.snapTo(this.player);
    // camera starts behind the runner
    this.input.yaw = 0; this.input.pitch = -0.2;
    this.fx.reset(new THREE.Vector3(this.player.x, this.player.y + 1, this.player.z));
  }

  private startPlaying() {
    this.state = 'playing';
    this.ui.countdown('GO');
    setTimeout(() => this.ui.countdown(null), 600);
    this.audio.tick(1);
  }

  pause() {
    if (this.state !== 'playing' && this.state !== 'countdown') return;
    this.state = 'paused';
    this.input.exitLock();
    this.ui.go('pause');
    this.ui.showHud(true);
    this.ui.countdown(null);
    this.audio.back();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.ui.hideAll();
    this.input.requestLock();
    this.state = 'playing';
    this.input.clearPressed();
  }

  toMenu() {
    this.input.exitLock();
    this.state = 'menu';
    this.audio.playingMusic = false;
    this.ui.showHud(false);
    this.ui.hint(null);
    this.ui.countdown(null);
    this.timeScale = 1;
    this.newWorld(this.envTheme());
    this.ui.go('menu');
    this.setMenuCamera();
  }

  private setMenuCamera() {
    const m = this.cam.menu;
    if (this.state !== 'menu') return;
    m.active = true;
    if (this.menuMode === 'custom') { m.dist = 4.9; m.height = 0.9; m.fov = 36; m.yaw = 0.4; m.pitch = 0.06; m.sideShift = 1.2; }
    else { m.dist = 6.8; m.height = 1.05; m.fov = 42; m.yaw = 0.45; m.pitch = 0.1; m.sideShift = 1.8; }
  }

  private onDie(cause: 'fall' | 'stall' | 'collapse') {
    if (this.state === 'dead') return;
    this.state = 'dead';
    this.deathCause = cause;
    this.deathTimer = 0;
    this.input.exitLock();
    this.ui.flash();
    this.ui.hint(null);
    this.ui.actionPrompt(null);
    this.audio.playingMusic = true;
    this.cam.addTrauma(0.5);
    this.ui.updatePower(null, '', '', null, '');
    this.ui.setFocus(false);
    this.model.setJet(false);
    document.getElementById('collapse-vig')!.style.opacity = '0';
    if (cause !== 'fall') this.player.state = 'dead';
  }

  private finishRun() {
    const f = this.flow;
    const s = this.save;
    const prev = this.prevBest;
    const dist = Math.floor(this.distance);
    const score = Math.floor(f.score);
    const nb = {
      distance: dist > prev.distance,
      speed: f.maxSpeed > prev.speed + 0.01,
      combo: f.maxMult > prev.combo,
      score: score > prev.score,
    };
    const before = new Set(allUnlockIds(s));
    s.best.distance = Math.max(s.best.distance, dist);
    s.best.speed = Math.max(s.best.speed, f.maxSpeed);
    s.best.combo = Math.max(s.best.combo, f.maxMult);
    s.best.score = Math.max(s.best.score, score);
    s.totals.distance += this.distance;
    s.totals.actions += f.actions;
    s.totals.runs += 1;
    s.totals.time += this.runTime;
    const xp = Math.floor(score / 12 + dist / 4);
    s.xp += xp;
    const unlocked: string[] = [];
    const nameOf = (id: string) => [...OUTFITS, ...TRAILS, ...LAND_FX, ...START_ENVS].find((x) => x.id === id)?.name ?? id;
    for (const id of allUnlockIds(s)) if (!before.has(id)) unlocked.push(nameOf(id));
    if (levelOf(s.xp) > levelOf(s.xp - xp)) unlocked.unshift('Level ' + levelOf(s.xp));
    persistSave(s);
    this.ui.showHud(false);
    this.ui.showOver({
      distance: dist, maxSpeedKmh: f.maxSpeed * 3.6, combo: f.maxMult, score, prev, newBest: nb, unlocked, xp,
      cause: this.deathCause, time: this.runTime, actions: f.actions,
    });
    if (nb.distance || nb.score) this.audio.record();
    this.ui.refreshMenu();
  }

  // --------------------------------------------------------- event plumbing
  private wirePlayerEvents() {
    this.player.emit = (e: PlayerEvent) => {
      this.flow.event(e);
      this.audio.onEvent(e);
      this.fx.onEvent(e, this.player);
      this.cam.onEvent(e);
      this.model.onEvent(e);
      switch (e.t) {
        case 'smash':
          for (const v of this.views) for (const d of v.meshes.dynMeshes) if (d.collider === e.collider) d.mesh.visible = false;
          this.learn('smash');
          break;
        case 'jump': this.learn('jump'); break;
        case 'slideStart': this.learn('slide'); break;
        case 'wallrunStart': this.learn('wallrun'); break;
        case 'vault': this.learn('vault'); break;
        case 'grindStart': this.learn('grind'); break;
        case 'hit': this.ui.flash(); break;
        case 'pickup': {
          const d = POWERS[e.kind];
          this.audio.pickup();
          this.ui.popup(d.name, 'COLLECTED', '#' + d.color.toString(16).padStart(6, '0'));
          break;
        }
        case 'powerStart': {
          this.audio.powerStart(e.kind);
          this.model.setJet(e.kind === 'jetpack');
          this.ui.flash();
          this.cam.addTrauma(0.2);
          this.learn('power');
          break;
        }
        case 'powerEnd': this.audio.powerEnd(); this.model.setJet(false); break;
        case 'netSave':
          this.audio.netSave(); this.ui.flash(); this.ui.banner('SAFETY NET!', '#ff2bd6'); this.cam.addTrauma(0.4);
          break;
        case 'die': this.onDie(e.cause); break;
        default: break;
      }
    };
  }

  private learn(k: string) {
    const b = TUT_BITS[k];
    if (b && !(this.save.tutorial & b) && this.state === 'playing') { this.save.tutorial |= b; persistSave(this.save); }
  }

  private onAction(a: ActionInfo) {
    const col = ACTION_COLORS[a.name] ?? '#ffffff';
    this.ui.popup(a.label, '+' + a.points, col);
    this.ui.setActionLabel(a.label);
    if (a.mult > this.lastMult) { this.audio.combo(a.mult); this.ui.bumpCombo(); }
    this.lastMult = a.mult;
  }

  private onLost(why: string) {
    this.ui.popup('MOMENTUM LOST', why, '#ff5a3c');
    this.audio.lost();
    this.ui.flash();
    this.ui.setActionLabel('');
    this.lastMult = 1;
  }

  // ------------------------------------------------------------- main loop
  private loop = (t: number) => {
    requestAnimationFrame(this.loop);
    const raw = Math.min((t - this.last) / 1000, 0.05);
    this.last = t;
    if (!this.ready) return;
    this.frame(raw);
  };

  private makeInput(first: boolean): PlayerInput {
    const i = this.input;
    if (this.autopilot) {
      const b = this.bot.update(1 / 120, this.player, this.world, this.hazards);
      const pl = this.player;
      b.usePressed = !!pl.held && pl.held !== 'net' && !pl.power && pl.grounded;
      if (pl.power?.kind === 'jetpack') b.jumpHeld = pl.y < pl.safeY + 6;
      // the camera follows the bot's heading so corners look natural
      let d = b.yaw - this.input.yaw;
      while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      this.input.yaw += d * 0.08;
      b.yaw = this.input.yaw;
      return b;
    }
    const autoSprint = this.settings.autoSprint;
    const fw = i.isDown('forward'), bk = i.isDown('back');
    const sprintKey = i.isDown('sprint');
    const inp: PlayerInput = {
      moveX: (i.isDown('right') ? 1 : 0) - (i.isDown('left') ? 1 : 0),
      moveZ: (fw ? 1 : 0) - (bk ? 1 : 0),
      yaw: i.yaw,
      jumpHeld: i.isDown('jump'),
      jumpPressed: false,
      sprint: autoSprint ? !sprintKey : sprintKey,
      slideHeld: i.isDown('slide'),
      slidePressed: false,
      vaultPressed: false,
      usePressed: false,
    };
    if (first) {
      inp.usePressed = i.consume('power');
      inp.jumpPressed = i.consume('jump');
      inp.slidePressed = i.consume('slide');
      inp.vaultPressed = i.consume('vault');
    }
    return inp;
  }

  private frame(rawDt: number) {
    const p = this.player;
    // time scale (slow-mo on death)
    if (this.state === 'dead') { this.timeScale = damp(this.timeScale, 0.3, 4, rawDt); this.deathTimer += rawDt; } else this.timeScale = 1;
    const focus = p.power?.kind === 'focus' && this.state === 'playing';
    this.focusScale = damp(this.focusScale, focus ? 0.55 : 1, 8, rawDt);
    if (focus !== this.focusOn) { this.focusOn = focus; this.ui.setFocus(focus); }
    const dt = rawDt * this.timeScale * this.focusScale;
    this.time += rawDt;

    // FPS counter
    this.fpsAcc += rawDt; this.fpsN++;
    if (this.fpsAcc >= 0.5) {
      this.fpsShown = this.fpsN / this.fpsAcc; this.fpsAcc = 0; this.fpsN = 0;
      if (this.settings.showFps) this.ui.fps(`${Math.round(this.fpsShown)} FPS · ${this.renderer.info.render.calls} calls · ${(this.renderer.info.render.triangles / 1000).toFixed(0)}k tris · ${this.views.length} seg`);
    }

    const simulating = this.state === 'playing' || this.state === 'dead' || (this.state === 'countdown' && false);
    if (this.state === 'countdown') this.updateCountdown(rawDt);

    if (simulating) {
      // gather simple input snapshot, step sim in fixed-size slices
      const n = Math.max(1, Math.min(8, Math.ceil(dt / (1 / 120))));
      const h = dt / n;
      this.inputFirst = true;
      const playing = this.state === 'playing';
      const seg = this.loc.seg;
      if (playing) { this.clearD = clearAhead(this.world, this.progressS); this.clearSoft = clearAhead(this.world, this.progressS, true); }
      for (let i = 0; i < n; i++) {
        this.world.updateMovers(this.simTime, p.x, p.z);
        const inp = this.state === 'dead' ? this.deadInput() : this.makeInput(this.inputFirst);
        this.inputFirst = false;
        p.step(h, inp, this.world);
        this.flow.update(h, p);
        if (playing) this.hazards.step(h, p, this.world, { dist: this.distance, clear: this.clearD, clearSoft: this.clearSoft, fx: seg?.fx, fz: seg?.fz });
        this.simTime += h;
      }
      if (this.state === 'playing') this.updateRun(dt);
      if (this.state === 'dead') {
        if (this.deathTimer > 1.15 && this.ui.screen !== 'over') this.finishRun();
      }
    } else if (this.state === 'menu') {
      this.world.updateMovers(this.simTime += rawDt, p.x, p.z);
    }

    // camera input assist
    if (this.settings.cameraAssist && this.state === 'playing' && this.input.lookDelta < 0.001 && p.speed > 5) {
      const target = p.heading;
      let d = target - this.input.yaw;
      while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
      this.input.yaw += d * (1 - Math.exp(-0.6 * rawDt));
    }
    this.input.lookDelta = 0;

    this.streamWorld();
    this.updateVisuals(rawDt, dt);
    this.render();
  }

  private deadInput(): PlayerInput {
    return { moveX: 0, moveZ: 0, yaw: this.input.yaw, jumpHeld: false, jumpPressed: false, sprint: false, slideHeld: false, slidePressed: false, vaultPressed: false };
  }

  private updateCountdown(dt: number) {
    this.countdownT -= dt;
    if (this.countdownN > 0) {
      const n = Math.ceil(this.countdownT / 0.63);
      if (n !== this.countdownN && n >= 1 && n <= 3) { this.countdownN = n; this.ui.countdown(String(n)); this.audio.tick(-1); }
      else if (this.countdownN === 3 && this.lastCountdownShown !== 3) { this.lastCountdownShown = 3; this.ui.countdown('3'); this.audio.tick(-1); }
    }
    if (this.countdownT <= 0) { this.lastCountdownShown = 0; this.startPlaying(); }
  }
  private lastCountdownShown = 0;

  private updateRun(dt: number) {
    const p = this.player, f = this.flow;
    this.runTime += dt;
    this.distance = Math.max(this.distance, this.progressS - this.spawnS);
    f.distance = this.distance;
    // corners: reward carrying speed through them
    const leg = this.loc.seg?.leg ?? this.lastLeg;
    if (leg > this.lastLeg) {
      this.lastLeg = leg;
      if (p.grounded || p.state === 'air') f.carve(p.speed);
      this.learn('turn');
    }
    this.smoothSpeed = damp(this.smoothSpeed, p.speed, 0.6, dt);

    // stall detection
    if (this.distance > 10 && p.speed < 2.5 && p.grounded) this.stallT += dt; else this.stallT = Math.max(0, this.stallT - dt * 2);
    this.stalled = this.stallT > 1.6;
    if (this.stallT > 4.2) { this.deathCause = 'stall'; this.player.emit({ t: 'die', cause: 'stall' }); }

    // the collapse: a wave of destruction chasing the runner, faster the further they go
    {
      const dist = this.distance;
      const vc = 6 + 14 * (1 - Math.exp(-dist / 3200));
      const ramp = clamp((this.runTime - 5) / 5, 0, 1);
      this.collapseS += vc * ramp * dt;
      const maxGap = 150 - 70 * clamp(dist / 4000, 0, 1);
      if (this.progressS - this.collapseS > maxGap) this.collapseS = this.progressS - maxGap;
      const gap = this.progressS - this.collapseS;
      this.collapseGap = gap;
      if (gap < 1.5 && ramp > 0) { this.deathCause = 'collapse'; this.player.emit({ t: 'die', cause: 'collapse' }); return; }
      if (gap < 40 && this.time - this.lastRumble > 0.75) { this.lastRumble = this.time; this.audio.rumble(); }
      if (gap < 28) this.cam.addTrauma((28 - gap) / 28 * 0.012);
      const level = 1 + Math.floor(dist / 600);
      if (level > this.threatLevel) { this.threatLevel = level; if (level > 1) { this.ui.banner('THREAT LEVEL ' + level, '#ff5a3c'); this.audio.speedMilestone(); } }
      this.ui.setThreat(this.threatLevel, ((dist % 600) / 600) * 100, gap, gap < 45 && ramp > 0);
    }

    // records banners
    const pb = this.prevBest;
    if (!this.recordFlags.dist && pb.distance > 50 && this.distance > pb.distance) { this.recordFlags.dist = true; this.ui.banner('NEW DISTANCE RECORD', '#ffd23f'); this.audio.record(); }
    if (!this.recordFlags.speed && pb.speed > 5 && f.maxSpeed > pb.speed + 0.01) { this.recordFlags.speed = true; this.ui.banner('NEW SPEED RECORD', '#19e6ff'); this.audio.record(); }
    if (!this.recordFlags.combo && pb.combo >= 3 && f.maxMult > pb.combo) { this.recordFlags.combo = true; this.ui.banner('NEW COMBO RECORD x' + f.maxMult, '#ff2bd6'); this.audio.record(); }

    // tier popups
    if (f.tier > this.lastTier && f.tier >= 2) { this.ui.popup(FLOW_TIERS[f.tier], 'FLOW', '#ffd23f'); this.audio.speedMilestone(); }
    this.lastTier = f.tier;

    // HUD
    const hud: HudData = {
      dist: this.distance, best: this.prevBest.distance, speedKmh: p.speed * 3.6, maxKmh: f.maxSpeed * 3.6, flow: f.value, tier: FLOW_TIERS[f.tier], tierIdx: f.tier,
      mult: f.mult, chainPct: f.chain > 0 ? clamp((f.timer / 3.4) * 100, 0, 100) : 0, score: f.score, stalled: this.stalled,
    };
    this.ui.updateHud(hud);
    {
      const pw = p.power;
      const held = p.held;
      const key = (this.settings.bindings.power[0] ?? 'Q').replace(/^Key/, '').replace('Enter', 'ENTER');
      this.ui.updatePower(held, held ? POWERS[held].name : '', held ? POWERS[held].desc : '', pw ? { kind: pw.kind, name: POWERS[pw.kind].name, frac: clamp(pw.t / pw.dur, 0, 1) } : null, key);
    }
    this.updateTurnWarning();
    this.updateHints(dt);
    this.updatePrompt();
  }

  /** Big on-screen instruction for the hazard that arrives next. */
  private updatePrompt() {
    const t = this.hazards.threats(this.player, this.threatBuf)[0];
    if (!t || t.eta > 2.0 || this.state !== 'playing') { this.ui.actionPrompt(null); return; }
    switch (t.kind) {
      case 'volley': this.ui.actionPrompt(t.high ? 'SLIDE' : 'JUMP', t.high ? 'HIGH SHOT' : 'LOW SHOT', t.high ? '#19e6ff' : '#ffb23f'); break;
      case 'barrel': this.ui.actionPrompt('JUMP', 'BARREL · OR SIDESTEP', '#ff8a3c'); break;
      case 'shock': this.ui.actionPrompt('JUMP', 'SHOCK FLOOR', '#19e6ff'); break;
      default: this.ui.actionPrompt(t.side < 0 ? '\u25C0 DODGE' : t.side > 0 ? 'DODGE \u25B6' : 'DODGE', 'ORBITAL STRIKE', '#ff3b2b'); break;
    }
  }

  // ------------------------------------------------------- hazard events
  private onHazard(e: HazardEvent) {
    const p = this.player;
    switch (e.t) {
      case 'intro':
        this.ui.banner(HZ_NAME[e.kind], HZ_COLOR[e.kind]);
        this.ui.popup(HZ_TIP[e.kind], 'NEW HAZARD', HZ_COLOR[e.kind]);
        this.audio.hzWave();
        break;
      case 'wave': if (e.level > 1 || e.kinds.length > 1) this.audio.hzWave(); break;
      case 'charge': this.audio.hzCharge(e.high); break;
      case 'fire': this.audio.hzFire(e.high); break;
      case 'strikeWarn': this.audio.hzStrikeWarn(); break;
      case 'blast': {
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        const near = clamp(1 - (d - e.r) / 28, 0, 1);
        this.fx.blast(e.x, e.y, e.z, e.r);
        this.audio.hzBlast(near);
        this.cam.addTrauma(0.32 * near);
        break;
      }
      case 'barrel': this.audio.hzBarrel(); break;
      case 'shockWarn': this.audio.hzShockWarn(); break;
      case 'shockOn': this.audio.hzShockOn(); break;
      case 'dodge':
        this.flow.dodge(e.close);
        this.audio.hzDodge(e.close);
        this.fx.zap(e.x, e.y, e.z, e.kind === 'shock' ? 0x19e6ff : e.kind === 'strike' ? 0xff6a2b : 0xffd23f, e.close ? 18 : 8);
        break;
      case 'hit':
        this.ui.popup(HZ_NAME[e.kind], 'HIT', '#ff5a3c');
        this.fx.zap(e.x, e.y, e.z, 0xff5a3c, 20);
        break;
      default: break;
    }
  }

  /** Shows an arrow + distance while a corner is coming up. */
  private updateTurnWarning() {
    const ps = this.progressS;
    let best = Infinity, side = 0;
    for (const s of this.world.segments) {
      if (s.sEnd < ps - 2 || s.sStart > ps + 170) continue;
      for (const h of s.hints) {
        if (h.action !== 'turn') continue;
        const d = h.s - ps;
        if (d > -2 && d < best) { best = d; side = h.side ?? 0; }
      }
    }
    if (side && best < 150) this.ui.turnWarn(side, Math.max(0, best)); else this.ui.turnWarn(0, 0);
  }

  private updateHints(dt: number) {
    this.hintCooldown -= dt;
    if (this.hintCooldown > 0) return;
    this.hintCooldown = 0.15;
    const p = this.player, m = this.save.tutorial;
    let html: string | null = null;
    if (!(m & TUT_BITS.sprint)) {
      if (p.speed > 10) { this.save.tutorial |= TUT_BITS.sprint; persistSave(this.save); }
      else if (this.runTime > 0.5) html = 'HOLD <b>W</b> + <b>SHIFT</b> TO SPRINT';
    }
    if (!html && p.held && p.held !== 'net' && !p.power && !(m & TUT_BITS.power)) html = 'PRESS <b>' + (this.settings.bindings.power[0] ?? 'Q').replace(/^Key/, '') + '</b> TO USE YOUR POWERUP';
    if (!html && (m & 255) !== 255 && this.distance > 6) {
      const ps = this.progressS;
      for (const s of this.world.segments) {
        if (s.sEnd < ps - 5 || s.sStart > ps + 80) continue;
        for (const h of s.hints) {
          const ahead = h.s - ps;
          if (ahead < 0 || ahead > (h.action === 'turn' ? 75 : 26)) continue;
          const key = h.action === 'turn' ? 'turn' : h.action === 'jump' ? 'jump' : h.action === 'slide' ? 'slide' : h.action === 'wallrun' ? 'wallrun' : h.action === 'vault' ? 'vault' : h.action === 'grind' ? 'grind' : h.action === 'smash' ? 'smash' : null;
          if (!key || (m & TUT_BITS[key])) continue;
          const j = this.settings.bindings.jump[0] === 'Space' ? 'SPACE' : 'JUMP';
          html = ({
            jump: `PRESS <b>${j}</b> TO JUMP - HOLD FOR HEIGHT`,
            slide: 'HOLD <b>C</b> TO SLIDE UNDER THE BARRIER',
            wallrun: `JUMP BESIDE THE WALL TO <b>WALL-RUN</b> - PRESS <b>${j}</b> TO WALL-JUMP`,
            vault: 'RUN INTO LOW OBSTACLES TO <b>VAULT</b>',
            grind: `JUMP ONTO THE RAIL TO <b>GRIND</b> - <b>${j}</b> TO LEAVE`,
            smash: 'HIT GLASS AT SPEED TO <b>SMASH</b> THROUGH',
            turn: 'MOVE THE <b>MOUSE</b> TO TURN - OR HOLD <b>A</b> / <b>D</b>',
          } as Record<string, string>)[key];
          break;
        }
        if (html) break;
      }
    }
    this.ui.hint(html);
  }

  // ------------------------------------------------------------- visuals
  private groundBelow(): number {
    const p = this.player;
    const r = 0.3;
    const cs = this.world.query(p.x - r, p.x + r, p.z - r, p.z + r, this.tmpCand);
    let best = -Infinity;
    for (const c of cs) {
      const t = c.ramp ? topUnder(c, p.x, p.z, r) : c.maxY;
      if (t <= p.y + 0.5 && t > best) best = t;
    }
    return best;
  }
  private tmpCand: import('../sim/types').Collider[] = [];
  private tmpV = new THREE.Vector3();

  private updateVisuals(rawDt: number, dt: number) {
    const p = this.player;
    const menu = this.state === 'menu';
    const aspect = window.innerWidth / window.innerHeight;

    // pickups bob and spin; the collapse wall follows the line
    for (const v of this.views) for (const pv of v.pickups) this.pickupFactory.update(pv, this.time);
    this.updateCollapseWall();
    // moving platform meshes
    for (const v of this.views) {
      for (const d of v.meshes.dynMeshes) {
        if (d.mover) d.mesh.position.set(d.base.x + d.mover.ox, d.base.y + d.mover.oy, d.base.z + d.mover.oz);
      }
    }

    this.hview.update(this.hazards.hazards, this.time);

    this.cam.update(menu ? rawDt : Math.max(dt, rawDt * 0.25), p, this.input.yaw, this.input.pitch, this.world, aspect);
    this.model.update(rawDt * (this.state === 'dead' ? this.timeScale : 1), p, this.cam.menu.active ? this.cam.menuYaw : this.input.yaw, menu);

    // blob shadow
    const gy = this.groundBelow();
    if (gy > -1e8 && p.state !== 'dead') {
      const h = Math.max(0, p.y - gy);
      this.blob.visible = true;
      this.blob.position.set(p.x, gy + 0.03, p.z);
      const sc = clamp(1 - h * 0.08, 0.35, 1);
      this.blob.scale.set(sc, 1, sc);
      (this.blob.material as THREE.MeshBasicMaterial).opacity = clamp(0.42 - h * 0.03, 0.08, 0.42);
    } else this.blob.visible = false;

    // environment follows the player's progress through theme zones
    const blend = this.gen.themeBlend(this.progressS);
    const focus = this.tmpV.set(p.x, p.y, p.z);
    const groundTarget = p.safeY - 115;
    this.env.update(rawDt, this.time, blend, focus, this.cam.camera.position, groundTarget);
    this.audio.setTheme(blend[2] > 0.5 ? blend[1] : blend[0]);
    if (this.bloom) {
      const base = this.env.state.bloom * (0.38 + 0.3 * this.cam.speedFrac);
      this.bloom.strength = damp(this.bloom.strength, base, 4, rawDt);
    }

    // fx
    const pos = new THREE.Vector3(p.x, p.y, p.z);
    this.fx.update(menu ? 0 : dt, p, this.cam.camera.position, this.cam.speedFrac, { width: window.innerWidth, height: window.innerHeight * this.renderer.getPixelRatio(), fov: this.cam.camera.fov }, pos);
    this.fx.trail.mesh.visible = this.fx.trail.mesh.visible && !menu;
    this.powerFx(rawDt);
    this.drawSpeedLines(rawDt);

    // audio
    const inten = clamp(this.flow.value / 100 * 0.75 + this.cam.speedFrac * 0.35, 0, 1);
    this.audio.setIntensity(this.state === 'playing' ? inten : this.state === 'dead' ? 0.1 : 0);
    this.audio.update(rawDt, p, this.cam.speedFrac, this.state === 'playing' || this.state === 'dead');
  }

  /** Flames and sparks while a powerup is active. */
  private powerFx(dt: number) {
    const p = this.player;
    const pw = p.power;
    if (!pw || this.state !== 'playing') return;
    const R = Math.random;
    if (pw.kind === 'jetpack') {
      this.jetAcc += dt * (p.thrusting ? 120 : 30);
      while (this.jetAcc >= 1) {
        this.jetAcc -= 1;
        for (let i = 0; i < 2; i++) {
          this.model.nozzleWorld(i, this.tmpNoz);
          const v = this.tmpNoz, k = p.thrusting ? 1 : 0.4;
          this.fx.add.emit(v.x, v.y, v.z, -p.vx * 0.12 + (R() - 0.5) * 1.4, -(5 + R() * 5) * k, -p.vz * 0.12 + (R() - 0.5) * 1.4, 0.3, 0.34 + R() * 0.22, R() < 0.5 ? 0xffb23f : 0xff6a2b, 1, 2, 1.2);
        }
      }
      if (p.thrusting && this.time - this.lastJetSfx > 0.11) { this.lastJetSfx = this.time; this.audio.jetTick(); }
    } else if (pw.kind === 'turbo') {
      this.jetAcc += dt * 70;
      while (this.jetAcc >= 1) {
        this.jetAcc -= 1;
        this.fx.add.emit(p.x + (R() - 0.5) * 0.5, p.y + 0.1 + R() * 0.3, p.z + (R() - 0.5) * 0.5, -p.vx * 0.2 + (R() - 0.5) * 2, 0.5 + R() * 1.5, -p.vz * 0.2 + (R() - 0.5) * 2, 0.35, 0.18 + R() * 0.12, R() < 0.5 ? 0xffd23f : 0xff7a2b, 1, 6, 1.2);
      }
    }
  }

  private buildCollapseWall() {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vUv; uniform float uTime;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main(){
          float cols = floor(vUv.x * 90.0);
          float sp = 0.4 + h(vec2(cols, 1.0)) * 1.6;
          float t = fract(vUv.y * 2.5 - uTime * sp + h(vec2(cols, 2.0)));
          float a = smoothstep(0.0, 0.08, t) * (1.0 - t);
          float edge = smoothstep(0.55, 1.0, vUv.y);
          vec3 col = mix(vec3(1.0, 0.12, 0.3), vec3(1.0, 0.8, 0.25), t);
          gl_FragColor = vec4(col, clamp(a * 0.85 + edge * 0.4, 0.0, 1.0) * 0.8);
        }`,
    });
    this.collapseWall = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), mat);
    this.collapseWall.visible = false;
    this.collapseWall.frustumCulled = false;
    this.collapseWall.renderOrder = 3;
    this.scene.add(this.collapseWall);
  }

  private updateCollapseWall() {
    const w = this.collapseWall;
    if (this.state !== 'playing' && this.state !== 'dead') { w.visible = false; return; }
    const s = this.collapseS;
    for (const seg of this.world.segments) {
      if (s < seg.sStart || s > seg.sEnd) continue;
      const lz = seg.sOrigin - s;
      w.position.set(seg.ox + seg.lc * seg.ca + lz * seg.sa, seg.endY + 22, seg.oz - seg.lc * seg.sa + lz * seg.ca);
      w.rotation.y = Math.atan2(seg.fx, seg.fz);
      (w.material as THREE.ShaderMaterial).uniforms.uTime.value = this.time;
      w.visible = true;
      return;
    }
    w.visible = false;
  }

  private slPhase = 0;
  private drawSpeedLines(dt: number) {
    const cv = document.getElementById('speedlines') as HTMLCanvasElement;
    const ctx = cv.getContext('2d')!;
    const amount = this.settings.speedLines && (this.state === 'playing') ? clamp((this.cam.speedFrac - 0.35) / 0.5, 0, 1) : 0;
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (amount < 0.02) return;
    this.slPhase += dt * (1.6 + amount * 2.2);
    const cx = cv.width / 2, cy = cv.height / 2;
    const maxR = Math.hypot(cx, cy);
    ctx.lineCap = 'round';
    const N = 46;
    for (let i = 0; i < N; i++) {
      const seed = (i * 0.6180339) % 1;
      const ang = seed * Math.PI * 2 + i * 1.7;
      const ph = (this.slPhase * (0.7 + seed * 0.9) + seed * 5) % 1;
      const r0 = maxR * (0.52 + ph * 0.5);
      const len = maxR * (0.05 + 0.18 * seed) * (0.5 + amount);
      const a = Math.sin(ph * Math.PI) * 0.35 * amount;
      ctx.strokeStyle = `rgba(190,235,255,${a.toFixed(3)})`;
      ctx.lineWidth = 1 + seed * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * (r0 + len), cy + Math.sin(ang) * (r0 + len));
      ctx.stroke();
    }
  }

  private render() {
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.cam.camera);
  }
}
