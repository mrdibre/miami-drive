import {
  Color,
  CustomBlending,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OneFactor,
  PointLight,
  Quaternion,
  SrcAlphaFactor,
  Vector3,
  ZeroFactor,
  type Material,
} from 'three/webgpu';
import { palette } from '../../../../shared/theme/palette';

const SMOKE = { count: 96, life: 2.4, startSize: 0.35, endSize: 1.7 };
const FLAME = { count: 64, life: 0.55, startSize: 0.6, endSize: 0.12 };
const FLASH = { count: 2, life: 0.4, reach: 0.7 };
const SMOKE_OPACITY = 0.75;
const LIGHT_COUNT = 2;
const LIGHT_INTENSITY = 30;
const LIGHT_DISTANCE = 18;
const LIGHT_DECAY = 2;
const LIGHT_FLICKER = 0.3;
const LIGHT_FLICKER_RATE = 23;
const LIGHT_LIFT = 0.8;
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

export interface FireView {
  readonly group: Group;
  smoke(x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  flame(x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
  flash(x: number, y: number, z: number, radius: number): void;
  step(dt: number): void;
  glow(x: number, y: number, z: number): void;
  sync(alpha: number): void;
}

interface Pool {
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void;
  step(dt: number): void;
  sync(alpha: number): void;
}

function createPool(
  group: Group,
  material: Material,
  { count, life, startSize, endSize }: { count: number; life: number; startSize: number; endSize: number },
  fade: Color | null,
): Pool {
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 1), material, count);
  mesh.frustumCulled = false;
  mesh.visible = false;
  group.add(mesh);
  const position = new Float32Array(count * 3);
  const previous = new Float32Array(count * 3);
  const velocity = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const age = new Float32Array(count).fill(life);
  const matrix = new Matrix4();
  const at = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3();
  const tint = new Color();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, HIDDEN);
  if (fade) for (let i = 0; i < count; i++) mesh.setColorAt(i, fade);
  let next = 0;
  let alive = 0;

  return {
    emit(x, y, z, vx, vy, vz, emitSize) {
      const i = next;
      next = (next + 1) % count;
      if (age[i]! >= life) alive++;
      position[i * 3] = previous[i * 3] = x;
      position[i * 3 + 1] = previous[i * 3 + 1] = y;
      position[i * 3 + 2] = previous[i * 3 + 2] = z;
      velocity[i * 3] = vx;
      velocity[i * 3 + 1] = vy;
      velocity[i * 3 + 2] = vz;
      size[i] = emitSize;
      age[i] = 0;
    },
    step(dt) {
      if (alive === 0) return;
      for (let i = 0; i < count; i++) {
        if (age[i]! >= life) continue;
        age[i]! += dt;
        if (age[i]! >= life) alive--;
        for (let k = i * 3; k < i * 3 + 3; k++) {
          previous[k] = position[k]!;
          position[k]! += velocity[k]! * dt;
        }
      }
    },
    sync(alpha) {
      mesh.visible = alive > 0;
      if (!mesh.visible) return;
      for (let i = 0; i < count; i++) {
        if (age[i]! >= life) {
          mesh.setMatrixAt(i, HIDDEN);
          continue;
        }
        const t = age[i]! / life;
        const k = i * 3;
        at.set(
          previous[k]! + (position[k]! - previous[k]!) * alpha,
          previous[k + 1]! + (position[k + 1]! - previous[k + 1]!) * alpha,
          previous[k + 2]! + (position[k + 2]! - previous[k + 2]!) * alpha,
        );
        scale.setScalar(size[i]! * (startSize + (endSize - startSize) * t));
        mesh.setMatrixAt(i, matrix.compose(at, rotation, scale));
        if (fade) mesh.setColorAt(i, tint.copy(fade).multiplyScalar(1 - t));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (fade && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

export function createFireView(): FireView {
  const group = new Group();
  // Additive in colour only: post-processing reads alpha as coverage when it lays effects over the anti-aliased scene, and glow covers nothing.
  const glowMaterial = () =>
    new MeshBasicMaterial({
      color: '#ffffff',
      blending: CustomBlending,
      blendSrc: SrcAlphaFactor,
      blendDst: OneFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      transparent: true,
      depthWrite: false,
    });
  const fire = new Color(palette.fire);
  const smoke = createPool(
    group,
    new MeshStandardMaterial({ color: palette.smoke, roughness: 1, transparent: true, opacity: SMOKE_OPACITY, depthWrite: false }),
    SMOKE,
    null,
  );
  const flames = createPool(group, glowMaterial(), FLAME, fire);
  const flashes = createPool(group, glowMaterial(), { ...FLASH, startSize: 0, endSize: FLASH.reach }, fire);
  const lights = Array.from({ length: LIGHT_COUNT }, () => {
    const light = new PointLight(palette.fire, 0, LIGHT_DISTANCE, LIGHT_DECAY);
    group.add(light);
    return light;
  });
  let lit = 0;
  let seconds = 0;

  return {
    group,
    smoke(x, y, z, vx, vy, vz) {
      smoke.emit(x, y, z, vx, vy, vz, 1);
    },
    flame(x, y, z, vx, vy, vz) {
      flames.emit(x, y, z, vx, vy, vz, 1);
    },
    flash(x, y, z, radius) {
      flashes.emit(x, y, z, 0, 0, 0, radius);
    },
    step(dt) {
      seconds += dt;
      smoke.step(dt);
      flames.step(dt);
      flashes.step(dt);
    },
    glow(x, y, z) {
      if (lit >= LIGHT_COUNT) return;
      const light = lights[lit]!;
      light.position.set(x, y + LIGHT_LIFT, z);
      light.intensity = LIGHT_INTENSITY * (1 - LIGHT_FLICKER + LIGHT_FLICKER * Math.sin(seconds * LIGHT_FLICKER_RATE + lit) ** 2);
      lit++;
    },
    sync(alpha) {
      for (let i = lit; i < LIGHT_COUNT; i++) lights[i]!.intensity = 0;
      lit = 0;
      smoke.sync(alpha);
      flames.sync(alpha);
      flashes.sync(alpha);
    },
  };
}
