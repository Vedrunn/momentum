import './style.css';
import { Game } from './app/game';

const canvas = document.getElementById('game') as HTMLCanvasElement;

function fatal(msg: string) {
  const ld = document.getElementById('loading');
  if (ld) ld.innerHTML = '<div class="ld-logo">MOMENTUM</div><p style="max-width:420px;margin:0 auto;color:#8396b8;line-height:1.6">' + msg + '</p>';
}

let game: Game;
try {
  game = new Game(canvas);
} catch (err) {
  console.error(err);
  fatal('Your browser could not start WebGL, which the game needs. Try a current version of Chrome, Edge or Firefox with hardware acceleration enabled.');
  throw err;
}

// Browsers only allow audio after a user gesture: unlock it on the first interaction.
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => game.audio.init(), { passive: true });

// --- embedding niceties (itch.io, Newgrounds, Game Jolt... load the game in an iframe)
window.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', () => { window.focus(); canvas.focus(); });
window.focus();

const fsBtn = document.getElementById('fs-btn') as HTMLButtonElement;
const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
const fsDoc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
if (document.fullscreenEnabled || (document as unknown as { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled) {
  fsBtn.classList.remove('hidden');
  fsBtn.addEventListener('click', () => {
    const on = document.fullscreenElement || fsDoc.webkitFullscreenElement;
    try {
      if (on) void (document.exitFullscreen?.() ?? fsDoc.webkitExitFullscreen?.());
      else void (root.requestFullscreen?.() ?? root.webkitRequestFullscreen?.());
    } catch { /* the host page may not allow fullscreen */ }
    fsBtn.blur();
  });
}

// Phones and tablets cannot play it: say so instead of showing a dead menu.
if (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches) {
  const n = document.getElementById('notice')!;
  n.classList.remove('hidden');
  document.getElementById('notice-ok')!.addEventListener('click', () => n.classList.add('hidden'));
}

// Debug / QA hooks (also used for automated playtests).
(window as unknown as { momentum: unknown }).momentum = {
  game,
  get player() { return game.player; },
  get flow() { return game.flow; },
  autopilot(on: boolean) { game.autopilot = on; },
  virtual: (a: string, on: boolean) => game.input.setVirtual(a as never, on),
};
