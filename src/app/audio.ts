import type { Player, PlayerEvent } from '../sim/player';
import type { Settings } from './storage';
import { Surface } from '../sim/constants';
import { clamp, lerp } from '../sim/math';

const PENTA = [0, 2, 4, 7, 9];

interface Loop { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode }

/** Fully procedural WebAudio sound design: no asset files. */
export class AudioManager {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private musicBus!: GainNode;
  private amb!: GainNode;
  private noise!: AudioBuffer;
  private wind!: Loop;
  private slide!: Loop;
  private wall!: Loop;
  private grind!: Loop;
  private grindOsc!: OscillatorNode;
  private grindOscGain!: GainNode;
  private ambLoop!: Loop;
  private droneOsc!: OscillatorNode;
  private droneGain!: GainNode;
  private padA!: OscillatorNode;
  private padB!: OscillatorNode;
  private padFilter!: BiquadFilterNode;
  private padGain!: GainNode;
  private musicTimer = 0;
  private nextStep = 0;
  private step = 0;
  private bar = 0;
  private intensity = 0;
  private theme = 0;
  private ambTimer = 2;
  private t = 0;
  playingMusic = false;
  settings: Settings;

  constructor(settings: Settings) { this.settings = settings; }

  get ready() { return !!this.ctx; }

  /** Must be called from a user gesture. */
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master = ctx.createGain();
    this.sfx = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.amb = ctx.createGain();
    this.sfx.connect(this.master); this.musicBus.connect(this.master); this.amb.connect(this.master);
    this.master.connect(comp); comp.connect(ctx.destination);
    // noise buffer
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
    }
    const mkLoop = (type: BiquadFilterType, freq: number, q: number, bus: GainNode): Loop => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise; src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
      const gain = ctx.createGain(); gain.gain.value = 0;
      src.connect(filter); filter.connect(gain); gain.connect(bus);
      src.start(0, Math.random() * 1.5);
      return { src, filter, gain };
    };
    this.wind = mkLoop('bandpass', 600, 0.6, this.amb);
    this.slide = mkLoop('bandpass', 1500, 1.1, this.sfx);
    this.wall = mkLoop('bandpass', 2600, 2.5, this.sfx);
    this.grind = mkLoop('highpass', 3500, 0.7, this.sfx);
    this.ambLoop = mkLoop('lowpass', 300, 0.5, this.amb);
    this.grindOsc = ctx.createOscillator();
    this.grindOsc.type = 'sawtooth';
    this.grindOsc.frequency.value = 220;
    const gf = ctx.createBiquadFilter(); gf.type = 'bandpass'; gf.frequency.value = 1400; gf.Q.value = 3;
    this.grindOscGain = ctx.createGain(); this.grindOscGain.gain.value = 0;
    this.grindOsc.connect(gf); gf.connect(this.grindOscGain); this.grindOscGain.connect(this.sfx);
    this.grindOsc.start();
    this.droneOsc = ctx.createOscillator(); this.droneOsc.type = 'sawtooth'; this.droneOsc.frequency.value = 55;
    const df = ctx.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 160;
    this.droneGain = ctx.createGain(); this.droneGain.gain.value = 0;
    this.droneOsc.connect(df); df.connect(this.droneGain); this.droneGain.connect(this.amb);
    this.droneOsc.start();
    // pad
    this.padFilter = ctx.createBiquadFilter(); this.padFilter.type = 'lowpass'; this.padFilter.frequency.value = 500; this.padFilter.Q.value = 0.8;
    this.padGain = ctx.createGain(); this.padGain.gain.value = 0;
    this.padA = ctx.createOscillator(); this.padA.type = 'sawtooth'; this.padA.detune.value = -9;
    this.padB = ctx.createOscillator(); this.padB.type = 'sawtooth'; this.padB.detune.value = 9;
    this.padA.connect(this.padFilter); this.padB.connect(this.padFilter);
    this.padFilter.connect(this.padGain); this.padGain.connect(this.musicBus);
    this.padA.start(); this.padB.start();
    this.applySettings();
    this.nextStep = ctx.currentTime + 0.1;
    this.musicTimer = window.setInterval(() => this.musicTick(), 25);
  }

  applySettings() {
    if (!this.ctx) return;
    const s = this.settings;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, t, 0.03);
    this.sfx.gain.setTargetAtTime(s.sfx, t, 0.03);
    this.amb.gain.setTargetAtTime(s.sfx * 0.9, t, 0.03);
    this.musicBus.gain.setTargetAtTime(s.music, t, 0.03);
  }

  // --------------------------------------------------------------- one-shots
  private tone(freq: number, freqEnd: number, dur: number, type: OscillatorType, peak: number, delay = 0, bus?: GainNode) {
    const ctx = this.ctx; if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(bus ?? this.sfx);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  private burst(type: BiquadFilterType, f0: number, f1: number, q: number, dur: number, peak: number, delay = 0, atk = 0.004) {
    const ctx = this.ctx; if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.sfx);
    src.start(t0, Math.random() * 1.5); src.stop(t0 + dur + 0.03);
  }

  footstep(surface: number, speed: number) {
    if (!this.ctx) return;
    const v = clamp(0.3 + speed / 22, 0.3, 1);
    const r = 0.9 + Math.random() * 0.2;
    switch (surface) {
      case Surface.METAL:
        this.burst('bandpass', 2400 * r, 1800, 3, 0.1, 0.22 * v);
        this.tone(520 * r, 480, 0.14, 'sine', 0.05 * v);
        this.tone(95, 60, 0.07, 'sine', 0.12 * v);
        break;
      case Surface.WOOD:
        this.burst('lowpass', 800 * r, 500, 0.8, 0.09, 0.4 * v);
        this.tone(150 * r, 95, 0.09, 'triangle', 0.2 * v);
        break;
      case Surface.TECH:
        this.tone(760 * r, 640, 0.07, 'sine', 0.1 * v);
        this.burst('highpass', 3500, 3500, 0.7, 0.04, 0.12 * v);
        this.tone(100, 70, 0.06, 'sine', 0.1 * v);
        break;
      case Surface.WET:
        this.burst('bandpass', 1500 * r, 900, 0.7, 0.12, 0.3 * v);
        this.burst('highpass', 4200, 4200, 0.7, 0.06, 0.11 * v, 0.01);
        this.tone(85, 55, 0.07, 'sine', 0.14 * v);
        break;
      default:
        this.burst('lowpass', 1200 * r, 650, 0.8, 0.08, 0.38 * v);
        this.tone(95 * r, 58, 0.08, 'sine', 0.22 * v);
        this.burst('highpass', 3000, 3000, 0.5, 0.025, 0.06 * v);
    }
  }

  onEvent(e: PlayerEvent) {
    if (!this.ctx) return;
    switch (e.t) {
      case 'step': this.footstep(e.surface, e.speed); break;
      case 'jump':
        this.burst('highpass', 900, 3200, 0.7, 0.18, 0.13);
        this.tone(260, 520, 0.12, 'sine', 0.07);
        break;
      case 'land': {
        const k = clamp(e.impact / 24, 0.15, 1.2);
        this.tone(130, 38, 0.28, 'sine', 0.55 * k);
        this.burst('lowpass', 900, 250, 0.7, 0.2, 0.45 * k);
        if (e.quality === 'hard') { this.tone(70, 28, 0.5, 'sine', 0.7); this.burst('lowpass', 500, 150, 0.7, 0.4, 0.5); }
        if (e.quality === 'perfect') { this.tone(1046, 1568, 0.18, 'triangle', 0.1); }
        if (e.quality === 'roll') { this.burst('bandpass', 2200, 700, 1, 0.3, 0.3); this.tone(660, 990, 0.16, 'triangle', 0.08); }
        break;
      }
      case 'slideStart': this.burst('bandpass', 2600, 800, 1, 0.35, 0.28); if (e.landing) this.tone(700, 1400, 0.2, 'triangle', 0.09); break;
      case 'wallrunStart': this.burst('bandpass', 3200, 1800, 2, 0.2, 0.3); this.tone(300, 220, 0.12, 'sine', 0.12); break;
      case 'wallJump': this.burst('highpass', 1000, 4000, 0.8, 0.25, 0.25); this.tone(300, 720, 0.18, 'square', 0.04); break;
      case 'vault': this.burst('bandpass', 500, 2200, 1, 0.26, 0.28); this.burst('lowpass', 800, 400, 1, 0.08, 0.3, 0.1); break;
      case 'grindStart': this.tone(1300, 1000, 0.2, 'triangle', 0.1); this.burst('bandpass', 5000, 4000, 2, 0.15, 0.3); break;
      case 'grindEnd': this.burst('highpass', 3000, 6000, 0.7, 0.15, 0.12); break;
      case 'hit': this.burst('lowpass', 700, 150, 0.7, 0.35, 0.7); this.tone(80, 32, 0.4, 'sine', 0.7); break;
      case 'smash':
        this.burst('highpass', 4500, 6500, 0.6, 0.4, 0.4);
        for (let i = 0; i < 14; i++) this.tone(2800 + Math.random() * 4600, 2400 + Math.random() * 2000, 0.12 + Math.random() * 0.2, 'sine', 0.05 + Math.random() * 0.05, Math.random() * 0.35);
        this.tone(110, 50, 0.2, 'sine', 0.3);
        break;
      case 'boost': this.burst('bandpass', 500, 3000, 1, 0.35, 0.3); this.tone(300, 1300, 0.3, 'sawtooth', 0.05); break;
      case 'stumble': this.burst('lowpass', 500, 200, 0.7, 0.25, 0.3); break;
      case 'die': this.tone(260, 40, 1.1, 'sawtooth', 0.12); this.burst('lowpass', 1200, 100, 0.7, 1.0, 0.3); break;
      default: break;
    }
  }

  // UI & feedback ------------------------------------------------------------
  click() { this.tone(660, 990, 0.07, 'triangle', 0.16); }
  hover() { this.tone(520, 560, 0.04, 'sine', 0.05); }
  back() { this.tone(520, 330, 0.09, 'triangle', 0.14); }
  start() { this.tone(220, 660, 0.35, 'sawtooth', 0.12); this.tone(440, 1320, 0.35, 'triangle', 0.1, 0.05); this.burst('highpass', 800, 5000, 0.8, 0.4, 0.25); }
  tick(n: number) { this.tone(n > 0 ? 880 : 520, n > 0 ? 880 : 520, 0.12, 'square', 0.07); }
  combo(mult: number) {
    const i = Math.max(0, mult - 2);
    const semis = PENTA[i % 5] + 12 * Math.floor(i / 5);
    const f = 523.25 * Math.pow(2, semis / 12);
    this.tone(f, f, 0.22, 'triangle', 0.12);
    this.tone(f * 2, f * 2, 0.12, 'sine', 0.04, 0.03);
  }
  lost() { this.tone(300, 110, 0.4, 'sawtooth', 0.1); this.tone(200, 80, 0.4, 'square', 0.05); this.burst('lowpass', 900, 200, 0.7, 0.3, 0.22); }
  record() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => { this.tone(f, f, 0.35, 'triangle', 0.13, i * 0.08); this.tone(f * 2, f * 2, 0.2, 'sine', 0.04, i * 0.08); });
  }
  pickup() { this.tone(660, 990, 0.12, 'triangle', 0.14); this.tone(880, 1320, 0.14, 'triangle', 0.12, 0.07); this.tone(1320, 1760, 0.2, 'sine', 0.1, 0.14); }
  powerStart(kind: string) {
    if (kind === 'jetpack') { this.burst('lowpass', 1800, 300, 0.8, 0.9, 0.3); this.tone(120, 360, 0.6, 'sawtooth', 0.08); }
    else if (kind === 'turbo') { this.burst('bandpass', 400, 5000, 1.2, 0.7, 0.3); this.tone(180, 900, 0.5, 'sawtooth', 0.1); this.tone(360, 1500, 0.5, 'square', 0.05, 0.05); }
    else if (kind === 'springs') { this.tone(300, 900, 0.18, 'square', 0.1); this.tone(500, 1400, 0.2, 'triangle', 0.1, 0.1); }
    else { this.tone(900, 300, 0.7, 'sine', 0.12); this.burst('lowpass', 2000, 200, 0.7, 0.6, 0.18); }
  }
  powerEnd() { this.tone(500, 200, 0.25, 'triangle', 0.08); }
  netSave() { this.tone(300, 1200, 0.4, 'sawtooth', 0.1); this.tone(600, 1800, 0.45, 'triangle', 0.1, 0.08); this.burst('highpass', 1200, 5000, 0.8, 0.4, 0.25); }
  jetTick() { this.burst('lowpass', 1400, 500, 0.7, 0.14, 0.12, 0, 0.01); }
  // ----- action-event hazards
  /** A new wave of hazards: short klaxon. */
  hzWave() { this.tone(520, 520, 0.09, 'square', 0.06); this.tone(390, 390, 0.12, 'square', 0.06, 0.11); }
  /** Drone charging a shot: low shot = low beep, high shot = high beep. */
  hzCharge(high: boolean) { const f = high ? 1480 : 520; this.tone(f * 0.7, f, 0.16, 'square', 0.07); }
  hzFire(high: boolean) { this.tone(high ? 1900 : 900, high ? 600 : 220, 0.2, 'sawtooth', 0.09); this.burst('bandpass', 3200, 900, 2, 0.16, 0.18); }
  hzStrikeWarn() { this.tone(300, 700, 0.5, 'sawtooth', 0.05); this.tone(300, 700, 0.5, 'sine', 0.07, 0.01); }
  hzBlast(near: number) { const k = 0.35 + 0.65 * near; this.tone(120, 30, 0.6, 'sine', 0.6 * k); this.burst('lowpass', 1800, 120, 0.7, 0.55, 0.5 * k); this.burst('highpass', 2500, 5000, 0.8, 0.25, 0.2 * k); }
  hzBarrel() { this.burst('lowpass', 220, 90, 0.7, 0.5, 0.22); this.tone(70, 55, 0.45, 'sine', 0.16); }
  hzShockWarn() { this.tone(180, 180, 0.35, 'sawtooth', 0.04); this.tone(185, 185, 0.35, 'sawtooth', 0.04, 0.01); }
  hzShockOn() { this.burst('highpass', 1500, 7000, 0.8, 0.3, 0.22); this.tone(95, 95, 0.4, 'sawtooth', 0.09); this.tone(2400, 900, 0.12, 'square', 0.04); }
  hzDodge(close: boolean) { this.burst('bandpass', 1400, 3800, 1.2, close ? 0.28 : 0.2, close ? 0.3 : 0.18); if (close) this.tone(880, 1760, 0.14, 'triangle', 0.1); }
  rumble() { this.burst('lowpass', 160, 60, 0.7, 0.35, 0.16, 0, 0.03); this.tone(46, 38, 0.3, 'sine', 0.1); }
  speedMilestone() { this.tone(400, 1200, 0.3, 'sawtooth', 0.05); this.burst('bandpass', 1000, 4000, 1.2, 0.3, 0.2); }

  // --------------------------------------------------------------- per-frame
  setTheme(id: number) { this.theme = id; }
  setIntensity(v: number) { this.intensity = v; }

  update(dt: number, p: Player, speedFrac: number, playing: boolean) {
    const ctx = this.ctx; if (!ctx) return;
    this.t += dt;
    const now = ctx.currentTime;
    const s = p.speed;
    const sp = clamp((s - 2) / 26, 0, 1);
    const falling = p.state === 'air' && p.vy < -8 ? clamp((-p.vy - 8) / 30, 0, 0.5) : 0;
    const windG = playing ? Math.pow(clamp(sp + falling, 0, 1), 1.4) * 0.5 : 0;
    this.wind.gain.gain.setTargetAtTime(windG, now, 0.08);
    this.wind.filter.frequency.setTargetAtTime(300 + 2600 * sp + falling * 1500, now, 0.08);
    const sliding = playing && p.sliding && p.grounded;
    this.slide.gain.gain.setTargetAtTime(sliding ? clamp(s / 18, 0.1, 0.5) * 0.7 : 0, now, 0.04);
    this.slide.filter.frequency.setTargetAtTime(900 + s * 60, now, 0.05);
    const wr = playing && p.state === 'wallrun';
    this.wall.gain.gain.setTargetAtTime(wr ? (0.22 + 0.12 * Math.sin(this.t * 38)) * clamp(s / 14, 0.4, 1) : 0, now, 0.03);
    this.wall.filter.frequency.setTargetAtTime(2200 + s * 50, now, 0.05);
    const gr = playing && p.state === 'grind';
    this.grind.gain.gain.setTargetAtTime(gr ? 0.3 : 0, now, 0.03);
    this.grindOscGain.gain.setTargetAtTime(gr ? 0.045 : 0, now, 0.03);
    this.grindOsc.frequency.setTargetAtTime(160 + s * 9, now, 0.06);

    // ambience per theme
    const cfg = AMB[this.theme] ?? AMB[0];
    this.ambLoop.filter.frequency.setTargetAtTime(cfg.f, now, 0.6);
    this.ambLoop.gain.gain.setTargetAtTime(cfg.g, now, 0.6);
    this.droneOsc.frequency.setTargetAtTime(cfg.drone, now, 0.5);
    this.droneGain.gain.setTargetAtTime(cfg.droneG, now, 0.6);
    this.ambTimer -= dt;
    if (this.ambTimer <= 0 && playing) {
      this.ambTimer = 2 + Math.random() * 5;
      if (cfg.blip === 'drip') { this.tone(1200 + Math.random() * 600, 700, 0.12, 'sine', 0.05); }
      else if (cfg.blip === 'clank') { this.tone(180 + Math.random() * 90, 120, 0.3, 'square', 0.025); this.burst('bandpass', 1800, 900, 3, 0.2, 0.05); }
      else if (cfg.blip === 'horn') { this.tone(220, 220, 0.5, 'sawtooth', 0.012); }
      else if (cfg.blip === 'chime') { this.tone(1500 + Math.random() * 900, 1500, 0.8, 'sine', 0.025); }
    }
    void speedFrac;
  }

  // ------------------------------------------------------------------ music
  private musicTick() {
    const ctx = this.ctx; if (!ctx || ctx.state !== 'running') return;
    const inten = this.intensity;
    const bpm = lerp(100, 142, inten);
    const stepDur = 60 / bpm / 4;
    const ahead = ctx.currentTime + 0.14;
    const root = [45, 43, 41, 47, 48, 45, 40, 50][this.theme] ?? 45;
    const CH = [0, 8, 3, 10];
    const chord = CH[Math.floor(this.bar / 2) % 4];
    const minor = chord === 0;
    const mf = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
    // pad follows chord
    this.padA.frequency.setTargetAtTime(mf(root + 12 + chord), ctx.currentTime, 0.4);
    this.padB.frequency.setTargetAtTime(mf(root + 12 + chord + (minor ? 7 : 7)), ctx.currentTime, 0.4);
    this.padFilter.frequency.setTargetAtTime(380 + 1600 * inten, ctx.currentTime, 0.3);
    this.padGain.gain.setTargetAtTime(this.playingMusic ? 0.05 + 0.04 * inten : 0.045, ctx.currentTime, 0.5);
    while (this.nextStep < ahead) {
      const t = this.nextStep;
      if (this.playingMusic) this.musicStep(t, this.step, inten, root + chord, minor, mf);
      this.nextStep += stepDur;
      this.step = (this.step + 1) % 16;
      if (this.step === 0) this.bar++;
    }
  }

  private musicStep(t: number, st: number, inten: number, rootM: number, minor: boolean, mf: (m: number) => number) {
    const ctx = this.ctx!;
    const kick = (vol: number) => {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.connect(g); g.connect(this.musicBus); o.start(t); o.stop(t + 0.22);
    };
    const hat = (vol: number, open = false) => {
      const src = ctx.createBufferSource(); src.buffer = this.noise;
      const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
      const g = ctx.createGain(); const d = open ? 0.12 : 0.04;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      src.connect(f); f.connect(g); g.connect(this.musicBus); src.start(t, Math.random()); src.stop(t + d + 0.02);
    };
    const note = (m: number, dur: number, vol: number, type: OscillatorType, cutoff: number) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = mf(m);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(cutoff, t); f.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.25), t + dur);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(f); f.connect(g); g.connect(this.musicBus); o.start(t); o.stop(t + dur + 0.02);
    };
    if (st === 0 || st === 8) kick(0.32 + 0.1 * inten);
    if (inten > 0.28 && (st === 4 || st === 12)) kick(0.26);
    if (st === 4 || st === 12) hat(0.04 + 0.04 * inten, false);
    if (inten > 0.3 && st % 2 === 0) hat(0.03 + 0.03 * inten);
    if (inten > 0.55 && st % 4 === 2) hat(0.05, true);
    if (inten > 0.2 && [0, 3, 6, 8, 11, 14].includes(st)) note(rootM - 12, 0.2, 0.12 + 0.05 * inten, 'sawtooth', 300 + 900 * inten);
    if (inten > 0.55) {
      const tones = minor ? [0, 3, 7, 12] : [0, 4, 7, 12];
      note(rootM + 12 + tones[(st + (st >> 2)) % 4], 0.12, 0.035 + 0.02 * inten, 'square', 1500 + 2200 * inten);
    }
  }
}

const AMB: Record<number, { f: number; g: number; drone: number; droneG: number; blip: string }> = {
  0: { f: 500, g: 0.05, drone: 55, droneG: 0.012, blip: 'horn' },
  1: { f: 260, g: 0.09, drone: 49, droneG: 0.03, blip: 'clank' },
  2: { f: 1400, g: 0.08, drone: 55, droneG: 0.01, blip: 'drip' },
  3: { f: 700, g: 0.04, drone: 62, droneG: 0.012, blip: 'clank' },
  4: { f: 900, g: 0.06, drone: 73, droneG: 0.008, blip: 'chime' },
  5: { f: 380, g: 0.09, drone: 58, droneG: 0.012, blip: 'horn' },
  6: { f: 220, g: 0.07, drone: 41, droneG: 0.03, blip: 'drip' },
  7: { f: 1100, g: 0.03, drone: 82, droneG: 0.014, blip: 'chime' },
};
