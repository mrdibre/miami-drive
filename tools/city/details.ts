import type { FootprintIndex, RoadClearance } from './placements.ts';
import { pointInRing } from './projection.ts';
import type { Building, BuildingStyle, DetailKind, DetailPlacement, Vec2 } from './types.ts';

interface FacadeGrid {
  floorHeight: number;
  columnWidth: number;
  margin: number;
  upperHeight: number;
}

// Mirrors the window grid of src/modules/city/features/surfaces/facadeMaterial.ts, so meshes line up with painted windows.
const FACADE_GRID: Record<Exclude<BuildingStyle, 'tower'>, FacadeGrid> = {
  deco: { floorHeight: 3.6, columnWidth: 3.2, margin: 1, upperHeight: 0.5 },
  residential: { floorHeight: 3, columnWidth: 2.8, margin: 0.8, upperHeight: 0.55 },
};
const ROOFLINE_CLEARANCE = 0.6;
const SHOPFRONT_TOP = 0.85;
const WINDOW_FRAME = 0.08;
const DECO_UPPER_HALF_HEIGHT = 0.9;
const FIN_MIN_WALL = 12;
const DECO_PARAPET = 0.9;

const AWNING_Y = 3.15;
const AWNING_WIDTH = 2.9;
const AWNING_SHARE = 0.6;
const EYEBROW_WIDTH = 1.94;
const BALCONY_WIDTH = 2.5;
const BALCONY_SLAB = 0.18;
const BALCONY_SHARE = 0.4;
const BALCONY_MIN_FLOORS = 4;
const FIN_WIDTH = 0.8;
const FIN_SINK = 1.2;
const FIN_SHARE = 0.5;

const FRONTAGE_REACH = 30;
const FRONTAGE_STEP = 1;
const NORMAL_PROBE = 0.05;
export const MESH_DETAILS_FLAG = 4;

interface BuildingDetails {
  placements: DetailPlacement[];
  walls: Set<number>;
}

const round = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;
const fract = (value: number): number => value - Math.floor(value);
const share = (seed: number, salt: number, chance: number): boolean => fract(Math.fround(Math.fround(seed) * salt)) <= chance;

export function facadeSeed(building: Building): number {
  return round(((building.id * 2654435761) >>> 0) / 2 ** 32, 4);
}

function columnCentres(grid: FacadeGrid, length: number): number[] {
  const usable = length - grid.margin * 2;
  const columns = Math.floor(Math.max(usable, 0) / grid.columnWidth);
  const start = grid.margin + (usable - columns * grid.columnWidth) / 2;
  return Array.from({ length: columns }, (_, i) => start + (i + 0.5) * grid.columnWidth);
}

function facesStreet(mid: Vec2, outward: Vec2, frontage: RoadClearance, footprints: FootprintIndex): boolean {
  for (let d = FRONTAGE_STEP; d <= FRONTAGE_REACH; d += FRONTAGE_STEP) {
    const p = { x: mid.x + outward.x * d, z: mid.z + outward.z * d };
    if (footprints.contains(p)) return false;
    if (!frontage.clear(p, 0)) return true;
  }
  return false;
}

function wallPieces(building: Building, height: number, length: number, seed: number): { kind: DetailKind; u: number; y: number; width: number }[] {
  const pieces: { kind: DetailKind; u: number; y: number; width: number }[] = [];
  const clearance = height - ROOFLINE_CLEARANCE;
  if (building.style === 'deco') {
    const grid = FACADE_GRID.deco;
    const columns = columnCentres(grid, length);
    if (share(seed, 13.7, AWNING_SHARE) && grid.floorHeight * SHOPFRONT_TOP <= clearance) {
      for (const u of columns) pieces.push({ kind: 'awning', u, y: AWNING_Y, width: AWNING_WIDTH });
    }
    for (let floor = 1; (floor + 0.5 + grid.upperHeight / 2) * grid.floorHeight <= clearance; floor++) {
      const y = (floor + 0.5) * grid.floorHeight + DECO_UPPER_HALF_HEIGHT + WINDOW_FRAME;
      for (const u of columns) pieces.push({ kind: 'eyebrow', u, y, width: EYEBROW_WIDTH });
    }
    if (length >= FIN_MIN_WALL && share(seed, 11, FIN_SHARE)) {
      pieces.push({ kind: 'fin', u: length / 2, y: height + DECO_PARAPET - FIN_SINK, width: FIN_WIDTH });
    }
  } else if (building.style === 'residential') {
    const grid = FACADE_GRID.residential;
    if (!share(seed, 5.31, BALCONY_SHARE) || Math.floor(height / grid.floorHeight) < BALCONY_MIN_FLOORS) return pieces;
    const columns = columnCentres(grid, length);
    for (let floor = 1; (floor + 0.5 + grid.upperHeight / 2) * grid.floorHeight <= clearance; floor++) {
      for (const u of columns) pieces.push({ kind: 'balcony', u, y: floor * grid.floorHeight - BALCONY_SLAB, width: BALCONY_WIDTH });
    }
  }
  return pieces;
}

export function placeDetails(building: Building, frontage: RoadClearance, footprints: FootprintIndex): BuildingDetails {
  const details: BuildingDetails = { placements: [], walls: new Set() };
  if (building.style === 'tower') return details;
  const seed = facadeSeed(building);
  const ring = building.outer;
  ring.forEach((from, i) => {
    const to = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    if (length === 0) return;
    const along = { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
    const mid = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
    const left = { x: along.z, z: -along.x };
    const inward = pointInRing({ x: mid.x + left.x * NORMAL_PROBE, z: mid.z + left.z * NORMAL_PROBE }, ring);
    const outward = inward ? { x: -left.x, z: -left.z } : left;
    if (!facesStreet(mid, outward, frontage, footprints)) return;
    const pieces = wallPieces(building, building.height, round(length, 2), seed);
    if (pieces.length === 0) return;
    details.walls.add(i);
    const yaw = round(Math.atan2(outward.x, outward.z), 3);
    for (const { kind, u, y, width } of pieces) {
      details.placements.push({ kind, x: round(from.x + along.x * u, 2), y: round(y, 2), z: round(from.z + along.z * u, 2), yaw, width });
    }
  });
  return details;
}
