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
