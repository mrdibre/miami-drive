import { DataTexture, Group, LinearFilter, PointLight, RedFormat, UnsignedByteType } from 'three/webgpu';
import { nightFactor } from '../shared/time/timeUniforms';
import { palette } from '../shared/theme/palette';
import type { CityManifest } from './cityData';

export const POOL_TEXEL_METERS = 2;
const POOL_RADIUS = 10;
const LIGHT_COUNT = 12;
const LIGHT_DISTANCE = 30;
const LIGHT_DECAY = 2;
const LIGHT_DROP = 0.2;
const LIGHT_INTENSITY = 5;
const RESELECT_MS = 250;

export interface StreetLights {
  group: Group;
  update(carX: number, carZ: number, now: number): void;
}

export function poolTextureSize(bounds: CityManifest['bounds']): { width: number; height: number } {
  return {
    width: Math.ceil((bounds.maxX - bounds.minX) / POOL_TEXEL_METERS),
    height: Math.ceil((bounds.maxZ - bounds.minZ) / POOL_TEXEL_METERS),
  };
}

export interface LampPool {
  texture: DataTexture;
  setLit(x: number, z: number, lit: boolean): void;
}

export function createLampPool(bounds: CityManifest['bounds'], lamps: readonly Float32Array[]): LampPool {
  const { width, height } = poolTextureSize(bounds);
  // The unclamped sums let a single lamp be taken out again where pools overlap past full brightness.
  const sums = new Uint16Array(width * height);
  const data = new Uint8Array(width * height);
  const reach = Math.ceil(POOL_RADIUS / POOL_TEXEL_METERS);
  const apply = (x: number, z: number, sign: 1 | -1) => {
    const column = Math.floor((x - bounds.minX) / POOL_TEXEL_METERS);
    const row = Math.floor((z - bounds.minZ) / POOL_TEXEL_METERS);
    for (let r = Math.max(0, row - reach); r <= Math.min(height - 1, row + reach); r++) {
      for (let c = Math.max(0, column - reach); c <= Math.min(width - 1, column + reach); c++) {
        const dx = bounds.minX + (c + 0.5) * POOL_TEXEL_METERS - x;
        const dz = bounds.minZ + (r + 0.5) * POOL_TEXEL_METERS - z;
        const falloff = Math.max(0, 1 - (dx * dx + dz * dz) / (POOL_RADIUS * POOL_RADIUS)) ** 2;
        const index = r * width + c;
        sums[index] = sums[index]! + sign * Math.round(255 * falloff);
        data[index] = Math.min(255, sums[index]!);
      }
    }
  };
  for (const list of lamps) {
    for (let i = 0; i < list.length; i += 2) apply(list[i]!, list[i + 1]!, 1);
  }
  const texture = new DataTexture(data, width, height, RedFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    setLit(x, z, lit) {
      apply(x, z, lit ? 1 : -1);
      texture.needsUpdate = true;
    },
  };
}

export function createStreetLights(lamps: readonly Float32Array[], height: number, standing: Uint8Array): StreetLights {
  const group = new Group();
  const positions = Float32Array.from(lamps.flatMap((list) => [...list]));
  const lampCount = positions.length / 2;
  const lights: PointLight[] = [];
  for (let i = 0; i < Math.min(LIGHT_COUNT, lampCount); i++) {
    const light = new PointLight(palette.lampLight, 0, LIGHT_DISTANCE, LIGHT_DECAY);
    light.position.y = height - LIGHT_DROP;
    lights.push(light);
    group.add(light);
  }

  const nearest = new Int32Array(lights.length);
  const nearestDistance = new Float64Array(lights.length);
  let selectedAt = Number.NEGATIVE_INFINITY;

  const select = (carX: number, carZ: number) => {
    nearestDistance.fill(Number.POSITIVE_INFINITY);
    for (let lamp = 0; lamp < lampCount; lamp++) {
      if (!standing[lamp]) continue;
      const dx = positions[lamp * 2]! - carX;
      const dz = positions[lamp * 2 + 1]! - carZ;
      const distance = dx * dx + dz * dz;
      let slot = lights.length - 1;
      if (distance >= nearestDistance[slot]!) continue;
      while (slot > 0 && nearestDistance[slot - 1]! > distance) {
        nearestDistance[slot] = nearestDistance[slot - 1]!;
        nearest[slot] = nearest[slot - 1]!;
        slot--;
      }
      nearestDistance[slot] = distance;
      nearest[slot] = lamp;
    }
    lights.forEach((light, slot) => {
      light.position.x = positions[nearest[slot]! * 2]!;
      light.position.z = positions[nearest[slot]! * 2 + 1]!;
    });
  };

  return {
    group,
    update(carX, carZ, now) {
      if (lights.length === 0) return;
      if (now - selectedAt >= RESELECT_MS) {
        selectedAt = now;
        select(carX, carZ);
      }
      for (let slot = 0; slot < lights.length; slot++) {
        lights[slot]!.intensity = standing[nearest[slot]!] ? LIGHT_INTENSITY * nightFactor.value : 0;
      }
    },
  };
}
