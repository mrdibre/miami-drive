import { emptyMesh, pushWall } from './geometry.ts';
import type { Color, MeshData } from './geometry.ts';
import { cityPalette } from './palette.ts';
import { signedArea } from './projection.ts';
import type { Building, Road, Vec2 } from './types.ts';

const NEON_STREET = 'Ocean Drive';
const MAX_STREET_DISTANCE = 30;
const MIN_EDGE_LENGTH = 4;
const FACING_THRESHOLD = 0.7;
const STRIP_BOTTOM = 3.4;
const STRIP_TOP = 3.6;
const WALL_OFFSET = 0.08;
const END_INSET = 0.5;
const NEON_COLORS: Color[] = [cityPalette.mint, cityPalette.coral, cityPalette.sunsetOrange, cityPalette.violet];

function nearestOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSquared));
  return { x: a.x + t * dx, z: a.z + t * dz };
}

function nearestOnStreet(p: Vec2, streets: Vec2[][]): { point: Vec2; distance: number } | null {
  let best: { point: Vec2; distance: number } | null = null;
  for (const points of streets) {
    for (let i = 0; i < points.length - 1; i++) {
      const point = nearestOnSegment(p, points[i]!, points[i + 1]!);
      const distance = Math.hypot(point.x - p.x, point.z - p.z);
      if (!best || distance < best.distance) best = { point, distance };
    }
  }
  return best;
}

function stripFor(building: Building, streets: Vec2[][]): MeshData {
  const mesh = emptyMesh();
  const color = NEON_COLORS[building.id % NEON_COLORS.length]!;
  const ring = signedArea(building.outer) > 0 ? building.outer : [...building.outer].reverse();
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < MIN_EDGE_LENGTH) continue;
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    const normal = { x: -uz, z: ux };
    const middle = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const street = nearestOnStreet(middle, streets);
    if (!street || street.distance > MAX_STREET_DISTANCE || street.distance === 0) continue;
    const facing = ((street.point.x - middle.x) * normal.x + (street.point.z - middle.z) * normal.z) / street.distance;
    if (facing <= FACING_THRESHOLD) continue;
    const shift = (along: number): Vec2 => ({
      x: a.x + ux * along + normal.x * WALL_OFFSET,
      z: a.z + uz * along + normal.z * WALL_OFFSET,
    });
    pushWall(mesh, shift(END_INSET), shift(length - END_INSET), STRIP_BOTTOM, STRIP_TOP, color);
  }
  return mesh;
}

export function neonStrips(buildings: Building[], roads: Road[]): { building: Building; mesh: MeshData }[] {
  const streets = roads.filter((road) => road.name === NEON_STREET).map((road) => road.points);
  if (streets.length === 0) return [];
  return buildings
    .filter((building) => building.style === 'deco')
    .map((building) => ({ building, mesh: stripFor(building, streets) }))
    .filter(({ mesh }) => mesh.positions.length > 0);
}
