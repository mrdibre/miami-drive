import type { LandMask } from './landMask.ts';
import { samplePolyline, slicePolyline } from './polyline.ts';
import { pointInRing } from './projection.ts';
import { sidewalkSpans } from './sidewalks.ts';
import type { Area, Building, PropPlacement, Road, Vec2 } from './types.ts';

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
const HYDRANT_SPACING = 50;
const HYDRANT_KERB_OFFSET = 0.5;
const HYDRANT_RADIUS = 0.16;
const HYDRANT_CORNER_CLEARANCE = 8;
const HYDRANT_CROSSING_CLEARANCE = 8;
const HYDRANT_POST_CLEARANCE = 2;
const HYDRANT_FOOTPRINT_CLEARANCE = 1.2;
const HYDRANT_SPAWN_CLEARANCE = 3;
const DRIVEWAY_CLEARANCE = 1.5;
const BENCH_SPACING = 20;
const BENCH_PATH_OFFSET = 0.6;
const BENCH_HALF_LENGTH = 0.9;
const BENCH_CLEAR_ZONE = 1.2;
const BENCH_REACH = BENCH_HALF_LENGTH + BENCH_CLEAR_ZONE;
const BENCH_SPACING_MIN = 3;
const SEA_REACH = 250;
const SEA_STEP = 10;
const MAX_CLEARANCE_RADIUS = Math.max(LAMP_RADIUS, PALM_RADIUS, DRIVEWAY_CLEARANCE, BENCH_REACH);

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
  clear(p: Vec2, radius: number, ignore?: Road): boolean;
}

interface RoadSegment {
  a: Vec2;
  b: Vec2;
  half: number;
  road: Road;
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
    const half = road.width / 2;
    const reach = half + MAX_CLEARANCE_RADIUS + ROAD_MARGIN;
    for (let i = 0; i < road.points.length - 1; i++) {
      const segment = { a: road.points[i]!, b: road.points[i + 1]!, half, road };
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
    clear(p, radius, ignore) {
      const candidates = cells.get(cellKey(Math.floor(p.x / ROAD_CELL), Math.floor(p.z / ROAD_CELL))) ?? [];
      return candidates.every((s) => s.road.id === ignore?.id || distanceToSegment(p, s.a, s.b) >= s.half + radius + ROAD_MARGIN);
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

function facing(direction: Vec2): number {
  return Math.atan2(direction.x, direction.z);
}

interface PointIndex {
  near(p: Vec2, radius: number): boolean;
  add(p: Vec2): void;
}

function createPointIndex(points: Vec2[]): PointIndex {
  const cells = new Map<string, Vec2[]>();
  const cellKey = (cx: number, cz: number): string => `${cx}_${cz}`;
  const add = (p: Vec2): void => {
    const key = cellKey(Math.floor(p.x / ROAD_CELL), Math.floor(p.z / ROAD_CELL));
    cells.set(key, [...(cells.get(key) ?? []), p]);
  };
  for (const p of points) add(p);
  return {
    add,
    near(p, radius) {
      for (let cx = Math.floor((p.x - radius) / ROAD_CELL); cx <= Math.floor((p.x + radius) / ROAD_CELL); cx++) {
        for (let cz = Math.floor((p.z - radius) / ROAD_CELL); cz <= Math.floor((p.z + radius) / ROAD_CELL); cz++) {
          if ((cells.get(cellKey(cx, cz)) ?? []).some((q) => Math.hypot(q.x - p.x, q.z - p.z) < radius)) return true;
        }
      }
      return false;
    },
  };
}

interface HydrantSurroundings {
  footprints: FootprintIndex;
  clearance: RoadClearance;
  driveways: RoadClearance;
  mask: LandMask;
  cutsFor: (road: Road) => [number, number][];
  crossings: [Vec2, Vec2][];
  posts: Vec2[];
  spawns: Vec2[];
}

export function placeHydrants(roads: Road[], surroundings: HydrantSurroundings): PropPlacement[] {
  const { footprints, clearance, driveways, mask, cutsFor, crossings, spawns } = surroundings;
  const posts = createPointIndex(surroundings.posts);
  const nearCrossing = (p: Vec2): boolean => crossings.some(([a, b]) => distanceToSegment(p, a, b) < HYDRANT_CROSSING_CLEARANCE);
  const hydrants: PropPlacement[] = [];
  for (const road of roads) {
    if (!road.sidewalks) continue;
    const offset = road.width / 2 + HYDRANT_KERB_OFFSET;
    let index = 0;
    for (const [from, to] of sidewalkSpans(road, cutsFor(road))) {
      const start = from + HYDRANT_CORNER_CLEARANCE;
      const end = to - HYDRANT_CORNER_CLEARANCE;
      if (end <= start) continue;
      for (const sample of samplePolyline(slicePolyline(road.points, start, end), HYDRANT_SPACING, 0)) {
        const side = index++ % 2 === 0 ? 1 : -1;
        const normal = leftOf(sample.direction);
        const p = { x: sample.point.x + normal.x * offset * side, z: sample.point.z + normal.z * offset * side };
        if (!mask.contains(p) || footprints.near(p, HYDRANT_FOOTPRINT_CLEARANCE)) continue;
        if (!clearance.clear(p, HYDRANT_RADIUS) || !driveways.clear(p, DRIVEWAY_CLEARANCE)) continue;
        if (posts.near(p, HYDRANT_POST_CLEARANCE) || nearCrossing(p)) continue;
        if (spawns.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < HYDRANT_SPAWN_CLEARANCE)) continue;
        hydrants.push({ ...p, yaw: facing({ x: -normal.x * side, z: -normal.z * side }) });
      }
    }
  }
  return hydrants;
}

interface BenchSurroundings {
  footprints: FootprintIndex;
  clearance: RoadClearance;
  paths: RoadClearance;
  mask: LandMask;
  areas: Area[];
  posts: Vec2[];
}

function insideArea(p: Vec2, areas: Area[]): boolean {
  return areas.some((area) => pointInRing(p, area.outer) && !area.holes.some((hole) => pointInRing(p, hole)));
}

function seaSide(p: Vec2, normal: Vec2, mask: LandMask): 1 | -1 | null {
  const reach = (side: 1 | -1): number => {
    for (let d = SEA_STEP; d <= SEA_REACH; d += SEA_STEP) {
      if (!mask.contains({ x: p.x + normal.x * d * side, z: p.z + normal.z * d * side })) return d;
    }
    return Infinity;
  };
  const left = reach(1);
  const right = reach(-1);
  if (left === right) return null;
  return left < right ? 1 : -1;
}

export function placeBenches(roads: Road[], surroundings: BenchSurroundings): PropPlacement[] {
  const { footprints, clearance, paths, mask, areas } = surroundings;
  const beaches = areas.filter((area) => area.kind === 'beach');
  const parks = areas.filter((area) => area.kind === 'park');
  const posts = createPointIndex(surroundings.posts);
  const placed = createPointIndex([]);
  const benches: PropPlacement[] = [];
  for (const road of roads) {
    if (road.kind !== 'path') continue;
    const offset = road.width / 2 + BENCH_PATH_OFFSET;
    samplePolyline(road.points, BENCH_SPACING, BENCH_SPACING / 2).forEach((sample, i) => {
      const normal = leftOf(sample.direction);
      const sea = seaSide(sample.point, normal, mask);
      const at = (side: 1 | -1): Vec2 => ({ x: sample.point.x + normal.x * offset * side, z: sample.point.z + normal.z * offset * side });
      let side: 1 | -1;
      let towardPath: boolean;
      if (sea !== null && insideArea(at(sea), [...beaches, ...parks])) {
        side = sea;
        towardPath = false;
      } else {
        side = i % 2 === 0 ? 1 : -1;
        towardPath = true;
        if (!insideArea(at(side), parks)) return;
      }
      const p = at(side);
      const along = sample.direction;
      const ends = [-1, 1].map((k) => ({ x: p.x + along.x * BENCH_REACH * k, z: p.z + along.z * BENCH_REACH * k }));
      if (!mask.contains(p) || ends.some((end) => !mask.contains(end))) return;
      if (footprints.near(p, BENCH_REACH) || !clearance.clear(p, BENCH_REACH) || !paths.clear(p, BENCH_CLEAR_ZONE, road)) return;
      if (posts.near(p, BENCH_REACH) || placed.near(p, BENCH_REACH + BENCH_SPACING_MIN)) return;
      const outward = { x: normal.x * side, z: normal.z * side };
      placed.add(p);
      benches.push({ ...p, yaw: facing(towardPath ? { x: -outward.x, z: -outward.z } : outward) });
    });
  }
  return benches;
}
