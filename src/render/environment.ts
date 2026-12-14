import * as THREE from 'three';
import { THEMES, type ThemeDef } from '../sim/themes';
import { clamp, lerp } from '../sim/math';
import { makeGroundTexture } from './meshBuilder';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w * 0.9999;
}`;
const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uFog;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uStars;
uniform float uTime;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float t = clamp(h, 0.0, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(t, 0.55));
  col = mix(uFog, col, smoothstep(-0.02, 0.18, h));
  if (h < 0.0) col = mix(uFog, uFog * 0.7, clamp(-h * 3.0, 0.0, 1.0));
  // sun / moon
  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunCol * (pow(sd, 900.0) * 3.0 + pow(sd, 60.0) * 0.45 + pow(sd, 6.0) * 0.12);
  // stars
  if (uStars > 0.01 && h > 0.02) {
    vec3 q = floor(d * 260.0);
    float s = hash(q);
    float tw = 0.6 + 0.4 * sin(uTime * 2.0 + s * 40.0);
    col += vec3(step(0.9965, s) * tw * uStars * smoothstep(0.02, 0.3, h));
  }
  // aurora-ish haze band near the horizon for tinted themes
  col += uHorizon * 0.18 * exp(-abs(h - 0.08) * 14.0);
  gl_FragColor = vec4(col, 1.0);
}`;

const c1 = new THREE.Color();
const c2 = new THREE.Color();

function lerpHex(out: THREE.Color, a: number, b: number, t: number) {
  c1.setHex(a); c2.setHex(b);
  out.copy(c1).lerp(c2, t);
  return out;
}

export interface EnvState {
  fogNear: number;
  bloom: number;
  themeA: ThemeDef;
  themeB: ThemeDef;
  t: number;
}

export class Environment {
  readonly sky: THREE.Mesh;
  readonly ground: THREE.Mesh;
  readonly hemi: THREE.HemisphereLight;
  readonly sun: THREE.DirectionalLight;
  readonly fog: THREE.Fog;
  private skyMat: THREE.ShaderMaterial;
  private groundMat: THREE.MeshBasicMaterial;
  private tmp = new THREE.Color();
  private tmpV = new THREE.Vector3();
  private groundY = 0;
  state: EnvState = { fogNear: 40, bloom: 0.9, themeA: THEMES[0], themeB: THEMES[0], t: 1 };

  constructor(scene: THREE.Scene) {
    this.fog = new THREE.Fog(0x202030, 40, 300);
    scene.fog = this.fog;
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uFog: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uStars: { value: 0 }, uTime: { value: 0 },
      },
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    const gt = makeGroundTexture();
    gt.repeat.set(24, 24);
    this.groundMat = new THREE.MeshBasicMaterial({ map: gt, color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1440, 1440), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.renderOrder = -5;
    scene.add(this.ground);

    this.hemi = new THREE.HemisphereLight(0x8899ff, 0x202030, 0.9);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = -34; cam.right = 34; cam.top = 34; cam.bottom = -34; cam.near = 1; cam.far = 220;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    scene.add(this.sun, this.sun.target);
  }

  setShadows(on: boolean, size: number) {
    this.sun.castShadow = on;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      (this.sun.shadow as unknown as { map: unknown }).map = null;
    }
  }

  /** Apply blended theme environment. */
  update(dt: number, time: number, blend: [number, number, number], focus: THREE.Vector3, camPos: THREE.Vector3, groundTarget: number) {
    const A = THEMES[blend[0]], B = THEMES[blend[1]], t = blend[2];
    this.state.themeA = A; this.state.themeB = B; this.state.t = t;
    const u = this.skyMat.uniforms;
    lerpHex(u.uTop.value, A.sky[0], B.sky[0], t);
    lerpHex(u.uHorizon.value, A.sky[1], B.sky[1], t);
    lerpHex(u.uFog.value, A.fog, B.fog, t);
    this.fog.color.copy(u.uFog.value);
    this.fog.near = lerp(A.fogNear, B.fogNear, t);
    this.fog.far = lerp(A.fogFar, B.fogFar, t);
    this.state.fogNear = this.fog.near;
    lerpHex(u.uSunCol.value, A.sun, B.sun, t);
    u.uSunDir.value.set(lerp(A.sunDir[0], B.sunDir[0], t), lerp(A.sunDir[1], B.sunDir[1], t), lerp(A.sunDir[2], B.sunDir[2], t) - 0.3);
    u.uStars.value = lerp(A.stars, B.stars, t);
    u.uTime.value = time;
    this.state.bloom = lerp(A.bloom, B.bloom, t);

    // lights
    lerpHex(this.hemi.color, A.hemi[0], B.hemi[0], t);
    lerpHex(this.hemi.groundColor, A.hemi[1], B.hemi[1], t);
    this.hemi.intensity = lerp(A.hemi[2], B.hemi[2], t);
    lerpHex(this.sun.color, A.sun, B.sun, t);
    this.sun.intensity = lerp(A.sunI, B.sunI, t);
    const dir = this.tmpV.set(lerp(A.sunDir[0], B.sunDir[0], t), lerp(A.sunDir[1], B.sunDir[1], t), lerp(A.sunDir[2], B.sunDir[2], t)).normalize();
    // snap shadow focus to a grid to avoid shimmering
    const g = 2;
    const fx = Math.round(focus.x / g) * g, fy = Math.round(focus.y / g) * g, fz = Math.round(focus.z / g) * g;
    this.sun.target.position.set(fx, fy, fz);
    this.sun.position.set(fx + dir.x * 90, fy + dir.y * 90, fz + dir.z * 90);

    // sky follows camera
    this.sky.position.copy(camPos);
    // ground plane glow
    this.groundY = lerp(this.groundY || groundTarget, groundTarget, 1 - Math.exp(-2 * dt));
    const tile = 1440 / 24;
    this.ground.position.set(Math.round(camPos.x / tile) * tile, this.groundY, Math.round(camPos.z / tile) * tile);
    lerpHex(this.tmp, A.ground, B.ground, t);
    this.groundMat.color.copy(this.tmp).multiplyScalar(0.9 + 0.5 * (B.id === 7 || A.id === 7 ? 1 : 0));
    const underground = lerp(A.enclosed ? 1 : 0, B.enclosed ? 1 : 0, t);
    this.groundMat.opacity = clamp(0.95 - underground * 0.7, 0.2, 1);
  }
}
