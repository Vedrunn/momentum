import { OUTFITS, TRAILS, LAND_FX, START_ENVS, type Req } from './cosmetics';
import { DEFAULT_BINDINGS, levelProgress, meets, statValue, type Action, type Save, type Settings } from './storage';

export type ScreenId = 'menu' | 'records' | 'custom' | 'settings' | 'controls' | 'pause' | 'over' | 'none';

export interface UiHooks {
  play(): void;
  resume(): void;
  restart(): void;
  toMenu(): void;
  select(kind: 'outfit' | 'trail' | 'land' | 'env', id: string): void;
  settingsChanged(): void;
  camera(mode: 'menu' | 'custom'): void;
  captureLock(): void;
  click(): void;
  hover(): void;
  back(): void;
}

export interface HudData {
  dist: number; best: number; speedKmh: number; maxKmh: number; flow: number; tier: string; tierIdx: number;
  mult: number; chainPct: number; score: number; stalled: boolean;
}

export interface OverStats {
  distance: number; maxSpeedKmh: number; combo: number; score: number;
  prev: { distance: number; speed: number; combo: number; score: number };
  newBest: { distance: boolean; speed: boolean; combo: boolean; score: boolean };
  unlocked: string[];
  xp: number; cause: string; time: number; actions: number;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KEY_NAMES: Record<string, string> = {
  Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'ESC', Enter: 'ENTER', Tab: 'TAB', Backquote: '`',
};
const keyName = (c: string) => KEY_NAMES[c] ?? c.replace(/^Key/, '').replace(/^Digit/, '').toUpperCase();
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

const ACTION_LABELS: Record<Action, [string, string]> = {
  forward: ['MOVE FORWARD', 'Run in the direction the camera faces'],
  back: ['MOVE BACK / BRAKE', 'Slow down hard'],
  left: ['STRAFE LEFT', ''],
  right: ['STRAFE RIGHT', ''],
  jump: ['JUMP / WALL-JUMP', 'Hold for height. Press near a wall to wall-jump'],
  sprint: ['SPRINT', 'Hold to build speed past jogging'],
  slide: ['SLIDE', 'Slide under barriers and keep your speed'],
  vault: ['VAULT / CLAMBER', 'Contextual - vaulting is also automatic'],
  power: ['USE POWERUP', 'Activate the item you are holding (SAFETY NET works by itself)'],
  restart: ['RESTART RUN', ''],
  pause: ['PAUSE', ''],
};

type Row =
  | { t: 'sec'; label: string }
  | { t: 'range'; key: keyof Settings; label: string; min: number; max: number; step: number; f: (v: number) => string }
  | { t: 'toggle'; key: keyof Settings; label: string }
  | { t: 'seg'; key: keyof Settings; label: string; opts: string[] };

const SETTING_ROWS: Row[] = [
  { t: 'sec', label: 'CONTROLS' },
  { t: 'range', key: 'sensitivity', label: 'MOUSE SENSITIVITY', min: 0.2, max: 3, step: 0.05, f: (v) => v.toFixed(2) + 'x' },
  { t: 'toggle', key: 'invertY', label: 'INVERT Y AXIS' },
  { t: 'toggle', key: 'autoSprint', label: 'AUTO-SPRINT' },
  { t: 'toggle', key: 'cameraAssist', label: 'CAMERA ASSIST (SELF-CENTRE)' },
  { t: 'sec', label: 'CAMERA & VISUALS' },
  { t: 'range', key: 'fov', label: 'FIELD OF VIEW', min: 60, max: 100, step: 1, f: (v) => v + '°' },
  { t: 'range', key: 'shake', label: 'CAMERA SHAKE', min: 0, max: 1, step: 0.05, f: (v) => Math.round(v * 100) + '%' },
  { t: 'toggle', key: 'speedLines', label: 'SPEED LINES & WIND' },
  { t: 'seg', key: 'quality', label: 'GRAPHICS QUALITY', opts: ['low', 'medium', 'high'] },
  { t: 'toggle', key: 'showFps', label: 'SHOW FPS' },
  { t: 'sec', label: 'AUDIO' },
  { t: 'range', key: 'master', label: 'MASTER VOLUME', min: 0, max: 1, step: 0.01, f: (v) => Math.round(v * 100) + '%' },
  { t: 'range', key: 'sfx', label: 'EFFECTS VOLUME', min: 0, max: 1, step: 0.01, f: (v) => Math.round(v * 100) + '%' },
  { t: 'range', key: 'music', label: 'MUSIC VOLUME', min: 0, max: 1, step: 0.01, f: (v) => Math.round(v * 100) + '%' },
  { t: 'toggle', key: 'muted', label: 'MUTE ALL AUDIO' },
];

export class UI {
  screen: ScreenId = 'menu';
  private stack: ScreenId[] = [];
  private popCount = 0;
  private lastHud: Partial<Record<string, string>> = {};
  private tab: 'outfit' | 'trail' | 'land' | 'env' = 'outfit';
  private listening: { action: Action; slot: number; btn: HTMLElement } | null = null;
  settingsFrom: ScreenId = 'menu';

  constructor(private settings: Settings, private save: Save, private hooks: UiHooks) {
    document.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
      el.addEventListener('click', () => this.handleAct(el.dataset.act!));
      el.addEventListener('mouseenter', () => hooks.hover());
    });
    $('screen-lock').addEventListener('click', () => hooks.captureLock());
    window.addEventListener('keydown', (e) => this.rebindKey(e), true);
  }

  private handleAct(a: string) {
    switch (a) {
      case 'play': this.hooks.click(); this.hooks.play(); break;
      case 'records': this.hooks.click(); this.go('records'); break;
      case 'custom': this.hooks.click(); this.go('custom'); break;
      case 'settings': this.hooks.click(); this.settingsFrom = 'menu'; this.go('settings'); break;
      case 'controls': this.hooks.click(); this.go('controls'); break;
      case 'back': this.hooks.back(); this.go(this.settingsFrom === 'pause' && this.screen === 'settings' ? 'pause' : 'menu'); break;
      case 'resume': this.hooks.click(); this.hooks.resume(); break;
      case 'restart': this.hooks.click(); this.hooks.restart(); break;
      case 'pause-settings': this.hooks.click(); this.settingsFrom = 'pause'; this.go('settings'); break;
      case 'menu': this.hooks.click(); this.hooks.toMenu(); break;
    }
  }

  go(id: ScreenId) {
    this.screen = id;
    for (const s of ['menu', 'records', 'custom', 'settings', 'controls', 'pause', 'over', 'lock']) {
      $('screen-' + s).classList.toggle('hidden', s !== id);
    }
    if (id === 'menu') { this.refreshMenu(); this.hooks.camera('menu'); }
    if (id === 'records') { this.buildRecords(); this.hooks.camera('menu'); }
    if (id === 'custom') { this.buildCustom(); this.hooks.camera('custom'); }
    if (id === 'settings') { this.buildSettings(); this.hooks.camera('menu'); }
    if (id === 'controls') { this.buildControls(); this.hooks.camera('menu'); }
  }

  showLock(on: boolean) { $('screen-lock').classList.toggle('hidden', !on); }
  hideAll() { for (const s of ['menu', 'records', 'custom', 'settings', 'controls', 'pause', 'over', 'lock']) $('screen-' + s).classList.add('hidden'); this.screen = 'none'; }
  showHud(on: boolean) { $('hud').classList.toggle('hidden', !on); if (!on) { $('hint').classList.add('hidden'); this.actionPrompt(null); this.turnWarn(0, 0); this.updatePower(null, '', '', null, ''); this.setFocus(false); $('collapse-vig').style.opacity = '0'; this.lastThreat = ''; } }
  vignette(on: boolean) { $('vignette').style.opacity = on ? '1' : '0.5'; }
  loaded() { $('loading').classList.add('done'); setTimeout(() => $('loading').remove(), 700); }

  // ------------------------------------------------------------- menu data
  refreshMenu() {
    const lp = levelProgress(this.save.xp);
    $('m-level').textContent = 'LV ' + lp.level;
    $('m-xp').style.width = Math.min(100, (lp.cur / lp.next) * 100) + '%';
    $('m-best-d').textContent = fmt(this.save.best.distance) + ' m';
    $('m-best-s').textContent = Math.round(this.save.best.speed * 3.6) + ' km/h';
    $('m-best-c').textContent = 'x' + this.save.best.combo;
  }

  // ---------------------------------------------------------------- records
  buildRecords() {
    const s = this.save;
    const lp = levelProgress(s.xp);
    const mins = Math.floor(s.totals.time / 60);
    const card = (l: string, v: string, u: string, hl = false) => `<div class="rec ${hl ? 'hl' : ''}"><small>${l}</small><b>${v}<em>${u}</em></b></div>`;
    $('records-body').innerHTML =
      `<div class="sec">PERSONAL BESTS</div>` +
      card('LONGEST DISTANCE', fmt(s.best.distance), 'm', true) +
      card('HIGHEST SPEED', Math.round(s.best.speed * 3.6) + '', 'km/h', true) +
      card('BEST COMBO', 'x' + s.best.combo, '', true) +
      card('BEST RUN SCORE', fmt(s.best.score), 'pts', true) +
      `<div class="sec">LIFETIME</div>` +
      card('TOTAL DISTANCE', fmt(s.totals.distance), 'm') +
      card('PARKOUR ACTIONS', fmt(s.totals.actions), '') +
      card('RUNS', fmt(s.totals.runs), '') +
      card('TIME RUNNING', mins >= 60 ? Math.floor(mins / 60) + 'h ' + (mins % 60) : mins + '', mins >= 60 ? 'm' : 'min') +
      card('LEVEL', String(lp.level), `· ${fmt(lp.cur)} / ${fmt(lp.next)} XP`);
  }

  // -------------------------------------------------------------- customize
  buildCustom() {
    const tabs = $('custom-tabs');
    const defs: [typeof this.tab, string][] = [['outfit', 'OUTFIT'], ['trail', 'TRAIL'], ['land', 'LANDING FX'], ['env', 'START ZONE']];
    tabs.innerHTML = '';
    for (const [id, label] of defs) {
      const b = document.createElement('button');
      b.textContent = label;
      b.className = id === this.tab ? 'on' : '';
      b.onclick = () => { this.tab = id; this.hooks.click(); this.buildCustom(); };
      tabs.appendChild(b);
    }
    const body = $('custom-body');
    body.innerHTML = '';
    const items: { id: string; name: string; req: Req; sw?: number[]; sub?: string }[] =
      this.tab === 'outfit' ? OUTFITS.map((o) => ({ id: o.id, name: o.name, req: o.req, sw: [o.top, o.pants, o.accent] }))
        : this.tab === 'trail' ? TRAILS.map((o) => ({ id: o.id, name: o.name, req: o.req, sw: o.width ? (o.rainbow ? [0xff4040, 0xffd23f, 0x40ff80, 0x4090ff] : o.colors) : [0x222222] }))
          : this.tab === 'land' ? LAND_FX.map((o) => ({ id: o.id, name: o.name, req: o.req, sw: [o.color] }))
            : START_ENVS.map((o) => ({ id: o.id, name: o.name, req: o.req }));
    const sel = this.save.selected[this.tab];
    for (const it of items) {
      const unlocked = meets(this.save, it.req);
      const el = document.createElement('div');
      el.className = 'item' + (unlocked ? '' : ' locked') + (sel === it.id ? ' sel' : '');
      const isNew = unlocked && !this.save.seen.includes(it.id);
      const prog = !unlocked && it.req.stat !== 'none' ? Math.min(99, Math.floor((statValue(this.save, it.req.stat) / it.req.value) * 100)) : 0;
      el.innerHTML = `${sel === it.id ? '<span class="tag">EQUIPPED</span>' : isNew ? '<span class="tag new">NEW</span>' : unlocked ? '' : '<span class="tag lock">LOCKED</span>'}
        <b>${it.name}</b>
        ${it.sw ? `<div class="sw">${it.sw.map((c) => `<i style="background:${hex(c)}"></i>`).join('')}</div>` : ''}
        <small>${unlocked ? (it.req.stat === 'none' ? 'DEFAULT' : 'UNLOCKED') : it.req.text.toUpperCase() + ` · ${prog}%`}</small>`;
      el.onmouseenter = () => this.hooks.hover();
      el.onclick = () => {
        if (!unlocked) { this.hooks.back(); el.animate([{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], { duration: 180 }); return; }
        this.hooks.click();
        if (!this.save.seen.includes(it.id)) this.save.seen.push(it.id);
        this.hooks.select(this.tab, it.id);
        this.buildCustom();
      };
      body.appendChild(el);
    }
  }

  // --------------------------------------------------------------- settings
  buildSettings() {
    const body = $('settings-body');
    body.innerHTML = '';
    const s = this.settings as unknown as Record<string, unknown>;
    for (const r of SETTING_ROWS) {
      if (r.t === 'sec') { const d = document.createElement('div'); d.className = 'sec'; d.style.margin = '14px 0 2px'; d.textContent = r.label; d.style.color = 'var(--cyan)'; d.style.fontSize = '11px'; d.style.letterSpacing = '0.34em'; d.style.fontWeight = '800'; body.appendChild(d); continue; }
      const row = document.createElement('div');
      row.className = 'set';
      const label = document.createElement('label');
      label.textContent = r.label;
      row.appendChild(label);
      if (r.t === 'range') {
        const inp = document.createElement('input');
        inp.type = 'range'; inp.min = String(r.min); inp.max = String(r.max); inp.step = String(r.step);
        inp.value = String(s[r.key]);
        const out = document.createElement('output');
        out.textContent = r.f(Number(inp.value));
        inp.oninput = () => { s[r.key] = Number(inp.value); out.textContent = r.f(Number(inp.value)); this.hooks.settingsChanged(); };
        inp.onchange = () => this.hooks.click();
        row.append(inp, out);
      } else if (r.t === 'toggle') {
        const tg = document.createElement('div');
        tg.className = 'tog' + (s[r.key] ? ' on' : '');
        tg.onclick = () => { s[r.key] = !s[r.key]; tg.classList.toggle('on', !!s[r.key]); this.hooks.click(); this.hooks.settingsChanged(); };
        row.append(tg, document.createElement('span'));
      } else {
        const seg = document.createElement('div');
        seg.className = 'seg';
        for (const o of r.opts) {
          const b = document.createElement('button');
          b.textContent = o.toUpperCase();
          b.className = s[r.key] === o ? 'on' : '';
          b.onclick = () => { s[r.key] = o; seg.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); this.hooks.click(); this.hooks.settingsChanged(); };
          seg.appendChild(b);
        }
        row.append(seg, document.createElement('span'));
      }
      body.appendChild(row);
    }
  }

  // --------------------------------------------------------------- controls
  buildControls() {
    const body = $('controls-body');
    body.innerHTML = '';
    const order: Action[] = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'slide', 'vault', 'restart', 'pause'];
    for (const a of order) {
      const row = document.createElement('div');
      row.className = 'kb';
      row.innerHTML = `<div>${ACTION_LABELS[a][0]}<small>${ACTION_LABELS[a][1]}</small></div>`;
      for (let slot = 0; slot < 2; slot++) {
        const b = document.createElement('button');
        b.className = 'key';
        b.textContent = this.settings.bindings[a][slot] ? keyName(this.settings.bindings[a][slot]) : '—';
        b.onclick = () => {
          this.hooks.click();
          if (this.listening) this.listening.btn.classList.remove('listen');
          this.listening = { action: a, slot, btn: b };
          b.classList.add('listen'); b.textContent = 'PRESS A KEY';
        };
        row.appendChild(b);
      }
      body.appendChild(row);
    }
    const help = document.createElement('div');
    help.className = 'helpline';
    help.innerHTML = `Click a key slot, then press the key you want (Esc cancels). <b>Mouse</b> aims the camera.<br>
      <b>Wall-run</b> happens automatically when you are airborne beside a lit wall and holding forward. <b>Rail grind</b> happens automatically when you land on a rail. Press <b>${keyName(this.settings.bindings.jump[0])}</b> to jump off either one.<br>
      Tip: <b>Ctrl+W</b> closes browser tabs - that is why slide defaults to <b>C</b>.`;
    body.appendChild(help);
    const rs = document.createElement('button');
    rs.className = 'x reset';
    rs.textContent = 'RESET TO DEFAULTS';
    rs.onclick = () => { this.settings.bindings = JSON.parse(JSON.stringify(DEFAULT_BINDINGS)); this.hooks.settingsChanged(); this.hooks.click(); this.buildControls(); };
    body.appendChild(rs);
  }

  private rebindKey(e: KeyboardEvent) {
    if (!this.listening) return;
    e.preventDefault(); e.stopPropagation();
    const L = this.listening;
    this.listening = null;
    if (e.code !== 'Escape') {
      // remove duplicate use of this key
      for (const a of Object.keys(this.settings.bindings) as Action[]) {
        this.settings.bindings[a] = this.settings.bindings[a].map((c) => (c === e.code ? '' : c));
      }
      this.settings.bindings[L.action][L.slot] = e.code;
      this.settings.bindings[L.action] = this.settings.bindings[L.action].filter((c, i) => c || i === 0);
      this.hooks.settingsChanged();
    }
    this.buildControls();
  }

  // -------------------------------------------------------------------- HUD
  private setText(id: string, v: string) {
    if (this.lastHud[id] !== v) { this.lastHud[id] = v; $(id).textContent = v; }
  }
  updateHud(d: HudData) {
    this.setText('h-dist', fmt(d.dist));
    this.setText('h-best', d.best > 0 ? 'BEST ' + fmt(d.best) + ' m' : 'FIRST RUN');
    const bb = d.best > 0 ? Math.min(100, (d.dist / d.best) * 100) : 100;
    $('h-bestbar').style.width = bb.toFixed(1) + '%';
    this.setText('h-speed', String(Math.round(d.speedKmh)));
    this.setText('h-max', String(Math.round(d.maxKmh)));
    this.setText('h-score', fmt(d.score));
    this.setText('h-tier', d.tier);
    const fl = $('h-flow');
    fl.style.width = d.flow.toFixed(1) + '%';
    fl.style.backgroundSize = `${(100 / Math.max(d.flow, 4)) * 100}% 100%`;
    this.setText('h-mult', String(d.mult));
    const combo = $('combo');
    combo.classList.toggle('off', d.mult <= 1);
    $('combo-ring').style.setProperty('--p', d.chainPct.toFixed(1));
    const col = d.mult >= 10 ? '#ff2bd6' : d.mult >= 6 ? '#ffd23f' : d.mult >= 3 ? '#b6ff2b' : '#19e6ff';
    combo.style.setProperty('--cc', col);
    $('stall').classList.toggle('hidden', !d.stalled);
    const spd = $('h-speed');
    spd.style.color = d.tierIdx >= 3 ? '#ffd23f' : d.tierIdx >= 2 ? '#9defff' : '#fff';
  }

  bumpCombo() {
    const c = $('combo');
    c.classList.add('bump');
    setTimeout(() => c.classList.remove('bump'), 140);
  }
  setActionLabel(t: string) { $('h-act').textContent = t; }

  popup(text: string, sub: string, color: string) {
    const host = $('popups');
    const el = document.createElement('div');
    el.className = 'pop';
    el.style.setProperty('--c', color);
    el.innerHTML = `${text}${sub ? `<small>${sub}</small>` : ''}`;
    host.appendChild(el);
    if (host.childElementCount > 4) host.firstElementChild?.remove();
    setTimeout(() => el.remove(), 1150);
    this.popCount++;
  }

  banner(text: string, color = '#ffd23f') {
    const b = $('banner');
    b.textContent = text;
    b.style.color = color;
    b.style.textShadow = `0 0 30px ${color}, 0 3px 10px rgba(0,0,0,0.6)`;
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
  }

  flash() { const f = $('flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }

  hint(html: string | null) {
    const h = $('hint');
    if (!html) { h.classList.add('hidden'); return; }
    if (h.innerHTML !== html) h.innerHTML = html;
    h.classList.remove('hidden');
  }

  /** What to do about the hazard that is about to arrive (null hides it). */
  private lastPrompt = '';
  actionPrompt(text: string | null, sub = '', color = '#ffffff') {
    const el = $('prompt');
    const key = text === null ? '' : text + '|' + sub + '|' + color;
    if (key === this.lastPrompt) return;
    this.lastPrompt = key;
    if (text === null) { el.classList.add('hidden'); return; }
    el.style.setProperty('--pc', color);
    $('pr-act').textContent = text;
    $('pr-sub').textContent = sub;
    el.classList.remove('hidden');
  }

  // ------------------------------------------------------- powerups / threat
  private icons: Record<string, string> = {};
  private lastPower = '';
  setPowerIcons(urls: Record<string, string>) { this.icons = urls; }
  /** Held / active powerup slot. */
  updatePower(held: string | null, heldName: string, heldDesc: string, active: { kind: string; name: string; frac: number } | null, key: string) {
    const el = $('power');
    const sig = (held ?? '') + '|' + (active ? active.kind : '') + '|' + key;
    if (!held && !active) { if (this.lastPower !== '') { this.lastPower = ''; el.classList.add('hidden'); } return; }
    if (sig !== this.lastPower) {
      this.lastPower = sig;
      el.classList.remove('hidden');
      const kind = active ? active.kind : held!;
      ($('pw-ico') as HTMLImageElement).src = this.icons[kind] ?? '';
      $('pw-name').textContent = active ? active.name : heldName;
      $('pw-sub').textContent = active ? 'ACTIVE' : held === 'net' ? 'ARMED - AUTOMATIC' : 'PRESS ' + key + ' TO USE';
      el.classList.toggle('active', !!active);
      $('pw-desc').textContent = active ? '' : heldDesc;
    }
    $('pw-fill').style.width = (active ? active.frac * 100 : 100).toFixed(1) + '%';
  }
  setFocus(on: boolean) { $('app').classList.toggle('focus', on); }

  /** Rising difficulty readout + the chasing collapse. */
  private lastThreat = '';
  setThreat(level: number, pct: number, gap: number, danger: boolean) {
    const key = level + ':' + Math.round(pct) + ':' + Math.round(gap / 2) + ':' + danger;
    if (key === this.lastThreat) return;
    this.lastThreat = key;
    $('h-threat').textContent = 'THREAT ' + level;
    $('h-threatbar').style.width = pct.toFixed(0) + '%';
    const g = $('h-collapse');
    g.textContent = 'COLLAPSE ' + Math.max(0, Math.round(gap)) + ' M';
    g.classList.toggle('danger', danger);
    $('collapse-vig').style.opacity = danger ? String(Math.min(1, Math.max(0, (60 - gap) / 50))) : '0';
  }

  /** Upcoming-corner warning: side +1 right / -1 left, distance in metres (0 side hides it). */
  private lastTurn = '';
  turnWarn(side: number, dist: number) {
    const el = $('turn');
    if (!side) { if (this.lastTurn !== '') { this.lastTurn = ''; el.classList.add('hidden'); el.classList.remove('near'); } return; }
    const key = side + ':' + Math.round(dist / 5);
    if (key === this.lastTurn) return;
    this.lastTurn = key;
    el.classList.remove('hidden');
    el.classList.toggle('near', dist < 45);
    $('turn-lbl').textContent = side > 0 ? 'TURN RIGHT' : 'TURN LEFT';
    $('turn-dist').textContent = Math.max(0, Math.round(dist / 5) * 5) + ' M';
    $('turn-l').textContent = side < 0 ? '\u25C0\u25C0\u25C0' : '';
    $('turn-r').textContent = side > 0 ? '\u25B6\u25B6\u25B6' : '';
  }

  fps(text: string | null) { const f = $('fps'); if (text === null) f.classList.add('hidden'); else { f.classList.remove('hidden'); f.textContent = text; } }

  countdown(text: string | null) {
    const c = $('countdown');
    if (text === null) { c.classList.add('hidden'); return; }
    c.classList.remove('hidden', 'tick');
    void c.offsetWidth;
    c.textContent = text;
    c.classList.add('tick');
  }

  // --------------------------------------------------------------- game over
  showOver(st: OverStats) {
    $('o-title').textContent = st.cause === 'stall' ? 'MOMENTUM LOST' : st.cause === 'collapse' ? 'ENGULFED' : 'RUN OVER';
    $('o-title').style.color = st.newBest.distance || st.newBest.score ? 'var(--amber)' : '#fff';
    $('o-sub').textContent = `${st.actions} ACTIONS · ${Math.floor(st.time)}s · +${fmt(st.xp)} XP`;
    const box = $('o-stats');
    const stat = (l: string, v: string, u: string, prev: string, nb: boolean, i: number) =>
      `<div class="st" style="animation-delay:${0.1 + i * 0.12}s"><small>${l}</small><b>${v}<em>${u}</em></b><div class="pb">${prev}</div>${nb ? '<span class="nb">NEW BEST</span>' : ''}</div>`;
    box.innerHTML =
      stat('DISTANCE', fmt(st.distance), 'm', `PREVIOUS BEST ${fmt(st.prev.distance)} m`, st.newBest.distance, 0) +
      stat('TOP SPEED', String(Math.round(st.maxSpeedKmh)), 'km/h', `PREVIOUS BEST ${Math.round(st.prev.speed * 3.6)} km/h`, st.newBest.speed, 1) +
      stat('BEST COMBO', 'x' + st.combo, '', `PREVIOUS BEST x${st.prev.combo}`, st.newBest.combo, 2) +
      stat('SCORE', fmt(st.score), 'pts', `PREVIOUS BEST ${fmt(st.prev.score)} pts`, st.newBest.score, 3);
    $('o-unlocks').innerHTML = st.unlocked.map((u) => `<div class="unl">★ UNLOCKED · ${u.toUpperCase()}</div>`).join('');
    this.go('over');
  }
}
