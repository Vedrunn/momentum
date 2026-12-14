import * as THREE from 'three';
import type { Player, PlayerEvent } from '../sim/player';
import { clamp, damp, dampAngle, lerp, smoothstep } from '../sim/math';
import type { Outfit } from '../app/cosmetics';

type PoseKey =
  | 'hipY' | 'bodyX' | 'bodyZ' | 'torsoX' | 'torsoY' | 'headX'
  | 'thLx' | 'thLz' | 'knL' | 'thRx' | 'thRz' | 'knR'
  | 'shLx' | 'shLz' | 'elL' | 'shRx' | 'shRz' | 'elR';

type Pose = Record<PoseKey, number>;
const KEYS: PoseKey[] = ['hipY', 'bodyX', 'bodyZ', 'torsoX', 'torsoY', 'headX', 'thLx', 'thLz', 'knL', 'thRx', 'thRz', 'knR', 'shLx', 'shLz', 'elL', 'shRx', 'shRz', 'elR'];

function blankPose(): Pose {
  const p = {} as Pose;
  for (const k of KEYS) p[k] = 0;
  p.hipY = 0.92;
  return p;
}

// ------------------------------------------------------------------ voxel style
// The runner is built from cuboids like a Minecraft / Roblox character. All body parts sample one
// 64x64 pixel-art skin (Minecraft-style layout) that is repainted for every outfit.
const ATLAS = 64;
type Rect = [number, number, number, number];
type FaceKey = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
type FaceRects = Record<FaceKey, Rect>;

/** Box whose six faces sample the given pixel rects of the skin. +X = character's right, -Z = front. */
function vbox(w: number, h: number, d: number, f: FaceRects): THREE.BoxGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const a = g.attributes.uv as THREE.BufferAttribute;
  const order: FaceKey[] = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
  order.forEach((k, i) => {
    const [x, y, rw, rh] = f[k];
    const u0 = x / ATLAS, u1 = (x + rw) / ATLAS, v1 = 1 - y / ATLAS, v0 = 1 - (y + rh) / ATLAS;
    a.setXY(i * 4, u0, v1); a.setXY(i * 4 + 1, u1, v1); a.setXY(i * 4 + 2, u0, v0); a.setXY(i * 4 + 3, u1, v0);
  });
  a.needsUpdate = true;
  return g;
}

/** Faces of a body part laid out like a Minecraft skin box: origin (ox, oy), size w x h x d pixels. `r0..r1` picks a row slice. */
function partFaces(ox: number, oy: number, w: number, h: number, d: number, r0 = 0, r1 = h): FaceRects {
  const top: Rect = [ox + d, oy, w, d], bottom: Rect = [ox + d + w, oy, w, d];
  const y = oy + d + r0, hh = r1 - r0;
  return {
    py: top, ny: bottom,
    px: [ox, y, d, hh], pz: [ox + d + w + d, y, w, hh], nx: [ox + d + w, y, d, hh], nz: [ox + d, y, w, hh],
  };
}

const hexCss = (c: number) => '#' + (c & 0xffffff).toString(16).padStart(6, '0');
const mulHex = (c: number, k: number) => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k)), g = Math.min(255, Math.round(((c >> 8) & 255) * k)), b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
};
const mixHex = (a: number, b: number, t: number) => {
  const f = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (f(16) << 16) | (f(8) << 8) | f(0);
};

/** Paint the pixel-art skin for an outfit. */
function paintSkin(x: CanvasRenderingContext2D, o: Outfit) {
  const R = (px: number, py: number, w: number, h: number, c: number) => { x.fillStyle = hexCss(c); x.fillRect(px, py, w, h); };
  x.clearRect(0, 0, ATLAS, ATLAS);
  const skin = o.skin, skinD = mulHex(o.skin, 0.82), hair = o.hair, hairL = mulHex(o.hair, 1.5);
  const top = o.top, topD = mulHex(o.top, 0.68), topL = mulHex(o.top, 1.18), trim = mulHex(o.top, 0.45);
  const pants = o.pants, pantsD = mulHex(o.pants, 0.7), pantsL = mulHex(o.pants, 1.25);
  const acc = o.accent, metal = 0xc9ced8;
  const shoe = o.shoes, sole = (shoe > 0x808080 ? 0x2a2d35 : 0xe9edf5);

  // ---- head (8x8x8 at 0,0): right 0,8  front 8,8  left 16,8  back 24,8  top 8,0
  R(0, 8, 32, 8, skin);
  R(8, 0, 8, 8, hair); R(10, 2, 2, 1, hairL); R(13, 4, 2, 1, hairL); R(16, 0, 8, 8, skinD);
  // front face
  R(8, 8, 8, 2, hair); R(8, 10, 2, 1, hair); R(11, 10, 2, 1, hair); R(14, 10, 2, 1, hair); R(9, 11, 2, 1, hair); R(13, 11, 2, 1, hair);
  R(9, 12, 2, 1, 0xffffff); R(13, 12, 2, 1, 0xffffff); R(10, 12, 1, 1, 0x1d2a55); R(13, 12, 1, 1, 0x1d2a55);
  R(11, 13, 2, 1, skinD); R(11, 14, 2, 1, mixHex(0xa0463c, skin, 0.15)); R(9, 14, 1, 1, mixHex(skin, 0xe08a82, 0.45)); R(14, 14, 1, 1, mixHex(skin, 0xe08a82, 0.45));
  // sides + back: hair
  R(0, 8, 8, 3, hair); R(0, 11, 2, 1, hair); R(3, 12, 2, 2, skinD);
  R(16, 8, 8, 3, hair); R(22, 11, 2, 1, hair); R(19, 12, 2, 2, skinD);
  R(24, 8, 8, 6, hair); R(26, 10, 4, 1, hairL);

  // ---- torso (8x11x4 at 16,16): top 20,16  bottom 28,16  right 16,20  front 20,20  left 28,20  back 32,20
  R(16, 16, 20, 4, top); R(20, 16, 8, 4, trim); R(28, 16, 8, 4, pants);
  R(16, 20, 24, 11, top);
  R(20, 20, 8, 1, trim); R(20, 21, 1, 1, trim); R(27, 21, 1, 1, trim); // collar
  R(23, 21, 2, 10, mixHex(top, metal, 0.5)); R(23, 21, 1, 10, mixHex(top, metal, 0.75)); // zipper
  R(21, 23, 2, 2, acc); // chest badge
  R(21, 28, 2, 2, trim); R(25, 28, 2, 2, trim); R(21, 28, 2, 1, topL); R(25, 28, 2, 1, topL); // pockets
  R(20, 29, 8, 1, trim); R(23, 29, 2, 1, metal); R(20, 30, 8, 1, topD); // belt + hem
  R(32, 30, 8, 1, topD); R(34, 21, 1, 8, acc); R(37, 21, 1, 8, acc); // back reflective strips
  R(16, 30, 4, 1, topD); R(28, 30, 4, 1, topD); R(16, 20, 4, 3, topD); R(28, 20, 4, 3, topD);

  // ---- arms (4x11x4 at 40,16): upper rows 0-4, lower rows 5-10
  R(40, 16, 16, 4, top); R(44, 16, 4, 4, topL); R(48, 16, 4, 4, glove(o));
  R(40, 20, 16, 11, top);
  R(40, 22, 16, 1, acc); // sleeve stripe
  R(40, 24, 16, 1, topD); // under elbow
  R(40, 25, 16, 1, trim); // rolled cuff
  R(40, 26, 16, 3, skin); R(40, 26, 16, 1, skinD);
  R(40, 29, 16, 1, acc); // wristband
  R(40, 30, 16, 1, trim); // glove
  function glove(oo: Outfit) { return mulHex(oo.pants, 0.55); }

  // ---- legs (4x16x4 at 0,16): upper rows 0-7, lower rows 8-15
  R(0, 16, 16, 4, pants); R(4, 16, 4, 4, pantsL); R(8, 16, 4, 4, shoe);
  R(0, 20, 16, 16, pants);
  R(1, 23, 2, 2, pantsD); R(9, 23, 2, 2, pantsD); R(1, 23, 2, 1, pantsL); R(9, 23, 2, 1, pantsL); // cargo pockets (sides)
  R(4, 21, 4, 1, pantsD); // groin shade front
  R(4, 28, 4, 2, trim); R(4, 28, 4, 1, mulHex(o.top, 0.6)); // knee pads (front)
  R(0, 33, 16, 1, trim); // ankle cuff
  R(0, 34, 16, 2, shoe); R(0, 35, 16, 1, sole); R(5, 34, 2, 1, acc); // shoe rows + lace accent
  R(1, 34, 2, 1, mulHex(shoe, 0.75)); R(9, 34, 2, 1, mulHex(shoe, 0.75));

  // ---- toe block (4x2x3 at 0,40): top 3,40  bottom 7,40  right 0,43  front 3,43  left 7,43  back 10,43
  R(0, 40, 14, 5, shoe); R(3, 40, 4, 3, shoe); R(4, 41, 2, 1, acc); R(7, 40, 4, 3, sole);
  R(0, 44, 14, 1, sole); R(3, 43, 4, 1, mulHex(shoe, 0.8));

  // ---- gentle pixel noise so flat colours read as pixel art
  const img = x.getImageData(0, 0, ATLAS, ATLAS), d = img.data;
  let s = 1234567;
  for (let i = 0; i < ATLAS * ATLAS; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const k = 0.95 + ((s >>> 24) / 255) * 0.1;
    d[i * 4] = Math.min(255, d[i * 4] * k); d[i * 4 + 1] = Math.min(255, d[i * 4 + 1] * k); d[i * 4 + 2] = Math.min(255, d[i * 4 + 2] * k);
  }
  x.putImageData(img, 0, 0);
}

const flatMat = (c: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, ...o });
const cube = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

export class PlayerModel {
  root = new THREE.Group();
  private body = new THREE.Group();
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private shL = new THREE.Group();
  private shR = new THREE.Group();
  private elL = new THREE.Group();
  private elR = new THREE.Group();
  private hipL = new THREE.Group();
  private hipR = new THREE.Group();
  private knL = new THREE.Group();
  private knR = new THREE.Group();
  private scarfTail = new THREE.Group();
  private scarfSegs: THREE.Group[] = [];
  private jet = new THREE.Group();
  private nozzles: THREE.Object3D[] = [];
  private skinCanvas = document.createElement('canvas');
  private skinTex: THREE.CanvasTexture;
  private mats: Record<'top' | 'trim' | 'pack' | 'accent' | 'scarf' | 'metal' | 'dark', THREE.MeshStandardMaterial>;
  private accessories: Record<string, THREE.Object3D> = {};
  private cur = blankPose();
  private tgt = blankPose();
  private phase = 0;
  private runW = 0;
  private squash = 0;
  private yawOff = 0;
  /** sideways shift (away from the wall) so the blocky body never pokes into it while wall-running */
  private wallOff = 0;
  private facing = 0;
  private time = 0;
  private kick = 0;
  private deadT = 0;
  private accent = new THREE.Color();
  private vaultSide = 1;

  constructor() {
    this.skinCanvas.width = this.skinCanvas.height = ATLAS;
    this.skinTex = new THREE.CanvasTexture(this.skinCanvas);
    this.skinTex.magFilter = THREE.NearestFilter;
    this.skinTex.minFilter = THREE.NearestMipmapLinearFilter;
    this.skinTex.colorSpace = THREE.SRGBColorSpace;
    this.skinTex.anisotropy = 4;
    const skinMat = new THREE.MeshStandardMaterial({ map: this.skinTex, emissiveMap: this.skinTex, emissive: new THREE.Color(0x3c3c3c), roughness: 0.85, metalness: 0 });
    const m = this.mats = {
      top: flatMat(0x888888, { emissive: 0x222222 }), trim: flatMat(0x444444, { emissive: 0x181818 }), pack: flatMat(0x333333, { emissive: 0x141414 }),
      accent: new THREE.MeshStandardMaterial({ roughness: 0.4, emissive: 0xffffff, emissiveIntensity: 1.2 }),
      scarf: flatMat(0xffffff, { emissive: 0x000000, emissiveIntensity: 0.5 }), metal: flatMat(0xb9bfca, { roughness: 0.5, metalness: 0.3, emissive: 0x20242a }),
      dark: flatMat(0x23262e, { emissive: 0x0e1014 }),
    };
    const mesh = (g: THREE.BufferGeometry, mt: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
      const o = new THREE.Mesh(g, mt); o.position.set(x, y, z); parent.add(o); return o;
    };

    // The authored height is ~1.94 m; the runner's collider is 1.78 m.
    this.root.scale.setScalar(0.92);
    this.root.add(this.body);
    this.body.add(this.torso);

    // ----------------------------------------------------------------- torso
    mesh(vbox(0.448, 0.616, 0.224, partFaces(16, 16, 8, 11, 4)), skinMat, this.torso, 0, 0.308, 0);

    // ----------------------------------------------------------------- head
    this.head.position.y = 0.616;
    this.torso.add(this.head);
    mesh(vbox(0.4, 0.4, 0.4, partFaces(0, 0, 8, 8, 8)), skinMat, this.head, 0, 0.2, 0);

    // hood (open front) / cap / headband
    const hood = new THREE.Group();
    mesh(cube(0.5, 0.07, 0.5), m.top, hood, 0, 0.435, 0);
    mesh(cube(0.5, 0.46, 0.07), m.top, hood, 0, 0.2, 0.235);
    for (const sx of [-1, 1]) mesh(cube(0.07, 0.46, 0.5), m.top, hood, sx * 0.235, 0.2, 0);
    mesh(cube(0.5, 0.05, 0.05), m.trim, hood, 0, 0.395, -0.245);
    for (const sx of [-1, 1]) mesh(cube(0.05, 0.4, 0.05), m.trim, hood, sx * 0.235, 0.2, -0.245);
    this.head.add(hood);
    this.accessories.hood = hood;

    const cap = new THREE.Group();
    mesh(cube(0.44, 0.13, 0.44), m.top, cap, 0, 0.455, 0.0);
    mesh(cube(0.42, 0.035, 0.22), m.trim, cap, 0, 0.41, -0.31);
    mesh(cube(0.06, 0.04, 0.06), m.accent, cap, 0, 0.53, 0);
    this.head.add(cap);
    this.accessories.cap = cap;

    const band = new THREE.Group();
    mesh(cube(0.43, 0.06, 0.03), m.accent, band, 0, 0.3, -0.208);
    mesh(cube(0.43, 0.06, 0.03), m.accent, band, 0, 0.3, 0.208);
    for (const sx of [-1, 1]) mesh(cube(0.03, 0.06, 0.4), m.accent, band, sx * 0.208, 0.3, 0);
    this.head.add(band);
    this.accessories.band = band;

    // ----------------------------------------------------------------- backpack
    const pack = new THREE.Group();
    pack.position.set(0, 0.3, 0.2);
    mesh(cube(0.36, 0.44, 0.17), m.pack, pack);
    mesh(cube(0.3, 0.14, 0.19), m.trim, pack, 0, 0.13, 0.005);
    mesh(cube(0.06, 0.4, 0.02), m.accent, pack, 0, -0.02, 0.095);
    for (const sx of [-1, 1]) { const st = mesh(cube(0.05, 0.46, 0.03), m.trim, this.torso, sx * 0.14, 0.38, -0.118); st.visible = false; st.userData.strap = true; }
    this.torso.add(pack);
    this.accessories.pack = pack;

    // ----------------------------------------------------------------- scarf (blocky ribbon)
    const scarf = new THREE.Group();
    mesh(cube(0.5, 0.09, 0.07), m.scarf, scarf, 0, 0.6, -0.14);
    mesh(cube(0.5, 0.09, 0.07), m.scarf, scarf, 0, 0.6, 0.14);
    for (const sx of [-1, 1]) mesh(cube(0.07, 0.09, 0.28), m.scarf, scarf, sx * 0.235, 0.6, 0);
    this.torso.add(scarf);
    this.accessories.scarf = scarf;
    this.scarfTail.position.set(0.1, 0.58, 0.15);
    let parent: THREE.Object3D = this.scarfTail;
    for (let i = 0; i < 5; i++) {
      const seg = new THREE.Group();
      seg.position.z = i === 0 ? 0 : 0.11;
      mesh(cube(0.11, 0.025, 0.11), m.scarf, seg, 0, 0, 0.055);
      parent.add(seg);
      this.scarfSegs.push(seg);
      parent = seg;
    }
    this.torso.add(this.scarfTail);
    this.accessories.scarfTail = this.scarfTail;

    // ----------------------------------------------------------------- jetpack (only while the powerup is active)
    this.jet.position.set(0, 0.32, 0.29);
    mesh(cube(0.34, 0.46, 0.12), m.metal, this.jet);
    for (const sx of [-1, 1]) {
      mesh(cube(0.13, 0.38, 0.13), m.trim, this.jet, sx * 0.1, -0.02, 0.1);
      mesh(cube(0.1, 0.06, 0.1), m.dark, this.jet, sx * 0.1, -0.24, 0.1);
      mesh(cube(0.1, 0.05, 0.1), m.accent, this.jet, sx * 0.1, 0.19, 0.1);
      const nz = new THREE.Object3D(); nz.position.set(sx * 0.1, -0.28, 0.1); this.jet.add(nz); this.nozzles.push(nz);
    }
    this.jet.visible = false;
    this.torso.add(this.jet);

    // ----------------------------------------------------------------- arms
    const mkArm = (sh: THREE.Group, el: THREE.Group, x: number) => {
      sh.position.set(x, 0.616, 0);
      this.torso.add(sh);
      mesh(vbox(0.224, 0.28, 0.224, partFaces(40, 16, 4, 11, 4, 0, 5)), skinMat, sh, 0, -0.14, 0);
      el.position.y = -0.28;
      sh.add(el);
      mesh(vbox(0.224, 0.336, 0.224, partFaces(40, 16, 4, 11, 4, 5, 11)), skinMat, el, 0, -0.168, 0);
    };
    mkArm(this.shL, this.elL, -0.336);
    mkArm(this.shR, this.elR, 0.336);

    // ----------------------------------------------------------------- legs
    const mkLeg = (hip: THREE.Group, kn: THREE.Group, x: number) => {
      hip.position.set(x, 0, 0);
      this.body.add(hip);
      mesh(vbox(0.224, 0.46, 0.224, partFaces(0, 16, 4, 16, 4, 0, 8)), skinMat, hip, 0, -0.23, 0);
      kn.position.y = -0.46;
      hip.add(kn);
      mesh(vbox(0.224, 0.46, 0.224, partFaces(0, 16, 4, 16, 4, 8, 16)), skinMat, kn, 0, -0.23, 0);
      // toe block pushes the shoe forward
      mesh(vbox(0.224, 0.112, 0.168, partFaces(0, 40, 4, 2, 3)), skinMat, kn, 0, -0.404, -0.196);
    };
    mkLeg(this.hipL, this.knL, -0.112);
    mkLeg(this.hipR, this.knR, 0.112);

    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  }

  setOutfit(o: Outfit) {
    const ctx = this.skinCanvas.getContext('2d')!;
    paintSkin(ctx, o);
    this.skinTex.needsUpdate = true;
    const m = this.mats;
    m.top.color.setHex(o.top); m.top.emissive.setHex(o.top).multiplyScalar(0.2);
    m.trim.color.setHex(mulHex(o.top, 0.5)); m.trim.emissive.setHex(mulHex(o.top, 0.5)).multiplyScalar(0.2);
    m.pack.color.setHex(mulHex(o.pants, 1.1)); m.pack.emissive.setHex(o.pants).multiplyScalar(0.2);
    m.accent.color.setHex(o.accent); m.accent.emissive.setHex(o.accent);
    m.scarf.color.setHex(mulHex(o.accent, 0.85)); m.scarf.emissive.setHex(o.accent);
    this.accent.setHex(o.accent);
    const a = this.accessories;
    a.hood.visible = o.acc === 'hood';
    a.cap.visible = o.acc === 'cap';
    a.band.visible = o.acc === 'band';
    a.pack.visible = !!o.pack;
    this.torso.children.forEach((c) => { if (c.userData.strap) c.visible = !!o.pack; });
    a.scarf.visible = !!o.scarf;
    a.scarfTail.visible = !!o.scarf;
  }

  setJet(on: boolean) { this.jet.visible = on; }
  /** World position of a jet nozzle (0 = left, 1 = right). */
  nozzleWorld(i: number, out: THREE.Vector3) { this.nozzles[i].getWorldPosition(out); return out; }

  get accentColor() { return this.accent; }

  /** Reset animation state (new run / menu). */
  reset() {
    this.squash = 0; this.deadT = 0; this.kick = 0; this.runW = 0; this.yawOff = 0; this.wallOff = 0;
  }

  onEvent(e: PlayerEvent) {
    switch (e.t) {
      case 'land': this.squash = clamp(0.25 + e.impact / 26, 0.2, 1); break;
      case 'jump': this.kick = 1; break;
      case 'wallJump': this.kick = 1; break;
      case 'vault': this.vaultSide = Math.random() < 0.5 ? 1 : -1; break;
      default: break;
    }
  }

  /** Idle pose for menus (runner posing on the start platform). */
  update(dt: number, p: Player, camYaw = 0, menuMode = false) {
    this.time += dt;
    const t = this.time;
    const s = p.speed;
    const T = this.tgt;
    for (const k of KEYS) T[k] = 0;
    T.hipY = 0.92;

    this.squash = Math.max(0, this.squash - dt * 4.2);
    this.kick = Math.max(0, this.kick - dt * 5);

    // body orientation
    let yawTarget = p.heading;
    if (s < 0.8 && p.state === 'ground') yawTarget = this.facing;
    if (menuMode) yawTarget = camYaw + Math.PI * 0.88;
    this.facing = dampAngle(this.facing, yawTarget, p.state === 'wallrun' ? 25 : s > 12 ? 16 : 11, dt);

    let runWeightTarget = 0;
    let yawOffT = 0;
    let amp = 0;
    const sprint = clamp((s - 6) / 14, 0, 1);
    const stateRun = p.state === 'ground' && !p.sliding;

    if (p.state === 'dead') {
      this.deadT += dt;
      T.bodyX = -clamp(this.deadT * 1.6, 0, 1.5);
      T.shLz = -1.2; T.shRz = 1.2; T.shLx = 0.6; T.shRx = 0.6;
      T.thLx = 0.6; T.thRx = -0.3; T.knL = -0.8; T.knR = -0.5;
      T.hipY = 0.95;
    } else if (p.state === 'grind') {
      yawOffT = 1.15;
      T.hipY = 0.62;
      T.thLx = 0.95; T.knL = -1.55; T.thRx = 0.45; T.knR = -1.25;
      T.torsoX = -0.22; T.bodyX = -0.1;
      T.shLz = -1.15; T.shRz = 1.15; T.shLx = 0.15; T.shRx = 0.15; T.elL = 0.2; T.elR = 0.2;
      T.bodyZ = Math.sin(t * 3.2) * 0.07;
      T.headX = 0.1;
    } else if (p.state === 'vault') {
      const u = clamp(p.vault.t / p.vault.dur, 0, 1);
      const side = this.vaultSide;
      T.hipY = 0.98 + Math.sin(u * Math.PI) * 0.18;
      T.bodyX = -1.0 * smoothstep(0, 0.3, u) * (1 - smoothstep(0.7, 1, u) * 0.8);
      const reach = 1 - smoothstep(0.35, 0.8, u);
      T.shLx = T.shRx = lerp(0.5, 2.5, reach);
      T.shLz = -0.15; T.shRz = 0.15;
      T.elL = T.elR = 0.15;
      const tuck = 1 - smoothstep(0.55, 0.95, u);
      T.thLx = lerp(0.3, side > 0 ? 1.9 : 1.1, tuck); T.knL = -lerp(0.3, side > 0 ? 1.8 : 1.2, tuck);
      T.thRx = lerp(0.2, side > 0 ? 1.0 : 1.9, tuck); T.knR = -lerp(0.3, side > 0 ? 1.2 : 1.8, tuck);
      T.thLz = -0.15 * side; T.thRz = -0.15 * side;
      T.headX = 0.5 * smoothstep(0, 0.3, u);
    } else if (p.state === 'wallrun') {
      const side = p.wall.side;
      runWeightTarget = 1;
      amp = 0.85;
      T.hipY = 0.9;
      // Lean the head AWAY from the wall: rolling around the hips swings the feet in so they brush the wall.
      T.bodyZ = 0.3 * side;
      T.bodyX = -0.2;
      T.torsoY = 0;
      T.thLx = 0.15; T.thRx = 0.15;
      // wall-side arm stays tucked in (it would otherwise go through the wall), the far arm spreads for balance
      if (side > 0) { T.shRz = 0.15; T.shRx = 0.35; T.shLz = -1.15; T.shLx = 0.2; } else { T.shLz = -0.15; T.shLx = 0.35; T.shRz = 1.15; T.shRx = 0.2; }
      T.elL = 0.6; T.elR = 0.6;
    } else if (p.sliding) {
      T.hipY = 0.3;
      T.bodyX = 1.0;
      T.thLx = 0.55; T.knL = -0.1; T.thRx = 0.2; T.knR = -1.9;
      T.shLx = -0.6; T.shRx = -0.35; T.shLz = -0.55; T.shRz = 0.55; T.elL = 0.3; T.elR = 0.5;
      T.headX = -0.7;
      T.torsoX = -0.1;
    } else if (p.state === 'air') {
      const rising = p.vy > 1.5;
      if (rising) {
        T.bodyX = -0.18 - 0.1 * sprint;
        T.thLx = 1.0 + 0.2 * this.kick; T.knL = -1.15;
        T.thRx = -0.45; T.knR = -1.5;
        T.shLx = 1.9; T.shRx = 0.5; T.shLz = -0.35; T.shRz = 0.4; T.elL = 0.5; T.elR = 0.8;
      } else {
        const f = clamp(-p.vy / 14, 0, 1);
        T.bodyX = -0.12 - 0.15 * sprint;
        T.thLx = 0.55 - 0.1 * f; T.knL = -0.65;
        T.thRx = -0.25; T.knR = -0.75;
        T.shLz = -lerp(0.7, 1.35, f); T.shRz = lerp(0.7, 1.35, f);
        T.shLx = 0.5; T.shRx = 0.5; T.elL = 0.3; T.elR = 0.3;
      }
      T.headX = 0.1;
    } else if (stateRun) {
      // grounded locomotion
      const moving = s > 0.5;
      if (moving) {
        runWeightTarget = 1;
        amp = lerp(0.35, 0.98, clamp((s - 2) / 12, 0, 1));
        const lean = lerp(0.05, 0.5, clamp(s / 22, 0, 1));
        T.bodyX = -lean;
        T.torsoX = 0.1 * lean;
        T.elL = T.elR = lerp(0.5, 1.45, clamp((s - 3) / 9, 0, 1));
        T.thLx = T.thRx = lerp(0.08, 0.2, sprint);
        T.knL = T.knR = -lerp(0.1, 0.3, sprint);
        T.hipY = 0.92 - 0.05 * sprint;
        T.shLz = -0.12; T.shRz = 0.12;
      } else {
        // idle breathing
        const b = Math.sin(t * 1.7);
        T.torsoX = -0.02 + b * 0.012;
        T.shLx = 0.06 + b * 0.02; T.shRx = 0.06 + b * 0.02;
        T.elL = 0.18; T.elR = 0.18;
        T.shLz = -0.1; T.shRz = 0.1;
        T.hipY = 0.92 - b * 0.004;
      }
      if (p.stumble > 0) {
        const k = clamp(p.stumble / 0.4, 0, 1);
        T.bodyX -= 0.35 * k;
        T.shLx += Math.sin(t * 28) * 0.9 * k; T.shRx -= Math.sin(t * 28) * 0.9 * k;
        T.shLz -= 0.6 * k; T.shRz += 0.6 * k;
      }
    }

    // landing squash overlay
    const sq = this.squash;
    if (sq > 0 && (p.state === 'ground' || p.state === 'air')) {
      T.hipY -= 0.3 * sq;
      T.thLx += 0.9 * sq; T.thRx += 0.9 * sq;
      T.knL -= 1.25 * sq; T.knR -= 1.25 * sq;
      T.bodyX -= 0.35 * sq;
      T.shLx += 0.7 * sq; T.shRx += 0.7 * sq;
    }

    // run cycle phase
    if (runWeightTarget > 0) this.phase += dt * (3.2 + 0.93 * s) * (p.state === 'wallrun' ? 0.9 : 1);
    this.runW = damp(this.runW, runWeightTarget, 14, dt);
    this.yawOff = damp(this.yawOff, yawOffT, 12, dt);

    // smooth base pose
    const rate = p.state === 'vault' ? 30 : 18;
    for (const k of KEYS) this.cur[k] = damp(this.cur[k], T[k], rate, dt);
    const c = this.cur;

    // cycle overlay
    const sn = Math.sin(this.phase), cs = Math.cos(this.phase);
    const w = this.runW;
    const A = amp * w;
    const K = (0.55 + 0.9 * clamp(s / 14, 0, 1)) * w;
    const thL = sn * A, thR = -sn * A;
    const knLc = -Math.max(0, cs) * K, knRc = -Math.max(0, -cs) * K;
    const shLc = -sn * A * 1.05, shRc = sn * A * 1.05;
    const bob = Math.abs(cs) * 0.04 * w * (0.4 + sprint);

    this.body.position.y = c.hipY - bob;
    this.body.rotation.x = c.bodyX;
    this.body.rotation.z = c.bodyZ;
    this.torso.rotation.x = c.torsoX;
    this.torso.rotation.y = c.torsoY + sn * 0.16 * w * sprint;
    this.head.rotation.x = c.headX - c.bodyX * 0.35 - c.torsoX * 0.5;
    this.head.rotation.z = -c.bodyZ * 0.7; // keep the head fairly level while the body rolls
    this.hipL.rotation.x = c.thLx + thL; this.hipL.rotation.z = c.thLz;
    this.hipR.rotation.x = c.thRx + thR; this.hipR.rotation.z = c.thRz;
    this.knL.rotation.x = c.knL + knLc; this.knR.rotation.x = c.knR + knRc;
    this.shL.rotation.x = c.shLx + shLc; this.shL.rotation.z = c.shLz;
    this.shR.rotation.x = c.shRx + shRc; this.shR.rotation.z = c.shRz;
    this.elL.rotation.x = c.elL; this.elR.rotation.x = c.elR;
    // scarf tail streams behind with speed
    this.scarfTail.rotation.x = -clamp(s / 22, 0, 1) * 0.9 + Math.sin(t * 9) * 0.05 * clamp(s / 10, 0, 1);
    const wv = clamp(s / 12, 0, 1);
    for (let i = 0; i < this.scarfSegs.length; i++) this.scarfSegs[i].rotation.x = -0.05 + Math.sin(t * 11 - i * 0.9) * 0.16 * wv;

    const wOffT = p.state === 'wallrun' ? 0.15 : 0;
    this.wallOff = damp(this.wallOff, wOffT, 14, dt);
    this.root.position.set(p.x, p.y, p.z);
    if (this.wallOff > 0.001) this.root.position.set(p.x + p.wall.nx * this.wallOff, p.y, p.z + p.wall.nz * this.wallOff);
    this.root.rotation.y = this.facing + this.yawOff;
  }
}
