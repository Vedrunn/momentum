/** Central tuning table. All distances in metres, times in seconds. */
export const C = {
  G: 30,
  JUMP_V: 10.4,
  FALL_MULT: 1.12,
  CUT_MULT: 2.5,
  TERMINAL: 50,

  R: 0.32, // half width of body AABB
  H: 1.78,
  H_SLIDE: 0.82,
  STEP: 0.32, // max auto step-up
  STEP_AIR: 0.46, // ledge forgiveness while airborne
  SNAP: 0.45, // ground snap-down distance when walking

  COYOTE: 0.11,
  JBUF: 0.13,
  SBUF: 0.24,

  JOG: 7.2,
  SPRINT0: 11.0, // sprint cap at zero flow
  SPRINT1: 24.0, // sprint cap at full flow
  SOFT_MAX: 32,
  HARD_MAX: 46,
  ACCEL_LO: 15,
  ACCEL_HI: 6,
  FRICTION: 16,
  OVER_DECAY: 2.2,
  BRAKE: 18,
  TURN_LO: 16,
  TURN_HI: 2.5,
  TURN_LOSS: 0.11,
  AIR_TURN_LO: 3.6,
  AIR_TURN_HI: 1.1,
  AIR_ACCEL: 7,

  SLIDE_MIN: 3.5,
  SLIDE_FRIC: 1.9,
  SLIDE_BOOST: 1.1,
  SLOPE_G: 14,
  SLIDE_SLOPE_G: 26,

  WALL_MIN: 6.0,
  WALL_KEEP: 4.2,
  WALL_MAX_T: 2.6,
  WALL_REACH: 0.62,
  /** wall-run magnet: a wall this close (and roughly parallel to the movement) grabs the runner out of the air */
  WALL_ASSIST: 1.8,
  WJ_PUSH: 7.0,
  WJ_UP: 10.6,
  WJ_MAX: 6,

  VAULT_MIN: 0.2,
  VAULT_MAX: 1.45,
  SMASH_SPEED: 6.5,

  RAIL_REACH: 0.62,
  RAIL_JUMP: 9.4,
  RAIL_ACCEL: 1.4,

  HARD_LAND: 21,
  ROLL_LAND: 30,
  KILL_DEPTH: 16,
};

export const Surface = { CONCRETE: 0, METAL: 1, WOOD: 2, TECH: 3, WET: 4 } as const;
export type SurfaceId = 0 | 1 | 2 | 3 | 4;

/** Horizontal distance for a jump launched at speed v with initial vertical speed vy0, landing dy higher. */
export function jumpReach(v: number, dy: number, vy0 = C.JUMP_V): number {
  const disc = vy0 * vy0 - 2 * C.G * dy;
  if (disc < 0) return 0;
  const t = (vy0 + Math.sqrt(disc)) / C.G;
  return v * t * 0.9;
}

export function sprintCap(flow01: number): number {
  return C.SPRINT0 + (C.SPRINT1 - C.SPRINT0) * flow01;
}
