import * as THREE from 'three';

/**
 * Procedural texture library. Everything is drawn on canvases at start-up (no assets):
 * tileable albedo + height ("bump") maps for the solid surface materials, and albedo +
 * emissive + height maps for the building facade styles.
 */

export function rngFrom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;
type RGB = [number, number, number];

function mk(S: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = c.height = S;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

function toTex(c: HTMLCanvasElement, srgb: boolean, aniso = 4): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const sm = (t: number) => t * t * (3 - 2 * t);

/** Tileable value noise in [0,1]. */
function noise(S: number, cells: number, seed: number): Float32Array {
  const rnd = rngFrom(seed);
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const fy = (y / S) * cells, y0 = Math.floor(fy), ty = sm(fy - y0);
    const ya = (y0 % cells) * cells, yb = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < S; x++) {
      const fx = (x / S) * cells, x0 = Math.floor(fx), tx = sm(fx - x0);
      const xa = x0 % cells, xb = (x0 + 1) % cells;
      const a = g[ya + xa] + (g[ya + xb] - g[ya + xa]) * tx;
      const b = g[yb + xa] + (g[yb + xb] - g[yb + xa]) * tx;
      out[y * S + x] = a + (b - a) * ty;
    }
  }
  return out;
}

function fbm(S: number, base: number, oct: number, seed: number): Float32Array {
  const out = new Float32Array(S * S);
  let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    const n = noise(S, base * (1 << o), seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    tot += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

/** Fill with a noisy base colour. */
function base(ctx: Ctx, S: number, rgb: RGB, amp: number, cells: number, seed: number, grain = 0.03) {
  const n = fbm(S, cells, 4, seed), rnd = rngFrom(seed + 7);
  const img = ctx.createImageData(S, S), d = img.data;
  for (let i = 0; i < S * S; i++) {
    const v = 1 + (n[i] - 0.5) * 2 * amp + (rnd() - 0.5) * 2 * grain;
    d[i * 4] = clamp255(rgb[0] * v); d[i * 4 + 1] = clamp255(rgb[1] * v); d[i * 4 + 2] = clamp255(rgb[2] * v); d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** Grey height map from noise. */
function heightNoise(ctx: Ctx, S: number, mid: number, amp: number, cells: number, seed: number, grain = 6) {
  const n = fbm(S, cells, 3, seed), rnd = rngFrom(seed + 3);
  const img = ctx.createImageData(S, S), d = img.data;
  for (let i = 0; i < S * S; i++) {
    const v = clamp255(mid + (n[i] - 0.5) * 2 * amp + (rnd() - 0.5) * grain);
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

const rgba = (r: number, g: number, b: number, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;
const grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;

function scratches(ctx: Ctx, S: number, n: number, seed: number, color: string, w = 1) {
  const rnd = rngFrom(seed);
  ctx.strokeStyle = color; ctx.lineWidth = w;
  for (let i = 0; i < n; i++) {
    const x = rnd() * S, y = rnd() * S, a = rnd() * Math.PI, l = 6 + rnd() * 26;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
  }
}

export interface TexSet { map: THREE.CanvasTexture; bump: THREE.CanvasTexture }

// ------------------------------------------------------------- solid materials
function concrete(): TexSet {
  const S = 512;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  base(x, S, [196, 198, 202], 0.09, 4, 11, 0.035);
  heightNoise(bx, S, 128, 26, 8, 12, 14);
  // panel joints (2 x 2) and form-tie holes
  const P = S / 2;
  for (let i = 0; i < 2; i++) {
    x.fillStyle = 'rgba(40,42,48,0.55)'; x.fillRect(i * P, 0, 3, S); x.fillRect(0, i * P, S, 3);
    x.fillStyle = 'rgba(255,255,255,0.22)'; x.fillRect(i * P + 3, 0, 1, S); x.fillRect(0, i * P + 3, S, 1);
    bx.fillStyle = grey(40); bx.fillRect(i * P, 0, 3, S); bx.fillRect(0, i * P, S, 3);
  }
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const hx = S / 8 + i * (S / 4), hy = S / 8 + j * (S / 4);
    x.fillStyle = 'rgba(40,42,48,0.65)'; x.beginPath(); x.arc(hx, hy, 4, 0, 7); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.18)'; x.beginPath(); x.arc(hx - 1, hy - 1, 5, 3.6, 5.4); x.lineWidth = 1; x.strokeStyle = 'rgba(255,255,255,0.25)'; x.stroke();
    bx.fillStyle = grey(30); bx.beginPath(); bx.arc(hx, hy, 4, 0, 7); bx.fill();
  }
  // vertical stains
  const rnd = rngFrom(21);
  for (let i = 0; i < 9; i++) {
    const sx = rnd() * S, sw = 6 + rnd() * 16, sy = rnd() * S * 0.5, sl = 80 + rnd() * 220;
    const g = x.createLinearGradient(0, sy, 0, sy + sl);
    g.addColorStop(0, 'rgba(60,55,50,0)'); g.addColorStop(0.3, 'rgba(60,55,50,0.14)'); g.addColorStop(1, 'rgba(60,55,50,0)');
    x.fillStyle = g; x.fillRect(sx, sy, sw, sl);
  }
  scratches(x, S, 40, 5, 'rgba(255,255,255,0.08)');
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function asphalt(): TexSet {
  const S = 512;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  base(x, S, [86, 89, 97], 0.12, 6, 31, 0.07);
  heightNoise(bx, S, 120, 30, 16, 32, 50);
  const rnd = rngFrom(33);
  // aggregate flecks
  for (let i = 0; i < 2600; i++) {
    const px = rnd() * S, py = rnd() * S, r = 0.6 + rnd() * 1.4, l = rnd();
    x.fillStyle = l > 0.5 ? rgba(190, 195, 205, 0.18 + rnd() * 0.25) : rgba(20, 22, 28, 0.25 + rnd() * 0.3);
    x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
    bx.fillStyle = grey(l > 0.5 ? 190 : 70); bx.globalAlpha = 0.6; bx.beginPath(); bx.arc(px, py, r, 0, 7); bx.fill(); bx.globalAlpha = 1;
  }
  // tar crack lines + patches
  x.strokeStyle = 'rgba(15,16,20,0.55)'; x.lineWidth = 1.6;
  for (let i = 0; i < 4; i++) {
    let px = rnd() * S, py = rnd() * S;
    x.beginPath(); x.moveTo(px, py);
    for (let k = 0; k < 9; k++) { px += (rnd() - 0.35) * 26; py += (rnd() - 0.5) * 26; x.lineTo(px, py); }
    x.stroke();
  }
  for (let i = 0; i < 3; i++) {
    const px = rnd() * S, py = rnd() * S, pw = 50 + rnd() * 90, ph = 30 + rnd() * 70;
    x.fillStyle = 'rgba(20,22,28,0.22)'; x.fillRect(px, py, pw, ph);
  }
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function plate(): TexSet {
  const S = 256, N = 8, cw = S / N;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  base(x, S, [160, 166, 174], 0.07, 4, 41, 0.03);
  bx.fillStyle = grey(70); bx.fillRect(0, 0, S, S);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const cx = (i + 0.5) * cw, cy = (j + 0.5) * cw;
    const ang = (i + j) % 2 === 0 ? Math.PI / 4 : -Math.PI / 4;
    // raised diamond lens
    for (const [ctx, col, a] of [[x, 'rgba(255,255,255,0.42)', 1], [bx, grey(220), 1]] as [Ctx, string, number][]) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang); ctx.globalAlpha = a;
      ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(0, 0, cw * 0.36, cw * 0.1, 0, 0, 7); ctx.fill();
      ctx.restore();
    }
    x.save(); x.translate(cx, cy); x.rotate(ang);
    x.fillStyle = 'rgba(20,24,30,0.35)'; x.beginPath(); x.ellipse(0, cw * 0.07, cw * 0.36, cw * 0.06, 0, 0, 7); x.fill();
    x.restore();
  }
  scratches(x, S, 26, 43, 'rgba(255,255,255,0.12)');
  scratches(x, S, 12, 44, 'rgba(20,20,24,0.18)');
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function panel(): TexSet {
  const S = 512, N = 4, P = S / N;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  base(x, S, [150, 156, 166], 0.05, 4, 51, 0.025);
  bx.fillStyle = grey(150); bx.fillRect(0, 0, S, S);
  const rnd = rngFrom(53);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const px = i * P, py = j * P;
    // per-panel tone
    const t = (rnd() - 0.5) * 0.14;
    x.fillStyle = t > 0 ? rgba(255, 255, 255, t) : rgba(0, 0, 0, -t); x.fillRect(px, py, P, P);
    // bevelled seam
    x.fillStyle = 'rgba(15,18,24,0.7)'; x.fillRect(px, py, P, 3); x.fillRect(px, py, 3, P);
    x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(px + 3, py + 3, P - 3, 1); x.fillRect(px + 3, py + 3, 1, P - 3);
    x.fillStyle = 'rgba(0,0,0,0.2)'; x.fillRect(px + P - 2, py + 4, 2, P - 4); x.fillRect(px + 4, py + P - 2, P - 4, 2);
    bx.fillStyle = grey(50); bx.fillRect(px, py, P, 3); bx.fillRect(px, py, 3, P);
    // rivets
    for (const [rx, ry] of [[12, 12], [P - 12, 12], [12, P - 12], [P - 12, P - 12]]) {
      x.fillStyle = 'rgba(20,22,28,0.6)'; x.beginPath(); x.arc(px + rx, py + ry, 4, 0, 7); x.fill();
      x.fillStyle = 'rgba(235,240,250,0.75)'; x.beginPath(); x.arc(px + rx - 0.7, py + ry - 0.7, 2.4, 0, 7); x.fill();
      bx.fillStyle = grey(235); bx.beginPath(); bx.arc(px + rx, py + ry, 3.6, 0, 7); bx.fill();
    }
    const kind = rnd();
    if (kind < 0.28) { // vent slits
      for (let k = 0; k < 6; k++) {
        const vy = py + 30 + k * 11;
        x.fillStyle = 'rgba(8,10,14,0.85)'; x.fillRect(px + 28, vy, P - 56, 5);
        x.fillStyle = 'rgba(255,255,255,0.18)'; x.fillRect(px + 28, vy + 5, P - 56, 1);
        bx.fillStyle = grey(30); bx.fillRect(px + 28, vy, P - 56, 5);
      }
    } else if (kind < 0.46) { // inspection hatch
      x.strokeStyle = 'rgba(15,18,24,0.7)'; x.lineWidth = 2; x.strokeRect(px + 26, py + 26, P - 52, P - 52);
      x.fillStyle = 'rgba(255,255,255,0.09)'; x.fillRect(px + 28, py + 28, P - 56, P - 56);
      x.fillStyle = 'rgba(25,28,34,0.8)'; x.fillRect(px + P / 2 - 10, py + P / 2 - 3, 20, 6);
      bx.fillStyle = grey(190); bx.fillRect(px + 26, py + 26, P - 52, P - 52);
    } else if (kind < 0.6) { // stencil marks
      x.fillStyle = 'rgba(255,255,255,0.45)';
      for (let k = 0; k < 4; k++) x.fillRect(px + 30 + k * 18, py + P - 46, 10 + (k % 2) * 6, 14);
      x.fillStyle = 'rgba(255,200,40,0.55)'; x.fillRect(px + 30, py + 34, P - 60, 7);
    }
  }
  scratches(x, S, 70, 55, 'rgba(255,255,255,0.1)');
  scratches(x, S, 30, 56, 'rgba(10,10,14,0.16)');
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function brick(): TexSet {
  const S = 512, rows = 16, bh = S / rows, bw = 64;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  x.fillStyle = rgba(176, 172, 164); x.fillRect(0, 0, S, S); // mortar
  bx.fillStyle = grey(40); bx.fillRect(0, 0, S, S);
  const rnd = rngFrom(61);
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? bw / 2 : 0;
    for (let i = -1; i < S / bw + 1; i++) {
      const bxp = i * bw + off, byp = r * bh;
      const k = 0.82 + rnd() * 0.3;
      x.fillStyle = rgba(196 * k, 128 * k, 108 * k);
      x.fillRect(bxp + 2, byp + 2, bw - 4, bh - 4);
      x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(bxp + 2, byp + 2, bw - 4, 2);
      x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(bxp + 2, byp + bh - 4, bw - 4, 2);
      // speckles + chips
      for (let s = 0; s < 6; s++) { x.fillStyle = rgba(40, 20, 15, 0.2 * rnd()); x.fillRect(bxp + 3 + rnd() * (bw - 8), byp + 3 + rnd() * (bh - 8), 1 + rnd() * 3, 1 + rnd() * 2); }
      bx.fillStyle = grey(190 + rnd() * 40); bx.fillRect(bxp + 2, byp + 2, bw - 4, bh - 4);
    }
  }
  // wrap-around seam fix: the loop above covers the edges because it starts at -1
  const soot = x.createLinearGradient(0, 0, 0, S);
  soot.addColorStop(0, 'rgba(30,26,24,0.0)'); soot.addColorStop(1, 'rgba(30,26,24,0.12)');
  x.fillStyle = soot; x.fillRect(0, 0, S, S);
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function tile(): TexSet {
  const S = 256, N = 8, t = S / N;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  x.fillStyle = rgba(120, 125, 132); x.fillRect(0, 0, S, S);
  bx.fillStyle = grey(50); bx.fillRect(0, 0, S, S);
  const rnd = rngFrom(71);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const k = 0.94 + rnd() * 0.1;
    x.fillStyle = rgba(214 * k, 220 * k, 226 * k); x.fillRect(i * t + 1, j * t + 1, t - 2, t - 2);
    const g = x.createLinearGradient(i * t, j * t, i * t + t, j * t + t);
    g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.12)');
    x.fillStyle = g; x.fillRect(i * t + 1, j * t + 1, t - 2, t - 2);
    bx.fillStyle = grey(190); bx.fillRect(i * t + 1, j * t + 1, t - 2, t - 2);
    if (rnd() < 0.07) { x.strokeStyle = 'rgba(40,44,50,0.5)'; x.lineWidth = 1; x.beginPath(); x.moveTo(i * t + rnd() * t, j * t); x.lineTo(i * t + rnd() * t, j * t + t); x.stroke(); }
  }
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function grate(): TexSet {
  const S = 256, N = 16, p = S / N;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  x.fillStyle = rgba(132, 138, 148); x.fillRect(0, 0, S, S);
  bx.fillStyle = grey(210); bx.fillRect(0, 0, S, S);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    x.fillStyle = 'rgba(8,10,14,0.92)'; x.fillRect(i * p + 3, j * p + 3, p - 6, p - 6);
    x.fillStyle = 'rgba(255,255,255,0.3)'; x.fillRect(i * p, j * p, p, 1.5); x.fillRect(i * p, j * p, 1.5, p);
    bx.fillStyle = grey(15); bx.fillRect(i * p + 3, j * p + 3, p - 6, p - 6);
  }
  scratches(x, S, 20, 81, 'rgba(255,255,255,0.1)');
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function corrugated(): TexSet {
  const S = 256, ribs = 16;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  base(x, S, [170, 174, 178], 0.06, 4, 91, 0.025);
  // rib shading
  const img = x.getImageData(0, 0, S, S), d = img.data;
  const bimg = bx.createImageData(S, S), bd = bimg.data;
  for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) {
    const s = Math.sin((xx / S) * Math.PI * 2 * ribs);
    const l = 0.8 + 0.2 * s, i = (yy * S + xx) * 4;
    d[i] *= l; d[i + 1] *= l; d[i + 2] *= l;
    const h = 128 + 110 * s; bd[i] = bd[i + 1] = bd[i + 2] = h; bd[i + 3] = 255;
  }
  x.putImageData(img, 0, 0); bx.putImageData(bimg, 0, 0);
  // rust streaks
  const rnd = rngFrom(93);
  for (let i = 0; i < 12; i++) {
    const sx = rnd() * S, sy = rnd() * S * 0.6, sl = 40 + rnd() * 140;
    const g = x.createLinearGradient(0, sy, 0, sy + sl);
    g.addColorStop(0, 'rgba(150,80,40,0)'); g.addColorStop(0.3, 'rgba(150,80,40,0.22)'); g.addColorStop(1, 'rgba(150,80,40,0)');
    x.fillStyle = g; x.fillRect(sx, sy, 3 + rnd() * 8, sl);
  }
  // horizontal seams with rivets
  for (const yy of [0, S / 2]) {
    x.fillStyle = 'rgba(20,22,26,0.5)'; x.fillRect(0, yy, S, 3);
    x.fillStyle = 'rgba(255,255,255,0.2)'; x.fillRect(0, yy + 3, S, 1);
    for (let k = 0; k < 32; k++) { x.fillStyle = 'rgba(30,32,38,0.55)'; x.beginPath(); x.arc(k * 8 + 4, yy + 8, 1.6, 0, 7); x.fill(); }
  }
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

function hazard(): TexSet {
  const S = 256, W = 32;
  const [c, x] = mk(S), [bc, bx] = mk(S);
  const img = x.createImageData(S, S), d = img.data;
  const n = fbm(S, 8, 3, 101), rnd = rngFrom(102);
  for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) {
    const yel = Math.floor((xx + yy) / W) % 2 === 0;
    const wear = 0.82 + n[yy * S + xx] * 0.3 + (rnd() - 0.5) * 0.06;
    const i = (yy * S + xx) * 4;
    if (yel) { d[i] = clamp255(246 * wear); d[i + 1] = clamp255(200 * wear); d[i + 2] = clamp255(32 * wear); } else { d[i] = d[i + 1] = d[i + 2] = clamp255(32 * wear); }
    d[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  bx.fillStyle = grey(110); bx.fillRect(0, 0, S, S);
  const bimg = bx.getImageData(0, 0, S, S), bd = bimg.data;
  for (let yy = 0; yy < S; yy++) for (let xx = 0; xx < S; xx++) { const yel = Math.floor((xx + yy) / W) % 2 === 0; const i = (yy * S + xx) * 4; bd[i] = bd[i + 1] = bd[i + 2] = (yel ? 150 : 110) + n[yy * S + xx] * 40; }
  bx.putImageData(bimg, 0, 0);
  scratches(x, S, 30, 103, 'rgba(255,255,255,0.14)');
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

/** Re-draw a detailed canvas texture as chunky pixel art (nearest-neighbour when close, mipmapped far away). */
function pixelate(t: THREE.CanvasTexture, size: number, srgb: boolean): THREE.CanvasTexture {
  const src = t.image as HTMLCanvasElement;
  const [c, x] = mk(size);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, size, size);
  t.dispose();
  const n = new THREE.CanvasTexture(c);
  n.wrapS = n.wrapT = THREE.RepeatWrapping;
  n.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  n.magFilter = THREE.NearestFilter;
  n.minFilter = THREE.NearestMipmapLinearFilter;
  n.anisotropy = 4;
  return n;
}

export function makeSolidTextures(): TexSet[] {
  // order must match MAT in sim/materials.ts; pixel size per tile chosen for a blocky voxel look
  const sets = [concrete(), asphalt(), plate(), panel(), brick(), tile(), grate(), corrugated(), hazard()];
  const px = [64, 64, 32, 64, 64, 32, 32, 32, 32];
  return sets.map((s, i) => ({ map: pixelate(s.map, px[i], true), bump: pixelate(s.bump, px[i], false) }));
}

// ------------------------------------------------------------------- facades
export interface FacadeSet { albedo: THREE.CanvasTexture; glow: THREE.CanvasTexture; bump: THREE.CanvasTexture }

const FS = 512, CELLS = 8, CW = FS / CELLS;

function facadeFinish(c: HTMLCanvasElement, g: HTMLCanvasElement, b: HTMLCanvasElement): FacadeSet {
  return { albedo: toTex(c, true, 8), glow: toTex(g, true, 8), bump: toTex(b, false, 4) };
}

/** Keep a clean margin texel patch (top faces sample it). */
function cleanCorner(x: Ctx, g: Ctx, b: Ctx, col: string) {
  x.fillStyle = col; x.fillRect(0, 0, 14, 14);
  g.fillStyle = '#000'; g.fillRect(0, 0, 14, 14);
  b.fillStyle = grey(128); b.fillRect(0, 0, 14, 14);
}

function officeFacade(): FacadeSet {
  const [c, x] = mk(FS), [gc, g] = mk(FS), [bc, b] = mk(FS);
  base(x, FS, [158, 164, 176], 0.05, 4, 201, 0.02);
  g.fillStyle = '#000'; g.fillRect(0, 0, FS, FS);
  b.fillStyle = grey(120); b.fillRect(0, 0, FS, FS);
  const rnd = rngFrom(202);
  for (let i = 0; i < CELLS; i++) for (let j = 0; j < CELLS; j++) {
    const px = i * CW, py = j * CW;
    const pil = i % 4 === 0; // concrete pilaster columns
    const gx = px + (pil ? 9 : 1), gw = CW - (pil ? 9 : 2) - (i % 4 === 3 ? 0 : 0);
    // spandrel panel at the bottom of each floor, glass above
    const gh = CW - 15;
    const lit = rnd() < 0.42, bright = 0.45 + rnd() * 0.55;
    const grad = x.createLinearGradient(0, py, 0, py + gh);
    if (lit) { grad.addColorStop(0, rgba(232, 238, 248)); grad.addColorStop(1, rgba(196, 208, 228)); }
    else { grad.addColorStop(0, rgba(84, 120, 160)); grad.addColorStop(1, rgba(34, 52, 84)); }
    x.fillStyle = grad; x.fillRect(gx, py + 2, gw - 1, gh - 2);
    // reflection streak
    x.fillStyle = 'rgba(255,255,255,0.1)';
    x.beginPath(); x.moveTo(gx + gw * 0.15, py + 2); x.lineTo(gx + gw * 0.45, py + 2); x.lineTo(gx + gw * 0.15, py + gh); x.lineTo(gx - gw * 0.15, py + gh); x.closePath(); x.fill();
    // spandrel
    x.fillStyle = rgba(66, 74, 90); x.fillRect(gx, py + gh, gw - 1, CW - gh - 1);
    x.fillStyle = 'rgba(255,255,255,0.15)'; x.fillRect(gx, py + gh, gw - 1, 1);
    // floor slab line + mullion
    x.fillStyle = 'rgba(10,12,18,0.55)'; x.fillRect(px, py, CW, 2);
    x.fillStyle = 'rgba(10,12,18,0.4)'; x.fillRect(px + (pil ? 8 : 0), py, 1.5, CW);
    // glow
    if (lit) {
      g.fillStyle = `rgba(255,255,255,${bright})`; g.fillRect(gx + 1, py + 4, gw - 3, gh - 7);
      if (rnd() < 0.3) { // blinds: dark slats over the light
        g.fillStyle = 'rgba(0,0,0,0.55)';
        for (let k = 0; k < 5; k++) g.fillRect(gx + 1, py + 6 + k * 7, gw - 3, 3);
      }
    }
    // height
    b.fillStyle = grey(70); b.fillRect(gx, py + 2, gw - 1, gh - 2);
    b.fillStyle = grey(190); b.fillRect(px, py, CW, 2); b.fillRect(px + (pil ? 8 : 0), py, 2, CW);
    if (pil) { b.fillStyle = grey(210); b.fillRect(px, py, 9, CW); x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(px, py, 9, CW); }
  }
  cleanCorner(x, g, b, '#9aa0aa');
  return facadeFinish(c, gc, bc);
}

function apartmentFacade(): FacadeSet {
  const [c, x] = mk(FS), [gc, g] = mk(FS), [bc, b] = mk(FS);
  base(x, FS, [182, 160, 148], 0.1, 5, 211, 0.04);
  g.fillStyle = '#000'; g.fillRect(0, 0, FS, FS);
  b.fillStyle = grey(120); b.fillRect(0, 0, FS, FS);
  heightNoise(b, FS, 120, 20, 16, 212, 14);
  const rnd = rngFrom(213);
  for (let i = 0; i < CELLS; i++) for (let j = 0; j < CELLS; j++) {
    const px = i * CW, py = j * CW;
    const wx = px + 14, wy = py + 8, ww = CW - 28, wh = CW - 24;
    const lit = rnd() < 0.4, bright = 0.4 + rnd() * 0.6;
    // frame / trim
    x.fillStyle = rgba(222, 214, 200); x.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
    x.fillStyle = rgba(30, 38, 52);
    x.fillRect(wx, wy, ww, wh);
    if (lit) {
      const gr = x.createLinearGradient(0, wy, 0, wy + wh); gr.addColorStop(0, rgba(255, 214, 150)); gr.addColorStop(1, rgba(232, 160, 96));
      x.fillStyle = gr; x.fillRect(wx, wy, ww, wh);
      g.fillStyle = `rgba(255,255,255,${bright})`; g.fillRect(wx, wy, ww, wh);
      if (rnd() < 0.5) { x.fillStyle = 'rgba(120,60,40,0.45)'; x.fillRect(wx, wy, ww * 0.3, wh); x.fillRect(wx + ww * 0.7, wy, ww * 0.3, wh); g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(wx, wy, ww * 0.3, wh); g.fillRect(wx + ww * 0.7, wy, ww * 0.3, wh); }
    } else {
      x.fillStyle = 'rgba(120,150,190,0.22)'; x.beginPath(); x.moveTo(wx, wy); x.lineTo(wx + ww * 0.5, wy); x.lineTo(wx, wy + wh * 0.7); x.closePath(); x.fill();
    }
    // cross bar
    x.fillStyle = rgba(222, 214, 200); x.fillRect(wx + ww / 2 - 1, wy, 2, wh); x.fillRect(wx, wy + wh * 0.55, ww, 2);
    // sill + stain
    x.fillStyle = rgba(236, 230, 218); x.fillRect(wx - 6, wy + wh + 4, ww + 12, 5);
    const st = x.createLinearGradient(0, wy + wh + 9, 0, wy + wh + 30); st.addColorStop(0, 'rgba(50,40,36,0.28)'); st.addColorStop(1, 'rgba(50,40,36,0)');
    x.fillStyle = st; x.fillRect(wx - 2, wy + wh + 9, ww + 4, 21);
    // balcony rail on some cells
    if ((i + j * 3) % 5 === 0) {
      x.fillStyle = rgba(36, 40, 50); x.fillRect(px + 6, py + CW - 9, CW - 12, 2.5);
      for (let k = 0; k < 9; k++) x.fillRect(px + 8 + k * 5.5, py + CW - 9, 1.2, 9);
      b.fillStyle = grey(220); b.fillRect(px + 6, py + CW - 9, CW - 12, 3);
    } else if (rnd() < 0.18) { // AC unit
      x.fillStyle = rgba(214, 216, 220); x.fillRect(wx + ww - 2, wy + wh + 11, 16, 11);
      x.fillStyle = rgba(60, 64, 72); x.beginPath(); x.arc(wx + ww + 6, wy + wh + 16, 3.6, 0, 7); x.fill();
      b.fillStyle = grey(210); b.fillRect(wx + ww - 2, wy + wh + 11, 16, 11);
    }
    b.fillStyle = grey(210); b.fillRect(wx - 4, wy - 4, ww + 8, 4); b.fillRect(wx - 6, wy + wh + 4, ww + 12, 5);
    b.fillStyle = grey(40); b.fillRect(wx, wy, ww, wh);
  }
  // drain pipes
  for (const px of [CW * 2, CW * 6]) { x.fillStyle = rgba(70, 74, 82); x.fillRect(px - 1, 0, 4, FS); x.fillStyle = 'rgba(255,255,255,0.2)'; x.fillRect(px - 1, 0, 1, FS); b.fillStyle = grey(215); b.fillRect(px - 1, 0, 4, FS); }
  cleanCorner(x, g, b, '#b6a094');
  return facadeFinish(c, gc, bc);
}

function industrialFacade(): FacadeSet {
  const [c, x] = mk(FS), [gc, g] = mk(FS), [bc, b] = mk(FS);
  base(x, FS, [168, 172, 176], 0.07, 4, 221, 0.03);
  g.fillStyle = '#000'; g.fillRect(0, 0, FS, FS);
  b.fillStyle = grey(128); b.fillRect(0, 0, FS, FS);
  // corrugated cladding
  const img = x.getImageData(0, 0, FS, FS), d = img.data;
  const bimg = b.getImageData(0, 0, FS, FS), bd = bimg.data;
  for (let yy = 0; yy < FS; yy++) for (let xx = 0; xx < FS; xx++) {
    const s = Math.sin((xx / FS) * Math.PI * 2 * 32);
    const l = 0.84 + 0.16 * s, i = (yy * FS + xx) * 4;
    d[i] *= l; d[i + 1] *= l; d[i + 2] *= l;
    const h = 128 + 70 * s; bd[i] = bd[i + 1] = bd[i + 2] = h;
  }
  x.putImageData(img, 0, 0); b.putImageData(bimg, 0, 0);
  const rnd = rngFrom(222);
  // rust streaks
  for (let i = 0; i < 16; i++) {
    const sx = rnd() * FS, sy = rnd() * FS * 0.7, sl = 60 + rnd() * 200;
    const gr = x.createLinearGradient(0, sy, 0, sy + sl); gr.addColorStop(0, 'rgba(140,70,34,0)'); gr.addColorStop(0.3, 'rgba(140,70,34,0.26)'); gr.addColorStop(1, 'rgba(140,70,34,0)');
    x.fillStyle = gr; x.fillRect(sx, sy, 3 + rnd() * 9, sl);
  }
  // ribbon windows on two bands
  for (const row of [2, 5]) {
    const wy = row * CW + 12, wh = CW - 26;
    x.fillStyle = rgba(30, 36, 44); x.fillRect(0, wy, FS, wh);
    b.fillStyle = grey(50); b.fillRect(0, wy, FS, wh);
    x.fillStyle = rgba(214, 218, 222); x.fillRect(0, wy - 3, FS, 3); x.fillRect(0, wy + wh, FS, 3);
    b.fillStyle = grey(200); b.fillRect(0, wy - 3, FS, 3); b.fillRect(0, wy + wh, FS, 4);
    for (let k = 0; k < FS / 16; k++) {
      x.fillStyle = 'rgba(200,210,220,0.3)'; x.fillRect(k * 16, wy, 1.5, wh);
      if (rnd() < 0.34) { g.fillStyle = `rgba(255,255,255,${0.35 + rnd() * 0.6})`; g.fillRect(k * 16 + 2, wy + 2, 13, wh - 4); }
    }
  }
  // vertical pipes with flanges
  for (const px of [96, 352]) {
    x.fillStyle = rgba(92, 98, 106); x.fillRect(px, 0, 9, FS);
    x.fillStyle = 'rgba(255,255,255,0.28)'; x.fillRect(px + 1, 0, 2, FS);
    x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(px + 7, 0, 2, FS);
    b.fillStyle = grey(230); b.fillRect(px, 0, 9, FS);
    for (let yy = 20; yy < FS; yy += 64) { x.fillStyle = rgba(60, 64, 72); x.fillRect(px - 3, yy, 15, 5); b.fillStyle = grey(250); b.fillRect(px - 3, yy, 15, 5); }
  }
  // warning lamps
  for (let i = 0; i < 6; i++) { const lx = rnd() * FS, ly = (1 + Math.floor(rnd() * 6)) * CW - 8; x.fillStyle = rgba(255, 170, 60); x.beginPath(); x.arc(lx, ly, 3, 0, 7); x.fill(); g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath(); g.arc(lx, ly, 3.4, 0, 7); g.fill(); }
  cleanCorner(x, g, b, '#a8acb0');
  return facadeFinish(c, gc, bc);
}

function brutalistFacade(): FacadeSet {
  const [c, x] = mk(FS), [gc, g] = mk(FS), [bc, b] = mk(FS);
  base(x, FS, [186, 186, 184], 0.08, 4, 231, 0.035);
  g.fillStyle = '#000'; g.fillRect(0, 0, FS, FS);
  heightNoise(b, FS, 128, 22, 8, 232, 14);
  const rnd = rngFrom(233);
  // panel seams
  const P = FS / 4;
  for (let i = 0; i < 4; i++) {
    x.fillStyle = 'rgba(40,40,44,0.5)'; x.fillRect(i * P, 0, 3, FS); x.fillRect(0, i * P, FS, 3);
    x.fillStyle = 'rgba(255,255,255,0.2)'; x.fillRect(i * P + 3, 0, 1, FS); x.fillRect(0, i * P + 3, FS, 1);
    b.fillStyle = grey(50); b.fillRect(i * P, 0, 3, FS); b.fillRect(0, i * P, FS, 3);
  }
  for (let i = 0; i < CELLS; i++) for (let j = 0; j < CELLS; j++) {
    const px = i * CW, py = j * CW;
    const slotW = i % 2 ? 14 : 26, wx = px + (CW - slotW) / 2, wy = py + 8, wh = CW - 18;
    const lit = rnd() < 0.26;
    // deep-set slot: shadowed reveal
    x.fillStyle = 'rgba(20,20,24,0.55)'; x.fillRect(wx - 3, wy - 3, slotW + 6, wh + 6);
    x.fillStyle = rgba(24, 30, 40); x.fillRect(wx, wy, slotW, wh);
    const gr = x.createLinearGradient(wx, wy, wx + slotW, wy); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.4, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(wx, wy, slotW, wh);
    if (lit) { g.fillStyle = `rgba(255,255,255,${0.4 + rnd() * 0.6})`; g.fillRect(wx + 2, wy + 2, slotW - 4, wh - 4); x.fillStyle = rgba(236, 230, 214); x.fillRect(wx + 2, wy + 2, slotW - 4, wh - 4); }
    b.fillStyle = grey(30); b.fillRect(wx - 3, wy - 3, slotW + 6, wh + 6);
    // fins
    if (i % 2 === 0) { x.fillStyle = 'rgba(255,255,255,0.12)'; x.fillRect(px, py, 5, CW); b.fillStyle = grey(200); b.fillRect(px, py, 5, CW); }
  }
  // stains
  for (let i = 0; i < 10; i++) {
    const sx = rnd() * FS, sy = rnd() * FS * 0.5, sl = 80 + rnd() * 240;
    const gr = x.createLinearGradient(0, sy, 0, sy + sl); gr.addColorStop(0, 'rgba(50,48,44,0)'); gr.addColorStop(0.3, 'rgba(50,48,44,0.15)'); gr.addColorStop(1, 'rgba(50,48,44,0)');
    x.fillStyle = gr; x.fillRect(sx, sy, 5 + rnd() * 14, sl);
  }
  cleanCorner(x, g, b, '#b6b6b2');
  return facadeFinish(c, gc, bc);
}

export function makeFacadeSets(): FacadeSet[] {
  // order must match FACADE in sim/materials.ts
  return [officeFacade(), apartmentFacade(), industrialFacade(), brutalistFacade()].map((f) => ({
    albedo: pixelate(f.albedo, 128, true), glow: pixelate(f.glow, 128, true), bump: pixelate(f.bump, 64, false),
  }));
}

// ------------------------------------------------------------------ character
export interface FabricSet { map: THREE.CanvasTexture; bump: THREE.CanvasTexture }

function weave(kind: 'knit' | 'twill' | 'leather' | 'rubber' | 'skin'): FabricSet {
  const S = 256;
  const [c, x] = mk(S), [bc, b] = mk(S);
  const rnd = rngFrom(300 + kind.length * 17);
  if (kind === 'knit' || kind === 'twill') {
    const step = kind === 'knit' ? 8 : 4;
    x.fillStyle = '#c9c9c9'; x.fillRect(0, 0, S, S);
    b.fillStyle = grey(110); b.fillRect(0, 0, S, S);
    for (let yy = 0; yy < S; yy += step) for (let xx = 0; xx < S; xx += step) {
      const v = 0.86 + rnd() * 0.2;
      if (kind === 'knit') {
        // little "V" stitches
        x.fillStyle = rgba(210 * v, 210 * v, 210 * v); x.fillRect(xx, yy, step - 1, step - 1);
        x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(xx + step / 2 - 0.5, yy, 1, step - 1);
        b.fillStyle = grey(150 + rnd() * 40); b.fillRect(xx, yy, step - 1, step - 1);
        b.fillStyle = grey(60); b.fillRect(xx + step / 2 - 0.5, yy, 1, step - 1);
      } else {
        // diagonal twill
        x.strokeStyle = rgba(190 * v, 190 * v, 190 * v, 0.9); x.lineWidth = 2;
        x.beginPath(); x.moveTo(xx, yy + step); x.lineTo(xx + step, yy); x.stroke();
        b.strokeStyle = grey(160 + rnd() * 50); b.lineWidth = 2; b.beginPath(); b.moveTo(xx, yy + step); b.lineTo(xx + step, yy); b.stroke();
      }
    }
  } else if (kind === 'leather') {
    base(x, S, [200, 200, 200], 0.08, 6, 311, 0.05);
    heightNoise(b, S, 128, 30, 32, 312, 40);
    scratches(x, S, 60, 313, 'rgba(0,0,0,0.16)');
  } else if (kind === 'rubber') {
    base(x, S, [190, 190, 190], 0.06, 8, 321, 0.05);
    heightNoise(b, S, 120, 18, 24, 322, 30);
    x.fillStyle = 'rgba(0,0,0,0.25)';
    for (let yy = 0; yy < S; yy += 16) x.fillRect(0, yy, S, 3);
    b.fillStyle = grey(40); for (let yy = 0; yy < S; yy += 16) b.fillRect(0, yy, S, 3);
  } else {
    base(x, S, [235, 235, 235], 0.04, 8, 331, 0.03);
    heightNoise(b, S, 128, 10, 40, 332, 22);
  }
  return { map: toTex(c, true), bump: toTex(bc, false) };
}

export function makeFabrics() {
  return { knit: weave('knit'), twill: weave('twill'), leather: weave('leather'), rubber: weave('rubber'), skin: weave('skin') };
}

/** Painted face for the runner's head (front only). Canvas is returned for a decal plane. */
export function makeFaceTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, x] = mk(S);
  x.clearRect(0, 0, S, S);
  // brows
  x.strokeStyle = 'rgba(30,20,16,0.85)'; x.lineWidth = 7; x.lineCap = 'round';
  x.beginPath(); x.moveTo(58, 92); x.quadraticCurveTo(82, 80, 108, 90); x.stroke();
  x.beginPath(); x.moveTo(148, 90); x.quadraticCurveTo(174, 80, 198, 92); x.stroke();
  // eyes
  for (const ex of [84, 172]) {
    x.fillStyle = '#f4f1ee'; x.beginPath(); x.ellipse(ex, 118, 20, 12, 0, 0, 7); x.fill();
    x.fillStyle = '#4a3322'; x.beginPath(); x.arc(ex, 118, 9.5, 0, 7); x.fill();
    x.fillStyle = '#0c0a09'; x.beginPath(); x.arc(ex, 118, 5, 0, 7); x.fill();
    x.fillStyle = '#fff'; x.beginPath(); x.arc(ex - 3, 114, 2.6, 0, 7); x.fill();
    x.strokeStyle = 'rgba(30,20,16,0.7)'; x.lineWidth = 3; x.beginPath(); x.ellipse(ex, 118, 20, 12, 0, Math.PI, 0); x.stroke();
  }
  // nose shadow + mouth
  x.strokeStyle = 'rgba(90,50,34,0.35)'; x.lineWidth = 4; x.beginPath(); x.moveTo(128, 124); x.quadraticCurveTo(121, 160, 132, 166); x.stroke();
  x.strokeStyle = 'rgba(120,50,44,0.8)'; x.lineWidth = 5; x.beginPath(); x.moveTo(104, 198); x.quadraticCurveTo(128, 210, 152, 198); x.stroke();
  // cheeks
  const g = x.createRadialGradient(70, 164, 2, 70, 164, 34); g.addColorStop(0, 'rgba(220,110,100,0.09)'); g.addColorStop(1, 'rgba(220,110,100,0)');
  x.fillStyle = g; x.fillRect(30, 130, 80, 70);
  const g2 = x.createRadialGradient(186, 164, 2, 186, 164, 34); g2.addColorStop(0, 'rgba(220,110,100,0.09)'); g2.addColorStop(1, 'rgba(220,110,100,0)');
  x.fillStyle = g2; x.fillRect(146, 130, 80, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
