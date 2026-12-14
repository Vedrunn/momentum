import type { SurfaceId } from './constants';
import type { Pickup } from './powers';

export interface RampInfo {
  y0: number; // top height at the "near" end
  y1: number; // top height at the far end
  /** axis the slope runs along: 0 = X, 2 = Z */
  ax: 0 | 2;
  /** true when y0 sits at the max-coordinate end of the collider (maxZ / maxX) */
  hi: boolean;
}

export interface Collider {
  id: number;
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  surface: SurfaceId;
  wallRun: boolean;
  vaultable: boolean;
  breakable: boolean;
  enabled: boolean;
  ramp?: RampInfo;
  mover?: Mover;
}

export interface Mover {
  collider: Collider;
  base: [number, number, number, number, number, number];
  ax: number; ay: number; az: number;
  period: number; phase: number;
  /** last applied delta */
  dx: number; dy: number; dz: number;
  ox: number; oy: number; oz: number;
}

export interface Rail {
  id: number;
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  dx: number; dy: number; dz: number; // unit direction A -> B
  len: number;
}

export interface Pad {
  minX: number; minZ: number; maxX: number; maxZ: number; y: number;
  boost: number;
}

/** Renderable primitive. kind: 0 solid, 1 facade, 2 emissive, 3 glass.
 *  shape: 0 box, 1 cylinder (axis 0,1,2), 2 wedge/ramp, 3 oriented bar (cx,cy,cz -> ex,ey,ez, thickness sx). */
export interface Piece {
  kind: 0 | 1 | 2 | 3;
  shape: 0 | 1 | 2 | 3;
  cx: number; cy: number; cz: number;
  sx: number; sy: number; sz: number; // cylinder: sx = diameter, sy = length along axis
  color: number;
  /** solid material id (kind 0 only), see sim/materials */
  mat?: number;
  axis?: 0 | 1 | 2;
  y0?: number; y1?: number; // wedge: top heights at the near / far ends, base at cy
  wax?: 0 | 2; // wedge slope axis (default 2)
  whi?: boolean; // wedge: y0 at the max-coordinate end (default true)
  /** moving-stone hop: length of the stone that ends at this hint */
  hop?: number;
  ex?: number; ey?: number; ez?: number; // bar end point
}

/** A piece rendered as its own mesh (moves or can be destroyed). */
export interface DynPiece {
  piece: Piece;
  collider?: Collider;
  mover?: Mover;
}

export type HintAction = 'run' | 'jump' | 'slide' | 'vault' | 'grind' | 'wallrun' | 'smash' | 'turn';
export interface RouteHint {
  /** world position */
  x: number; y: number; z: number;
  action: HintAction;
  /** path distance (metres along the course) at this hint */
  s: number;
  /** path distance where the action ends (jump landing / wall-run end / slide end) */
  untilS?: number;
  /** wall side (-1 left, +1 right) or, for 'turn', the turn direction (+1 right) */
  side?: number;
  /** lateral coordinate in the leg frame (local x) */
  l: number;
  /** leg (straight stretch) this hint belongs to */
  leg: number;
  /** 'turn' only: exit point (world) and the new leg heading */
  /** moving-stone hop: length of the stone that ends at this hint */
  hop?: number;
  /** length of the landing surface that starts at this 'run' hint */
  len?: number;
  ex?: number; ez?: number; nfx?: number; nfz?: number;
  /** 'turn' only: radius of the ideal carve arc across the plaza */
  rad?: number;
}

export interface SegmentData {
  index: number;
  theme: number;
  /** straight stretch ("leg") this segment belongs to; every segment lives in one leg frame */
  leg: number;
  /** leg frame: world X = ox + lx*ca + lz*sa, world Z = oz - lx*sa + lz*ca */
  ox: number; oz: number; ca: number; sa: number;
  /** heading of the leg in world space (unit vector) */
  fx: number; fz: number;
  /** path distance at local z = 0 of this frame: s = sOrigin - localZ */
  sOrigin: number;
  /** local lateral centre of the segment's geometry */
  lc: number;
  sStart: number; sEnd: number;
  /** local-frame z of the entry / exit (zStart > zEnd) */
  zStart: number;
  zEnd: number;
  pieces: Piece[];
  dyn: DynPiece[];
  colliders: Collider[];
  rails: Rail[];
  movers: Mover[];
  pads: Pad[];
  pickups: Pickup[];
  hints: RouteHint[];
  minTop: number;
  zMin: number;
  zMax: number;
  xMin: number;
  xMax: number;
  endX: number;
  endY: number;
  chunks: string[];
}
