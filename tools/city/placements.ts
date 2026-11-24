import { pointInRing } from './projection.ts';
import type { Building, Road, Vec2 } from './types.ts';

const LAMP_SPACING = 30;
const LAMP_EDGE_OFFSET = 0.6;
const LAMP_OSM_CLEARANCE = 8;
const PALM_SPACING = 12;
const PALM_EDGE_OFFSET = 3;
const PALM_STREET = 'Ocean Drive';
const FOOTPRINT_CELL = 50;

export interface PolylineSample {
  point: Vec2;
  direction: Vec2;
}

export function polylineLength(points: Vec2[]): number {
  let length = 0;
  for (let i = 0; i < points.length - 1; i++) length += Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.z - points[i]!.z);
  return length;
}

export function samplePolyline(points: Vec2[], spacing: number, start: number): PolylineSample[] {
  const samples: PolylineSample[] = [];
  let next = start;
  let travelled = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length === 0) continue;
    const direction = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
    while (next <= travelled + length) {
      const t = next - travelled;
      samples.push({ point: { x: a.x + direction.x * t, z: a.z + direction.z * t }, direction });
      next += spacing;
    }
    travelled += length;
  }
  return samples;
}

export function slicePolyline(points: Vec2[], from: number, to: number): Vec2[] {
  const slice: Vec2[] = [];
  let travelled = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const end = travelled + length;
    if (end >= from && travelled <= to && length > 0) {
      const at = (s: number): Vec2 => {
        const t = Math.min(1, Math.max(0, (s - travelled) / length));
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      };
      if (slice.length === 0) slice.push(at(from));
      slice.push(at(Math.min(to, end)));
    }
    travelled = end;
  }
  return slice;
}

function leftOf(direction: Vec2): Vec2 {
  return { x: direction.z, z: -direction.x };
}

export interface FootprintIndex {
  contains(p: Vec2): boolean;
}

export function createFootprintIndex(buildings: Building[]): FootprintIndex {
  const cells = new Map<string, Building[]>();
  const cellKey = (cx: number, cz: number): string => `${cx}_${cz}`;
  for (const building of buildings) {
    const xs = building.outer.map((p) => p.x);
    const zs = building.outer.map((p) => p.z);
    for (let cx = Math.floor(Math.min(...xs) / FOOTPRINT_CELL); cx <= Math.floor(Math.max(...xs) / FOOTPRINT_CELL); cx++) {
      for (let cz = Math.floor(Math.min(...zs) / FOOTPRINT_CELL); cz <= Math.floor(Math.max(...zs) / FOOTPRINT_CELL); cz++) {
        const key = cellKey(cx, cz);
        const list = cells.get(key) ?? [];
        list.push(building);
        cells.set(key, list);
      }
    }
  }
  return {
    contains(p) {
      const candidates = cells.get(cellKey(Math.floor(p.x / FOOTPRINT_CELL), Math.floor(p.z / FOOTPRINT_CELL))) ?? [];
      return candidates.some((b) => pointInRing(p, b.outer) && !b.holes.some((hole) => pointInRing(p, hole)));
    },
  };
}

export function placeLamps(roads: Road[], osmLamps: Vec2[], footprints: FootprintIndex): { lamps: Vec2[]; procedural: number } {
  const procedural: Vec2[] = [];
  const nearOsmLamp = (p: Vec2): boolean =>
    osmLamps.some((lamp) => Math.hypot(lamp.x - p.x, lamp.z - p.z) < LAMP_OSM_CLEARANCE);
  for (const road of roads) {
    if (!road.drivable || road.kind === 'service') continue;
    const offset = road.width / 2 + LAMP_EDGE_OFFSET;
    samplePolyline(road.points, LAMP_SPACING, LAMP_SPACING / 2).forEach((sample, i) => {
      const side = i % 2 === 0 ? 1 : -1;
      const normal = leftOf(sample.direction);
      const lamp = { x: sample.point.x + normal.x * offset * side, z: sample.point.z + normal.z * offset * side };
      if (!nearOsmLamp(lamp) && !footprints.contains(lamp)) procedural.push(lamp);
    });
  }
  return { lamps: [...osmLamps, ...procedural], procedural: procedural.length };
}

export function placePalms(roads: Road[], trees: Vec2[], footprints: FootprintIndex): Vec2[] {
  const palms = [...trees];
  for (const road of roads) {
    if (!road.drivable || road.name !== PALM_STREET) continue;
    const offset = road.width / 2 + PALM_EDGE_OFFSET;
    for (const sample of samplePolyline(road.points, PALM_SPACING, PALM_SPACING / 2)) {
      const left = leftOf(sample.direction);
      const east = left.x >= 0 ? left : { x: -left.x, z: -left.z };
      palms.push({ x: sample.point.x + east.x * offset, z: sample.point.z + east.z * offset });
    }
  }
  return palms.filter((palm) => !footprints.contains(palm));
}
