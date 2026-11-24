import type { LandMask } from './landMask.ts';
import type { Rect } from './types.ts';

const DIAGONAL = Math.SQRT2;

function distanceToSet(inSet: Uint8Array, width: number, height: number): Float32Array {
  const dist = new Float32Array(width * height);
  for (let i = 0; i < dist.length; i++) dist[i] = inSet[i] ? 0 : Infinity;
  const relax = (x: number, z: number, dx: number, dz: number, weight: number): void => {
    const nx = x + dx;
    const nz = z + dz;
    if (nx < 0 || nx >= width || nz < 0 || nz >= height) return;
    const candidate = dist[nz * width + nx]! + weight;
    if (candidate < dist[z * width + x]!) dist[z * width + x] = candidate;
  };
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      relax(x, z, -1, 0, 1);
      relax(x, z, 0, -1, 1);
      relax(x, z, -1, -1, DIAGONAL);
      relax(x, z, 1, -1, DIAGONAL);
    }
  }
  for (let z = height - 1; z >= 0; z--) {
    for (let x = width - 1; x >= 0; x--) {
      relax(x, z, 1, 0, 1);
      relax(x, z, 0, 1, 1);
      relax(x, z, 1, 1, DIAGONAL);
      relax(x, z, -1, 1, DIAGONAL);
    }
  }
  return dist;
}

export function bakeShoreField(mask: LandMask, area: Rect, texelMeters: number): { data: Uint8Array; width: number; height: number } {
  const width = Math.ceil((area.maxX - area.minX) / texelMeters);
  const height = Math.ceil((area.maxZ - area.minZ) / texelMeters);
  const land = new Uint8Array(width * height);
  const water = new Uint8Array(width * height);
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const isLand = mask.contains({ x: area.minX + (x + 0.5) * texelMeters, z: area.minZ + (z + 0.5) * texelMeters });
      land[z * width + x] = isLand ? 1 : 0;
      water[z * width + x] = isLand ? 0 : 1;
    }
  }
  const toLand = distanceToSet(land, width, height);
  const toWater = distanceToSet(water, width, height);
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    const sign = water[i] ? 1 : -1;
    const meters = (toLand[i]! - toWater[i]! - sign * 0.5) * texelMeters;
    data[i] = Math.min(255, Math.max(0, Math.round(128 + meters / 2)));
  }
  return { data, width, height };
}
