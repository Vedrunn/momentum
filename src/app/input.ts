import type { Action, Settings } from './storage';
import { clamp } from '../sim/math';

const ACTIONS: Action[] = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'slide', 'vault', 'power', 'restart', 'pause'];

/** Keyboard + mouse input with rebindable actions and pointer-lock handling. */
export class Input {
  yaw = 0;
  pitch = -0.2;
  locked = false;
  lookDelta = 0; // |yaw change| since last read (for camera assist)
  private down = new Set<string>();
  private pressed = new Set<Action>();
  private dragging = false;
  lockSupported = true;
  onLockChange: (locked: boolean) => void = () => {};
  onPausePressed: () => void = () => {};
  onRestartPressed: () => void = () => {};
  enabled = true; // gameplay input enabled
  private virtual = new Set<Action>();

  constructor(private canvas: HTMLElement, private settings: Settings) {
    window.addEventListener('keydown', (e) => this.keydown(e));
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    window.addEventListener('mousemove', (e) => this.mousemove(e));
    window.addEventListener('mousedown', (e) => { if (e.button === 0 && !this.locked && this.enabled) this.dragging = true; });
    window.addEventListener('mouseup', () => { this.dragging = false; });
    document.addEventListener('pointerlockchange', () => {
      const l = document.pointerLockElement === this.canvas;
      if (l !== this.locked) { this.locked = l; this.onLockChange(l); }
    });
    document.addEventListener('pointerlockerror', () => { this.lockSupported = false; });
    this.lockSupported = 'requestPointerLock' in this.canvas;
  }

  private actionOf(code: string): Action | null {
    const b = this.settings.bindings;
    for (const a of ACTIONS) if (b[a].includes(code)) return a;
    return null;
  }

  private keydown(e: KeyboardEvent) {
    if (e.repeat) { if (this.actionOf(e.code)) e.preventDefault(); return; }
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    this.down.add(e.code);
    const a = this.actionOf(e.code);
    if (!a) return;
    if (a !== 'pause' || this.enabled) e.preventDefault();
    this.pressed.add(a);
    if (a === 'pause') this.onPausePressed();
    if (a === 'restart') this.onRestartPressed();
  }

  private mousemove(e: MouseEvent) {
    if (!this.enabled) return;
    if (!this.locked && !this.dragging) return;
    const s = 0.0022 * this.settings.sensitivity;
    this.yaw -= e.movementX * s;
    this.pitch = clamp(this.pitch - e.movementY * s * (this.settings.invertY ? -1 : 1), -0.95, 0.75);
    this.lookDelta += Math.abs(e.movementX * s);
  }

  requestLock() {
    try {
      const p = (this.canvas as HTMLElement & { requestPointerLock: () => Promise<void> | void }).requestPointerLock();
      if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => { this.lockSupported = false; });
    } catch { this.lockSupported = false; }
  }
  exitLock() { if (document.pointerLockElement) document.exitPointerLock(); }

  isDown(a: Action): boolean {
    if (this.virtual.has(a)) return true;
    for (const c of this.settings.bindings[a]) if (this.down.has(c)) return true;
    return false;
  }
  consume(a: Action): boolean {
    const p = this.pressed.has(a);
    this.pressed.delete(a);
    return p;
  }
  clearPressed() { this.pressed.clear(); }
  /** Programmatic input (used by automated tests / debug). */
  setVirtual(a: Action, on: boolean) { if (on) { if (!this.virtual.has(a)) this.pressed.add(a); this.virtual.add(a); } else this.virtual.delete(a); }
}
