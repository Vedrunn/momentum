import * as THREE from 'three';
import { POWERS, type Pickup, type PowerKind } from '../sim/powers';

/** Vector icons for the powerups, drawn on canvases (used in the world and the HUD). */
function hex(c: number) { return '#' + c.toString(16).padStart(6, '0'); }

function drawIcon(kind: PowerKind): HTMLCanvasElement {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  const col = hex(POWERS[kind].color);
  // disc + ring
  const g = x.createRadialGradient(S / 2, S / 2, 6, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(10,14,28,0.9)'); g.addColorStop(0.8, 'rgba(10,14,28,0.78)'); g.addColorStop(1, 'rgba(10,14,28,0)');
  x.fillStyle = g; x.beginPath(); x.arc(S / 2, S / 2, S / 2 - 2, 0, 7); x.fill();
  x.strokeStyle = col; x.lineWidth = 7; x.beginPath(); x.arc(S / 2, S / 2, S / 2 - 12, 0, 7); x.stroke();
  x.fillStyle = col; x.strokeStyle = '#fff'; x.lineWidth = 0; x.lineJoin = 'round'; x.lineCap = 'round';
  x.save(); x.translate(S / 2, S / 2);
  switch (kind) {
    case 'jetpack': { // rocket
      x.fillStyle = '#fff';
      x.beginPath(); x.moveTo(0, -34); x.quadraticCurveTo(15, -14, 12, 16); x.lineTo(-12, 16); x.quadraticCurveTo(-15, -14, 0, -34); x.fill();
      x.fillStyle = col; x.beginPath(); x.arc(0, -6, 6, 0, 7); x.fill();
      x.fillStyle = col; x.beginPath(); x.moveTo(-12, 4); x.lineTo(-24, 22); x.lineTo(-12, 16); x.fill(); x.beginPath(); x.moveTo(12, 4); x.lineTo(24, 22); x.lineTo(12, 16); x.fill();
      x.fillStyle = '#ffd23f'; x.beginPath(); x.moveTo(-7, 18); x.lineTo(0, 38); x.lineTo(7, 18); x.fill();
      break;
    }
    case 'turbo': { // lightning bolt
      x.fillStyle = '#fff';
      x.beginPath(); x.moveTo(8, -36); x.lineTo(-18, 4); x.lineTo(-2, 4); x.lineTo(-10, 36); x.lineTo(20, -8); x.lineTo(3, -8); x.closePath(); x.fill();
      break;
    }
    case 'springs': { // coil spring
      x.strokeStyle = '#fff'; x.lineWidth = 8;
      x.beginPath(); x.moveTo(-14, 32);
      for (let i = 0; i < 5; i++) { x.lineTo(14, 22 - i * 13); x.lineTo(-14, 16 - i * 13); }
      x.stroke();
      x.fillStyle = col; x.fillRect(-18, 34, 36, 7);
      break;
    }
    case 'focus': { // hourglass
      x.fillStyle = '#fff';
      x.beginPath(); x.moveTo(-18, -34); x.lineTo(18, -34); x.lineTo(3, -2); x.lineTo(18, 34); x.lineTo(-18, 34); x.lineTo(-3, -2); x.closePath(); x.fill();
      x.fillStyle = col; x.beginPath(); x.moveTo(-10, -26); x.lineTo(10, -26); x.lineTo(0, -8); x.closePath(); x.fill();
      x.beginPath(); x.moveTo(-12, 30); x.lineTo(12, 30); x.lineTo(0, 12); x.closePath(); x.fill();
      break;
    }
    case 'net': { // shield with mesh
      x.fillStyle = '#fff';
      x.beginPath(); x.moveTo(0, -36); x.lineTo(28, -26); x.lineTo(26, 8); x.quadraticCurveTo(22, 28, 0, 38); x.quadraticCurveTo(-22, 28, -26, 8); x.lineTo(-28, -26); x.closePath(); x.fill();
      x.strokeStyle = col; x.lineWidth = 4;
      x.beginPath(); x.moveTo(-22, -12); x.lineTo(22, -12); x.moveTo(-22, 6); x.lineTo(22, 6); x.moveTo(-10, -30); x.lineTo(-10, 30); x.moveTo(10, -30); x.lineTo(10, 30); x.stroke();
      break;
    }
  }
  x.restore();
  return c;
}

export interface PowerIcons { canvas: Record<PowerKind, HTMLCanvasElement>; url: Record<PowerKind, string> }

export function makePowerIcons(): PowerIcons {
  const canvas = {} as Record<PowerKind, HTMLCanvasElement>;
  const url = {} as Record<PowerKind, string>;
  for (const k of Object.keys(POWERS) as PowerKind[]) { canvas[k] = drawIcon(k); url[k] = canvas[k].toDataURL(); }
  return { canvas, url };
}

function glowTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.3, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}

export interface PickupView { pk: Pickup; root: THREE.Group; ring: THREE.Mesh; icon: THREE.Sprite; baseY: number; seed: number }

/** Builds the floating collectible objects. Geometries and materials are shared. */
export class PickupFactory {
  private ringGeo = new THREE.TorusGeometry(0.62, 0.05, 8, 36);
  private beamGeo = new THREE.CylinderGeometry(0.05, 0.05, 9, 6, 1, true);
  private glowTex = glowTexture();
  private iconMat = new Map<PowerKind, THREE.SpriteMaterial>();
  private glowMat = new Map<PowerKind, THREE.SpriteMaterial>();
  private ringMat = new Map<PowerKind, THREE.MeshBasicMaterial>();
  private beamMat = new Map<PowerKind, THREE.MeshBasicMaterial>();

  constructor(icons: PowerIcons) {
    for (const k of Object.keys(POWERS) as PowerKind[]) {
      const col = POWERS[k].color;
      const tex = new THREE.CanvasTexture(icons.canvas[k]);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.iconMat.set(k, new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
      this.glowMat.set(k, new THREE.SpriteMaterial({ map: this.glowTex, color: col, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0.8 }));
      this.ringMat.set(k, new THREE.MeshBasicMaterial({ color: col, toneMapped: false }));
      this.beamMat.set(k, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    }
  }

  create(pk: Pickup): PickupView {
    const root = new THREE.Group();
    root.position.set(pk.x, pk.y, pk.z);
    const ring = new THREE.Mesh(this.ringGeo, this.ringMat.get(pk.kind)!);
    ring.rotation.x = Math.PI / 2.4;
    const glow = new THREE.Sprite(this.glowMat.get(pk.kind)!);
    glow.scale.set(3.2, 3.2, 1);
    const icon = new THREE.Sprite(this.iconMat.get(pk.kind)!);
    icon.scale.set(1.05, 1.05, 1);
    const beam = new THREE.Mesh(this.beamGeo, this.beamMat.get(pk.kind)!);
    beam.position.y = 4;
    root.add(glow, ring, icon, beam);
    return { pk, root, ring, icon, baseY: pk.y, seed: (pk.id * 1.7) % 6.28 };
  }

  update(v: PickupView, t: number) {
    v.root.visible = !v.pk.taken;
    if (v.pk.taken) return;
    v.root.position.y = v.baseY + Math.sin(t * 2.2 + v.seed) * 0.14;
    v.ring.rotation.z = t * 1.6 + v.seed;
    v.ring.rotation.y = Math.sin(t * 0.9 + v.seed) * 0.4;
    const s = 1.05 + Math.sin(t * 5 + v.seed) * 0.06;
    v.icon.scale.set(s, s, 1);
  }
}
