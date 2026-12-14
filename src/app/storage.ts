import { OUTFITS, TRAILS, LAND_FX, START_ENVS, type Req } from './cosmetics';

export type Action = 'forward' | 'back' | 'left' | 'right' | 'jump' | 'sprint' | 'slide' | 'vault' | 'power' | 'restart' | 'pause';

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  slide: ['KeyC', 'ControlLeft'],
  vault: ['KeyE', 'KeyF'],
  power: ['KeyQ', 'Enter'],
  restart: ['KeyR'],
  pause: ['Escape', 'KeyP'],
};

export interface Settings {
  sensitivity: number;
  invertY: boolean;
  fov: number;
  master: number;
  sfx: number;
  music: number;
  muted: boolean;
  shake: number;
  speedLines: boolean;
  quality: 'low' | 'medium' | 'high';
  autoSprint: boolean;
  showFps: boolean;
  cameraAssist: boolean;
  bindings: Record<Action, string[]>;
}

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 1,
  invertY: false,
  fov: 76,
  master: 0.8,
  sfx: 0.9,
  music: 0.55,
  muted: false,
  shake: 0.7,
  speedLines: true,
  quality: 'high',
  autoSprint: false,
  showFps: false,
  cameraAssist: false,
  bindings: JSON.parse(JSON.stringify(DEFAULT_BINDINGS)),
};

export interface Save {
  best: { distance: number; speed: number; combo: number; score: number };
  totals: { distance: number; actions: number; runs: number; time: number };
  xp: number;
  selected: { outfit: string; trail: string; land: string; env: string };
  seen: string[];
  tutorial: number;
}

export const DEFAULT_SAVE: Save = {
  best: { distance: 0, speed: 0, combo: 1, score: 0 },
  totals: { distance: 0, actions: 0, runs: 0, time: 0 },
  xp: 0,
  selected: { outfit: 'runner', trail: 'cyan', land: 'dust', env: 'env0' },
  seen: ['runner', 'cyan', 'dust', 'env0'],
  tutorial: 0,
};

const KS = 'momentum.settings.v1';
const KV = 'momentum.save.v1';

function deepMerge<T>(base: T, over: unknown): T {
  if (over === null || typeof over !== 'object' || Array.isArray(base)) return (over as T) ?? base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const k of Object.keys(over as object)) {
    const bv = (base as Record<string, unknown>)[k];
    const ov = (over as Record<string, unknown>)[k];
    if (bv !== undefined && typeof bv === 'object' && !Array.isArray(bv) && bv !== null) out[k] = deepMerge(bv, ov);
    else if (bv !== undefined && typeof bv === typeof ov) out[k] = ov;
    else if (bv !== undefined && Array.isArray(bv) && Array.isArray(ov)) out[k] = ov;
  }
  return out as T;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KS);
    if (raw) return deepMerge(DEFAULT_SETTINGS, JSON.parse(raw));
  } catch { /* ignore */ }
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
}
export function saveSettings(s: Settings) {
  try { localStorage.setItem(KS, JSON.stringify(s)); } catch { /* ignore */ }
}
export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KV);
    if (raw) return deepMerge(DEFAULT_SAVE, JSON.parse(raw));
  } catch { /* ignore */ }
  return JSON.parse(JSON.stringify(DEFAULT_SAVE));
}
export function persistSave(s: Save) {
  try { localStorage.setItem(KV, JSON.stringify(s)); } catch { /* ignore */ }
}

export function levelOf(xp: number): number {
  return Math.floor(Math.sqrt(xp / 120)) + 1;
}
export function levelProgress(xp: number): { level: number; cur: number; next: number } {
  const level = levelOf(xp);
  const base = 120 * (level - 1) * (level - 1);
  const next = 120 * level * level;
  return { level, cur: xp - base, next: next - base };
}

export function statValue(s: Save, stat: Req['stat']): number {
  switch (stat) {
    case 'bestDistance': return s.best.distance;
    case 'bestSpeedKmh': return s.best.speed * 3.6;
    case 'bestCombo': return s.best.combo;
    case 'bestScore': return s.best.score;
    case 'totalDistance': return s.totals.distance;
    case 'totalActions': return s.totals.actions;
    case 'totalRuns': return s.totals.runs;
    case 'level': return levelOf(s.xp);
    default: return Infinity;
  }
}
export function meets(s: Save, req: Req): boolean {
  return req.stat === 'none' || statValue(s, req.stat) >= req.value;
}

export function allUnlockIds(s: Save): string[] {
  const ids: string[] = [];
  for (const o of OUTFITS) if (meets(s, o.req)) ids.push(o.id);
  for (const o of TRAILS) if (meets(s, o.req)) ids.push(o.id);
  for (const o of LAND_FX) if (meets(s, o.req)) ids.push(o.id);
  for (const o of START_ENVS) if (meets(s, o.req)) ids.push(o.id);
  return ids;
}
