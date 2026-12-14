import { Surface, type SurfaceId } from './constants';
import { FACADE, MAT } from './materials';

export type ChunkType =
  | 'flat' | 'gap' | 'stairs' | 'rampUp' | 'downhill' | 'vaultRow' | 'slideGate' | 'crawl'
  | 'rail' | 'wallRun' | 'canyon' | 'movers' | 'pillars' | 'beams' | 'glass';

export interface ThemeDef {
  id: number;
  name: string;
  tag: string;
  sky: [number, number]; // zenith, horizon
  fog: number;
  fogNear: number;
  fogFar: number;
  sun: number;
  sunI: number;
  sunDir: [number, number, number];
  hemi: [number, number, number]; // sky, ground, intensity
  ground: number; // far ground plane glow colour
  roof: number;
  body: number;
  edge: number;
  accent: number;
  accent2: number;
  window: number;
  baseY: number;
  laneW: [number, number];
  skyline: [number, number, number]; // count per segment, minTop, maxTop (above baseY)
  enclosed: boolean;
  /** building facade style and solid materials (see sim/materials) */
  facade: number;
  roofMat: number;
  wallMat: number;
  propMat: number;
  surface: SurfaceId;
  stars: number; // 0..1
  bloom: number;
  weights: Partial<Record<ChunkType, number>>;
}

export const THEMES: ThemeDef[] = [
  {
    id: 0, name: 'Neon Rooftops', tag: 'Futuristic city rooftops',
    sky: [0x120a38, 0xff5a98], fog: 0x4a1d5c, fogNear: 40, fogFar: 330,
    sun: 0xffa0c8, sunI: 1.1, sunDir: [-0.5, 0.55, 0.35], hemi: [0x8a6cff, 0x2a1030, 0.85],
    ground: 0xff3fa0, roof: 0x2b2f44, body: 0x1d2036, edge: 0x19e6ff, accent: 0xff2bd6, accent2: 0xffd23f, window: 0xffb86b,
    baseY: 14, laneW: [5, 7.5], skyline: [16, 10, 90], enclosed: false, facade: FACADE.OFFICE, roofMat: MAT.ASPHALT, wallMat: MAT.PANEL, propMat: MAT.PLATE, surface: Surface.CONCRETE, stars: 0.4, bloom: 0.9,
    weights: { flat: 1.5, gap: 4, stairs: 1, rampUp: 1.5, downhill: 0.5, vaultRow: 3, slideGate: 1.5, crawl: 0.3, rail: 2, wallRun: 2, canyon: 1, movers: 0.6, pillars: 1, beams: 0.2, glass: 1 },
  },
  {
    id: 1, name: 'Industrial Complex', tag: 'Smokestacks and gantries',
    sky: [0x20120c, 0xff9040], fog: 0x5a3320, fogNear: 30, fogFar: 300,
    sun: 0xffb060, sunI: 1.25, sunDir: [0.6, 0.35, 0.3], hemi: [0xffa060, 0x2a1810, 0.8],
    ground: 0xff7a1a, roof: 0x45423f, body: 0x2f2926, edge: 0xffa51f, accent: 0xff5a1f, accent2: 0x7affc8, window: 0xffc070,
    baseY: 6, laneW: [4.6, 7], skyline: [14, 14, 70], enclosed: false, facade: FACADE.INDUSTRIAL, roofMat: MAT.PLATE, wallMat: MAT.CORRUGATED, propMat: MAT.CORRUGATED, surface: Surface.METAL, stars: 0, bloom: 0.8,
    weights: { flat: 1.5, gap: 3, stairs: 1, rampUp: 1, downhill: 0.6, vaultRow: 3, slideGate: 1.5, crawl: 2, rail: 2.5, wallRun: 1.5, canyon: 1.5, movers: 1, pillars: 1, beams: 1, glass: 0.5 },
  },
  {
    id: 2, name: 'Rain Streets', tag: 'Urban streets and alleyways',
    sky: [0x03060f, 0x24425f], fog: 0x0c1828, fogNear: 22, fogFar: 240,
    sun: 0x8fb5ff, sunI: 0.75, sunDir: [-0.3, 0.7, -0.4], hemi: [0x4a6aa0, 0x10161f, 0.85],
    ground: 0x2a6cff, roof: 0x252a33, body: 0x2e3440, edge: 0xffd98a, accent: 0x39f0ff, accent2: 0xff4d6d, window: 0xffe6a8,
    baseY: 0, laneW: [5, 8], skyline: [18, 8, 55], enclosed: false, facade: FACADE.APARTMENT, roofMat: MAT.ASPHALT, wallMat: MAT.BRICK, propMat: MAT.CONCRETE, surface: Surface.WET, stars: 0, bloom: 0.9,
    weights: { flat: 1.5, gap: 2, stairs: 1, rampUp: 1, downhill: 1, vaultRow: 4, slideGate: 2, crawl: 1, rail: 1.5, wallRun: 2.5, canyon: 2.5, movers: 0.3, pillars: 0.4, beams: 0.2, glass: 1 },
  },
  {
    id: 3, name: 'Construction Site', tag: 'Cranes, scaffolds and girders',
    sky: [0x3a78c0, 0xffdca0], fog: 0xd9c9a4, fogNear: 50, fogFar: 380,
    sun: 0xfff0c8, sunI: 1.9, sunDir: [0.4, 0.8, 0.3], hemi: [0xbfd8ff, 0x7a6a50, 0.9],
    ground: 0x8a7a60, roof: 0x73726e, body: 0x8c8476, edge: 0xffcc00, accent: 0xff7a00, accent2: 0x2f7dff, window: 0xaad4ff,
    baseY: 10, laneW: [4.6, 7], skyline: [12, 12, 80], enclosed: false, facade: FACADE.BRUTALIST, roofMat: MAT.CONCRETE, wallMat: MAT.CONCRETE, propMat: MAT.PLATE, surface: Surface.CONCRETE, stars: 0, bloom: 0.35,
    weights: { flat: 1.5, gap: 3, stairs: 2, rampUp: 1.5, downhill: 0.6, vaultRow: 2, slideGate: 1, crawl: 0.4, rail: 1.5, wallRun: 1.5, canyon: 0.8, movers: 1, pillars: 2, beams: 3, glass: 0.2 },
  },
  {
    id: 4, name: 'High-Rise District', tag: 'Glass towers above the clouds',
    sky: [0x1d6fe0, 0xcdeaff], fog: 0xaed0ee, fogNear: 60, fogFar: 430,
    sun: 0xffffff, sunI: 2.0, sunDir: [0.3, 0.9, 0.2], hemi: [0xd6ecff, 0x6d8aa8, 0.95],
    ground: 0xdff2ff, roof: 0x8da1b6, body: 0x4f6f94, edge: 0x4fe6ff, accent: 0x2c6bff, accent2: 0xffffff, window: 0xb9e4ff,
    baseY: 24, laneW: [5, 8], skyline: [14, 30, 130], enclosed: false, facade: FACADE.OFFICE, roofMat: MAT.TILE, wallMat: MAT.PANEL, propMat: MAT.PANEL, surface: Surface.TECH, stars: 0, bloom: 0.4,
    weights: { flat: 1.5, gap: 3, stairs: 0.8, rampUp: 1, downhill: 0.6, vaultRow: 1.5, slideGate: 1, crawl: 0.2, rail: 2, wallRun: 3, canyon: 2, movers: 1, pillars: 1.5, beams: 0.5, glass: 2 },
  },
  {
    id: 5, name: 'Skyway Highway', tag: 'Elevated highways at sunset',
    sky: [0x1d0f3a, 0xff8f4a], fog: 0x7a3a4e, fogNear: 45, fogFar: 340,
    sun: 0xffa060, sunI: 1.5, sunDir: [0.7, 0.3, -0.3], hemi: [0xffb084, 0x3a2040, 0.85],
    ground: 0xffa050, roof: 0x3b3c45, body: 0x585a63, edge: 0xffffff, accent: 0xff3b3b, accent2: 0xffc23f, window: 0xffd9a0,
    baseY: 10, laneW: [7, 10], skyline: [12, 8, 60], enclosed: false, facade: FACADE.BRUTALIST, roofMat: MAT.ASPHALT, wallMat: MAT.CONCRETE, propMat: MAT.CONCRETE, surface: Surface.CONCRETE, stars: 0.1, bloom: 0.7,
    weights: { flat: 1.5, gap: 3, stairs: 0.6, rampUp: 1.5, downhill: 1.5, vaultRow: 4, slideGate: 2, crawl: 0.2, rail: 1.5, wallRun: 1, canyon: 0.5, movers: 0.4, pillars: 0.4, beams: 0.2, glass: 0.6 },
  },
  {
    id: 6, name: 'Underground Network', tag: 'Subways, tunnels and utilities',
    sky: [0x04060a, 0x0c141c], fog: 0x070c12, fogNear: 12, fogFar: 170,
    sun: 0x6affc0, sunI: 0.4, sunDir: [0, 1, 0], hemi: [0x60a0a0, 0x080c10, 0.9],
    ground: 0x00331a, roof: 0x2f343b, body: 0x3d434b, edge: 0x7dffa0, accent: 0x3cf0b0, accent2: 0xff5a3c, window: 0x9dffd0,
    baseY: 0, laneW: [6.6, 6.6], skyline: [0, 0, 0], enclosed: true, facade: FACADE.OFFICE, roofMat: MAT.CONCRETE, wallMat: MAT.PANEL, propMat: MAT.CORRUGATED, surface: Surface.WET, stars: 0, bloom: 1.0,
    weights: { flat: 1.5, gap: 2, stairs: 1, rampUp: 1, downhill: 1, vaultRow: 3, slideGate: 2, crawl: 3, rail: 3, wallRun: 2, canyon: 2.5, movers: 0, pillars: 0, beams: 0, glass: 0.5 },
  },
  {
    id: 7, name: 'Aether Platforms', tag: 'Floating futuristic structures',
    sky: [0x06001e, 0x00b8ff], fog: 0x120a52, fogNear: 50, fogFar: 380,
    sun: 0xb4a0ff, sunI: 1.3, sunDir: [-0.4, 0.6, 0.2], hemi: [0x6a7bff, 0x180a40, 0.95],
    ground: 0x6a2bff, roof: 0x171c40, body: 0x10143a, edge: 0xb26bff, accent: 0x00ffd0, accent2: 0xff5ad2, window: 0x8f9bff,
    baseY: 20, laneW: [5, 7.5], skyline: [10, 20, 140], enclosed: false, facade: FACADE.OFFICE, roofMat: MAT.PANEL, wallMat: MAT.PANEL, propMat: MAT.PANEL, surface: Surface.TECH, stars: 1, bloom: 1.2,
    weights: { flat: 1.2, gap: 3, stairs: 0.5, rampUp: 1.5, downhill: 0.8, vaultRow: 1.5, slideGate: 1.2, crawl: 0.2, rail: 3, wallRun: 2, canyon: 1, movers: 2.5, pillars: 3, beams: 0.5, glass: 1 },
  },
];

export const THEME_COUNT = THEMES.length;
