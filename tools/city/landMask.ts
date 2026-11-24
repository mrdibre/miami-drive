import { lerp } from './clip.ts';
import { pointInRing } from './projection.ts';
import type { Ring, Vec2 } from './types.ts';

const CELL = 50;

interface Edge {
  a: Vec2;
  b: Vec2;
}

export interface LandMask {
  contains(p: Vec2): boolean;
  splitOverLand(points: Vec2[]): Vec2[][];
}

function crossing(a: Vec2, b: Vec2, edge: Edge): number | null {
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = edge.b.x - edge.a.x;
  const sz = edge.b.z - edge.a.z;
  const denominator = rx * sz - rz * sx;
  if (denominator === 0) return null;
  const qx = edge.a.x - a.x;
  const qz = edge.a.z - a.z;
  const t = (qx * sz - qz * sx) / denominator;
  const u = (qx * rz - qz * rx) / denominator;
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? t : null;
}

export function createLandMask(land: Ring[], holes: Ring[]): LandMask {
  const cells = new Map<string, Edge[]>();
  const cellKey = (cx: number, cz: number): string => `${cx}_${cz}`;
  const cellRange = (a: Vec2, b: Vec2): [number, number, number, number] => [
    Math.floor(Math.min(a.x, b.x) / CELL),
    Math.floor(Math.max(a.x, b.x) / CELL),
    Math.floor(Math.min(a.z, b.z) / CELL),
    Math.floor(Math.max(a.z, b.z) / CELL),
  ];
  for (const ring of [...land, ...holes]) {
    for (let i = 0; i < ring.length; i++) {
      const edge = { a: ring[i]!, b: ring[(i + 1) % ring.length]! };
      const [minCx, maxCx, minCz, maxCz] = cellRange(edge.a, edge.b);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const key = cellKey(cx, cz);
          const list = cells.get(key) ?? [];
          list.push(edge);
          cells.set(key, list);
        }
      }
    }
  }

  const contains = (p: Vec2): boolean => land.some((ring) => pointInRing(p, ring)) && !holes.some((hole) => pointInRing(p, hole));

  const crossings = (a: Vec2, b: Vec2): number[] => {
    const found = new Set<number>();
    const [minCx, maxCx, minCz, maxCz] = cellRange(a, b);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        for (const edge of cells.get(cellKey(cx, cz)) ?? []) {
          const t = crossing(a, b, edge);
          if (t !== null) found.add(t);
        }
      }
    }
    return [...found].sort((x, y) => x - y);
  };

  return {
    contains,
    splitOverLand(points) {
      const pieces: Vec2[][] = [];
      let current: Vec2[] | null = null;
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i]!;
        const b = points[i + 1]!;
        const stops = [0, ...crossings(a, b), 1];
        for (let k = 0; k < stops.length - 1; k++) {
          const from = stops[k]!;
          const to = stops[k + 1]!;
          if (!contains(lerp(a, b, (from + to) / 2))) {
            current = null;
            continue;
          }
          if (current === null) {
            current = [lerp(a, b, from)];
            pieces.push(current);
          }
          current.push(lerp(a, b, to));
        }
      }
      return pieces;
    },
  };
}
