import { samplePolyline } from './polyline.ts';
import { pointInRing } from './projection.ts';
import type { Building, Road, Vec2 } from './types.ts';

const LAMP_SPACING = 30;
const LAMP_EDGE_OFFSET = 0.6;
const LAMP_OSM_CLEARANCE = 8;
const PALM_SPACING = 12;
const PALM_EDGE_OFFSET = 3;
const PALM_STREET = 'Ocean Drive';
const FOOTPRINT_CELL = 50;
const ROAD_CELL = 25;
const LAMP_RADIUS = 0.12;
const PALM_RADIUS = 0.2;
const ROAD_MARGIN = 0.3;
const MAX_POST_RADIUS = Math.max(LAMP_RADIUS, PALM_RADIUS);

function leftOf(direction: Vec2): Vec2 {
  return { x: direction.z, z: -direction.x };
}

export interface FootprintIndex {
  contains(p: Vec2): boolean;
  near(p: Vec2, margin: number): boolean;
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
  const candidatesAt = (p: Vec2): Building[] => cells.get(cellKey(Math.floor(p.x / FOOTPRINT_CELL), Math.floor(p.z / FOOTPRINT_CELL))) ?? [];
  const contains = (p: Vec2): boolean =>
    candidatesAt(p).some((b) => pointInRing(p, b.outer) && !b.holes.some((hole) => pointInRing(p, hole)));
  const nearRing = (p: Vec2, ring: Vec2[], margin: number): boolean =>
    ring.some((a, i) => distanceToSegment(p, a, ring[(i + 1) % ring.length]!) < margin);
  return {
    contains,
    near(p, margin) {
      if (contains(p)) return true;
      const candidates = new Set<Building>();
      for (const dx of [-margin, margin]) {
        for (const dz of [-margin, margin]) for (const b of candidatesAt({ x: p.x + dx, z: p.z + dz })) candidates.add(b);
      }
      return [...candidates].some((b) => [b.outer, ...b.holes].some((ring) => nearRing(p, ring, margin)));
    },
  };
}

export interface RoadClearance {
  clear(p: Vec2, radius: number): boolean;
}

interface RoadSegment {
  a: Vec2;
  b: Vec2;
  half: number;
}

function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSquared));
  return Math.hypot(a.x + t * dx - p.x, a.z + t * dz - p.z);
}

export function createRoadClearance(roads: Road[]): RoadClearance {
  const cells = new Map<string, RoadSegment[]>();
  const cellKey = (cx: number, cz: number): string => `${cx}_${cz}`;
  for (const road of roads) {
    if (!road.drivable) continue;
    const half = road.width / 2;
    const reach = half + MAX_POST_RADIUS + ROAD_MARGIN;
    for (let i = 0; i < road.points.length - 1; i++) {
      const segment = { a: road.points[i]!, b: road.points[i + 1]!, half };
      const minCx = Math.floor((Math.min(segment.a.x, segment.b.x) - reach) / ROAD_CELL);
      const maxCx = Math.floor((Math.max(segment.a.x, segment.b.x) + reach) / ROAD_CELL);
      const minCz = Math.floor((Math.min(segment.a.z, segment.b.z) - reach) / ROAD_CELL);
      const maxCz = Math.floor((Math.max(segment.a.z, segment.b.z) + reach) / ROAD_CELL);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const key = cellKey(cx, cz);
          const list = cells.get(key) ?? [];
          list.push(segment);
          cells.set(key, list);
        }
      }
    }
  }
  return {
    clear(p, radius) {
      const candidates = cells.get(cellKey(Math.floor(p.x / ROAD_CELL), Math.floor(p.z / ROAD_CELL))) ?? [];
      return candidates.every((s) => distanceToSegment(p, s.a, s.b) >= s.half + radius + ROAD_MARGIN);
    },
  };
}

export function placeLamps(
  roads: Road[],
  osmLamps: Vec2[],
  footprints: FootprintIndex,
  clearance: RoadClearance,
): { lamps: Vec2[]; procedural: number } {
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
  const offRoad = (lamp: Vec2): boolean => clearance.clear(lamp, LAMP_RADIUS);
  const kept = procedural.filter(offRoad);
  return { lamps: [...osmLamps.filter(offRoad), ...kept], procedural: kept.length };
}

export function placePalms(roads: Road[], trees: Vec2[], footprints: FootprintIndex, clearance: RoadClearance): Vec2[] {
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
  return palms.filter((palm) => !footprints.contains(palm) && clearance.clear(palm, PALM_RADIUS));
}
