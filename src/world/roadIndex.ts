import type { CityManifest } from './cityData';

const CELL_SIZE = 50;

interface RoadPoint {
  x: number;
  z: number;
  yaw: number;
  name: string | null;
  distance: number;
}

export interface RoadIndex {
  nearest(x: number, z: number, accept?: (point: IndexedPoint) => boolean): RoadPoint;
}

export interface IndexedPoint {
  x: number;
  z: number;
  yaw: number;
  name: string | null;
}

const cellOf = (value: number) => Math.floor(value / CELL_SIZE);
const cellKey = (cx: number, cz: number) => `${cx},${cz}`;

export function createRoadIndex(manifest: CityManifest): RoadIndex {
  if (manifest.roadPoints.length === 0) throw new Error('City manifest has no road points');
  const cells = new Map<string, IndexedPoint[]>();
  let minCx = Infinity;
  let maxCx = -Infinity;
  let minCz = Infinity;
  let maxCz = -Infinity;
  for (const [x, z, yaw, nameIndex] of manifest.roadPoints) {
    const cx = cellOf(x);
    const cz = cellOf(z);
    minCx = Math.min(minCx, cx);
    maxCx = Math.max(maxCx, cx);
    minCz = Math.min(minCz, cz);
    maxCz = Math.max(maxCz, cz);
    const key = cellKey(cx, cz);
    const bucket = cells.get(key) ?? [];
    bucket.push({ x, z, yaw, name: nameIndex >= 0 ? manifest.roadNames[nameIndex] : null });
    cells.set(key, bucket);
  }

  return {
    nearest(x, z, accept) {
      const cx = cellOf(x);
      const cz = cellOf(z);
      const maxRing = Math.max(cx - minCx, maxCx - cx, cz - minCz, maxCz - cz);
      let best: IndexedPoint | null = null;
      let bestDistanceSq = Infinity;
      // Cells from ring r outward are at least r - 1 cells away, so a hit within that distance already wins.
      for (let ring = 0; ring <= maxRing && bestDistanceSq > ((ring - 1) * CELL_SIZE) ** 2; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
          for (let dz = -ring; dz <= ring; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
            for (const point of cells.get(cellKey(cx + dx, cz + dz)) ?? []) {
              const distanceSq = (point.x - x) ** 2 + (point.z - z) ** 2;
              if (distanceSq < bestDistanceSq && (!accept || accept(point))) {
                best = point;
                bestDistanceSq = distanceSq;
              }
            }
          }
        }
      }
      if (!best) throw new Error('No matching road point');
      return { ...best, distance: Math.sqrt(bestDistanceSq) };
    },
  };
}
