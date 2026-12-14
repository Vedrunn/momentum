import { THEMES } from '../sim/themes';

export type StatKey = 'none' | 'bestDistance' | 'bestSpeedKmh' | 'bestCombo' | 'bestScore' | 'totalDistance' | 'totalActions' | 'totalRuns' | 'level';

export interface Req { stat: StatKey; value: number; text: string }

export interface Outfit {
  id: string; name: string; req: Req;
  top: number; pants: number; shoes: number; accent: number; skin: number; hair: number; visor: number;
  acc: 'hood' | 'cap' | 'band' | 'none';
  pack?: boolean; scarf?: boolean;
}
export interface Trail { id: string; name: string; req: Req; colors: [number, number]; width: number; rainbow?: boolean }
export interface LandFx { id: string; name: string; req: Req; color: number; style: 'dust' | 'sparks' | 'ring' | 'shock' }
export interface StartEnv { id: string; name: string; theme: number; req: Req }

const none: Req = { stat: 'none', value: 0, text: 'Unlocked' };
const r = (stat: StatKey, value: number, text: string): Req => ({ stat, value, text });

export const OUTFITS: Outfit[] = [
  { id: 'runner', name: 'Courier', req: none, top: 0x2d3347, pants: 0x1b1f2b, shoes: 0xe9edf5, accent: 0x19e6ff, skin: 0xd9a37e, hair: 0x15151a, visor: 0x19e6ff, acc: 'band' },
  { id: 'ember', name: 'Ember', req: r('totalDistance', 3000, 'Run 3,000 m in total'), top: 0xc2491d, pants: 0x20161a, shoes: 0xffb23f, accent: 0xff7a2b, skin: 0xc68863, hair: 0x2b1a12, visor: 0xffb23f, acc: 'hood', pack: true },
  { id: 'volt', name: 'Volt', req: r('bestSpeedKmh', 65, 'Reach 65 km/h'), top: 0xd8f23a, pants: 0x232a1c, shoes: 0x14161c, accent: 0xb6ff2b, skin: 0xf0c4a0, hair: 0x2a3a14, visor: 0xb6ff2b, acc: 'cap' },
  { id: 'ghost', name: 'Ghost', req: r('bestCombo', 6, 'Reach a x6 combo'), top: 0xe8edf5, pants: 0x9aa3b4, shoes: 0xffffff, accent: 0x9ad8ff, skin: 0xe6c2a8, hair: 0xdfe6f0, visor: 0xffffff, acc: 'hood', scarf: true },
  { id: 'void', name: 'Voidwalker', req: r('bestDistance', 2000, 'Run 2,000 m in one run'), top: 0x1a1426, pants: 0x0d0a14, shoes: 0x6a2bff, accent: 0xb26bff, skin: 0xb98563, hair: 0x0b0710, visor: 0xb26bff, acc: 'hood', pack: true },
  { id: 'aurora', name: 'Aurora', req: r('level', 10, 'Reach level 10'), top: 0x14756a, pants: 0x131c33, shoes: 0xff5ad2, accent: 0x00ffd0, skin: 0xe0a98a, hair: 0xff5ad2, visor: 0x00ffd0, acc: 'band', scarf: true },
];

export const TRAILS: Trail[] = [
  { id: 'none', name: 'No Trail', req: none, colors: [0, 0], width: 0 },
  { id: 'cyan', name: 'Cyan Streak', req: none, colors: [0x19e6ff, 0x2b6bff], width: 0.5 },
  { id: 'magenta', name: 'Neon Rose', req: r('bestCombo', 4, 'Reach a x4 combo'), colors: [0xff2bd6, 0xff6a3f], width: 0.55 },
  { id: 'gold', name: 'Gilded', req: r('totalActions', 150, 'Perform 150 parkour actions'), colors: [0xffd23f, 0xff7a2b], width: 0.55 },
  { id: 'rainbow', name: 'Prismatic', req: r('bestSpeedKmh', 80, 'Reach 80 km/h'), colors: [0xffffff, 0xffffff], width: 0.6, rainbow: true },
  { id: 'plasma', name: 'Plasma', req: r('bestScore', 25000, 'Score 25,000 in one run'), colors: [0xb26bff, 0x00ffd0], width: 0.7 },
];

export const LAND_FX: LandFx[] = [
  { id: 'dust', name: 'Dust Puff', req: none, color: 0xc9d2e0, style: 'dust' },
  { id: 'sparks', name: 'Sparks', req: r('totalDistance', 1500, 'Run 1,500 m in total'), color: 0xffc23f, style: 'sparks' },
  { id: 'ring', name: 'Pulse Ring', req: r('totalActions', 100, 'Perform 100 parkour actions'), color: 0x19e6ff, style: 'ring' },
  { id: 'shock', name: 'Shockwave', req: r('totalRuns', 10, 'Complete 10 runs'), color: 0xff2bd6, style: 'shock' },
];

const envReq = [0, 1000, 2000, 3500, 5000, 7500, 10000, 15000];
const envOrder = [0, 2, 1, 3, 5, 6, 4, 7];
export const START_ENVS: StartEnv[] = envOrder.map((t, i) => ({
  id: 'env' + t,
  name: THEMES[t].name,
  theme: t,
  req: i === 0 ? none : r('totalDistance', envReq[i], `Run ${envReq[i].toLocaleString()} m in total`),
}));
START_ENVS.unshift(START_ENVS.splice(START_ENVS.findIndex((e) => e.theme === 0), 1)[0]);
