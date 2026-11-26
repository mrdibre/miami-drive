import { DataTexture, LinearFilter, RedFormat, UnsignedByteType } from 'three/webgpu';
import type { CityManifest } from './cityData';

export const POOL_TEXEL_METERS = 2;
const POOL_RADIUS = 10;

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
