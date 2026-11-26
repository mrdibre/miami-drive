import { ORIGIN } from './bbox.ts';
import type { Ring, Vec2 } from './types.ts';

const EARTH_RADIUS = 6378137;
const METERS_PER_DEGREE = (EARTH_RADIUS * Math.PI) / 180;
const COS_ORIGIN_LAT = Math.cos((ORIGIN.lat * Math.PI) / 180);

export function project(lat: number, lon: number): Vec2 {
  return {
    x: METERS_PER_DEGREE * (lon - ORIGIN.lon) * COS_ORIGIN_LAT,
    z: -METERS_PER_DEGREE * (lat - ORIGIN.lat),
  };
}

export function signedArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a.x * -b.z - b.x * -a.z;
  }
  return sum / 2;
}

export function normalizeRing(ring: Ring, outer: boolean): Ring {
  const isOuter = signedArea(ring) > 0;
  return isOuter === outer ? ring : [...ring].reverse();
}

export function centroid(ring: Ring): Vec2 {
  let cx = 0;
  let cz = 0;
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const cross = a.x * b.z - b.x * a.z;
    area2 += cross;
    cx += (a.x + b.x) * cross;
    cz += (a.z + b.z) * cross;
  }
  return { x: cx / (3 * area2), z: cz / (3 * area2) };
}

export function pointInRing(p: Vec2, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function segmentsCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const side = (p: Vec2, q: Vec2, r: Vec2): number => Math.sign((q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}
