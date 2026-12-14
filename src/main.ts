import './style.css';
import { Game } from './app/game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);

// Browsers only allow audio after a user gesture: unlock it on the first interaction.
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => game.audio.init(), { passive: true });

// Debug / QA hooks (also used for automated playtests).
(window as unknown as { momentum: unknown }).momentum = {
  game,
  get player() { return game.player; },
  get flow() { return game.flow; },
  autopilot(on: boolean) { game.autopilot = on; },
  virtual: (a: string, on: boolean) => game.input.setVirtual(a as never, on),
};
