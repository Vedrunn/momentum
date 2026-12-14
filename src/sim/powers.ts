/** Collectible powerups. Pure data; the player applies the effects. */
export type PowerKind = 'jetpack' | 'turbo' | 'springs' | 'focus' | 'net';

export interface PowerDef {
  kind: PowerKind;
  name: string;
  /** seconds of effect (0 = passive, used automatically) */
  dur: number;
  color: number;
  desc: string;
  /** spawn weight */
  weight: number;
}

export const POWERS: Record<PowerKind, PowerDef> = {
  jetpack: { kind: 'jetpack', name: 'JETPACK', dur: 6.5, color: 0xff7a2b, desc: 'HOLD JUMP TO FLY', weight: 0.22 },
  turbo: { kind: 'turbo', name: 'TURBO', dur: 7, color: 0xffd23f, desc: 'HUGE SPEED SURGE', weight: 0.26 },
  springs: { kind: 'springs', name: 'SPRING BOOTS', dur: 12, color: 0xb6ff2b, desc: 'HIGH JUMPS + DOUBLE JUMP', weight: 0.2 },
  focus: { kind: 'focus', name: 'FOCUS', dur: 3.6, color: 0x6af0ff, desc: 'SLOWS TIME', weight: 0.16 },
  net: { kind: 'net', name: 'SAFETY NET', dur: 0, color: 0xff2bd6, desc: 'AUTO-SAVES ONE FALL', weight: 0.16 },
};

export const POWER_KINDS = Object.keys(POWERS) as PowerKind[];

export interface Pickup {
  id: number;
  kind: PowerKind;
  x: number; y: number; z: number;
  taken: boolean;
}
