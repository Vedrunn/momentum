/** Surface material ids for solid geometry (kind 0). Pure data so the generator can pick them. */
export const MAT = {
  CONCRETE: 0,
  ASPHALT: 1,
  PLATE: 2,
  PANEL: 3,
  BRICK: 4,
  TILE: 5,
  GRATE: 6,
  CORRUGATED: 7,
  HAZARD: 8,
} as const;

export const MAT_COUNT = 9;

/** Facade (building body) styles. */
export const FACADE = { OFFICE: 0, APARTMENT: 1, INDUSTRIAL: 2, BRUTALIST: 3 } as const;
export const FACADE_COUNT = 4;
