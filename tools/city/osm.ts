import { BBOX } from './bbox.ts';
import { centroid, normalizeRing, pointInRing, project, signedArea } from './projection.ts';
import type {
  Area,
  AreaKind,
  Building,
  BuildingStyle,
  CityFeatures,
  Extraction,
  LaneCounts,
  Ring,
  Road,
  RoadKind,
  Vec2,
} from './types.ts';

type Tags = Record<string, string>;
interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Tags }
interface OsmWay { type: 'way'; id: number; nodes: number[]; tags?: Tags }
interface OsmMember { type: string; ref: number; role: string }
interface OsmRelation { type: 'relation'; id: number; members: OsmMember[]; tags?: Tags }
type OsmElement = OsmNode | OsmWay | OsmRelation;

const MIN_RING_AREA = 4;
const LEVEL_HEIGHT = 3.2;
const MIN_HEIGHT = 3;
const MAX_HEIGHT = 250;
const TOWER_HEIGHT = 40;
const DECO_MAX_HEIGHT = 25;
const DECO_RADIUS = 150;
const DECO_STREETS = new Set(['Ocean Drive', 'Collins Avenue']);
const LANE_WIDTH = 3.3;

const HEIGHT_BY_BUILDING: Record<string, number> = {
  house: 6,
  detached: 6,
  apartments: 12,
  residential: 12,
  commercial: 10,
  retail: 10,
  office: 10,
  hotel: 18,
  garage: 3.5,
  shed: 3.5,
  roof: 3.5,
};

const ROAD_BY_HIGHWAY: Record<string, { kind: RoadKind; width: number }> = {
  motorway: { kind: 'major', width: 10 },
  motorway_link: { kind: 'major', width: 10 },
  trunk: { kind: 'major', width: 10 },
  trunk_link: { kind: 'major', width: 10 },
  primary: { kind: 'major', width: 10 },
  primary_link: { kind: 'major', width: 10 },
  secondary: { kind: 'secondary', width: 8.5 },
  secondary_link: { kind: 'secondary', width: 8.5 },
  tertiary: { kind: 'local', width: 7.5 },
  tertiary_link: { kind: 'local', width: 7.5 },
  residential: { kind: 'local', width: 6.5 },
  unclassified: { kind: 'local', width: 6.5 },
  living_street: { kind: 'local', width: 6.5 },
  service: { kind: 'service', width: 4 },
  footway: { kind: 'path', width: 2.5 },
  path: { kind: 'path', width: 2.5 },
  pedestrian: { kind: 'path', width: 2.5 },
  cycleway: { kind: 'path', width: 2.5 },
  steps: { kind: 'path', width: 2.5 },
  track: { kind: 'path', width: 2.5 },
};

function laneCount(value: string | undefined): number | null {
  const count = Math.floor(Number(value));
  return Number.isFinite(count) && count >= 1 ? count : null;
}

function taggedLanes(tags: Tags, oneway: boolean): { counts: LaneCounts; total: number } | null {
  const total = laneCount(tags.lanes);
  if (oneway) return total ? { counts: { forward: total, backward: 0, turn: 0 }, total } : null;
  const forward = laneCount(tags['lanes:forward']);
  const backward = laneCount(tags['lanes:backward']);
  const split = (f: number, b: number, turn: number): { counts: LaneCounts; total: number } => ({ counts: { forward: f, backward: b, turn }, total: f + b + turn });
  if (forward && backward) return split(forward, backward, total && total > forward + backward ? 1 : 0);
  if (!total) return null;
  if (forward && total > forward) return split(forward, total - forward, 0);
  if (backward && total > backward) return split(total - backward, backward, 0);
  if (total < 2) return { counts: { forward: 1, backward: 1, turn: 0 }, total };
  return split(Math.floor(total / 2), Math.floor(total / 2), total % 2);
}

function areaKindOf(tags: Tags): AreaKind | null {
  if (tags.natural === 'beach' || tags.natural === 'sand') return 'beach';
  if (tags.natural === 'water') return 'water';
  if (
    ['park', 'garden', 'pitch', 'recreation_ground'].includes(tags.leisure ?? '') ||
    ['grass', 'recreation_ground'].includes(tags.landuse ?? '')
  ) {
    return 'park';
  }
  return null;
}

function featureOf(tags: Tags): string | null {
  return tags.building !== undefined ? 'building' : areaKindOf(tags);
}

function ringKey(ring: Ring): string {
  const points = ring.map((p) => `${p.x.toFixed(2)},${p.z.toFixed(2)}`);
  let start = 0;
  for (let i = 1; i < points.length; i++) if (points[i]! < points[start]!) start = i;
  return [...points.slice(start), ...points.slice(0, start)].join(';');
}

function parseHeight(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const match = /^\s*(\d+(?:\.\d+)?)\s*m?\s*$/.exec(raw);
  return match ? Number(match[1]) : null;
}

function buildingHeight(tags: Tags, footprintArea: number): number {
  const tagged = parseHeight(tags.height);
  const levels = Number(tags['building:levels']);
  let height: number;
  if (tagged !== null) height = tagged;
  else if (Number.isFinite(levels) && levels > 0) height = levels * LEVEL_HEIGHT;
  else if (HEIGHT_BY_BUILDING[tags.building ?? ''] !== undefined) height = HEIGHT_BY_BUILDING[tags.building!]!;
  else if (footprintArea < 150) height = 4;
  else if (footprintArea < 600) height = 8;
  else height = 12;
  return Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height));
}

function distanceToSegmentSquared(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSquared));
  const ex = a.x + t * dx - p.x;
  const ez = a.z + t * dz - p.z;
  return ex * ex + ez * ez;
}

function stitchRings(segments: number[][]): { rings: number[][]; unclosed: number } {
  const rings: number[][] = [];
  const open: number[][] = [];
  for (const nodes of segments) {
    if (nodes.length < 2) continue;
    if (nodes[0] === nodes[nodes.length - 1]) rings.push(nodes);
    else open.push(nodes);
  }
  const used = new Array<boolean>(open.length).fill(false);
  let unclosed = 0;
  for (let start = 0; start < open.length; start++) {
    if (used[start]) continue;
    used[start] = true;
    const chain = [...open[start]!];
    while (chain[0] !== chain[chain.length - 1]) {
      const tail = chain[chain.length - 1]!;
      let extended = false;
      for (let j = 0; j < open.length && !extended; j++) {
        if (used[j]) continue;
        const candidate = open[j]!;
        if (candidate[0] === tail) chain.push(...candidate.slice(1));
        else if (candidate[candidate.length - 1] === tail) chain.push(...[...candidate].reverse().slice(1));
        else continue;
        used[j] = true;
        extended = true;
      }
      if (!extended) break;
    }
    if (chain[0] === chain[chain.length - 1]) rings.push(chain);
    else unclosed++;
  }
  return { rings, unclosed };
}

export function extractFeatures(osm: { elements: unknown[] }): Extraction {
  const elements = osm.elements as OsmElement[];
  const warnings: string[] = [];
  const nodes = new Map<number, Vec2>();
  const ways = new Map<number, OsmWay>();
  const relations: OsmRelation[] = [];
  for (const element of elements) {
    if (element.type === 'node') nodes.set(element.id, project(element.lat, element.lon));
    else if (element.type === 'way') ways.set(element.id, element);
    else if (element.type === 'relation') relations.push(element);
  }

  const toPoints = (ids: number[]): Vec2[] => ids.flatMap((id) => nodes.get(id) ?? []);

  const toRing = (ids: number[], outer: boolean): Ring | null => {
    const open = ids.length > 1 && ids[0] === ids[ids.length - 1] ? ids.slice(0, -1) : ids;
    const ring = toPoints(open);
    if (ring.length < 3 || Math.abs(signedArea(ring)) < MIN_RING_AREA) return null;
    return normalizeRing(ring, outer);
  };

  const polygons: { id: number; tags: Tags; outer: Ring; holes: Ring[] }[] = [];
  const multipolygons = relations.filter((relation) => relation.tags?.type === 'multipolygon' && featureOf(relation.tags) !== null);
  const relationOuters = new Set(
    multipolygons.flatMap((relation) =>
      relation.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => `${m.ref}:${featureOf(relation.tags!)}`),
    ),
  );

  for (const way of ways.values()) {
    const tags = way.tags ?? {};
    const feature = featureOf(tags);
    if (feature === null || relationOuters.has(`${way.id}:${feature}`)) continue;
    if (way.nodes[0] !== way.nodes[way.nodes.length - 1]) continue;
    const outer = toRing(way.nodes, true);
    if (outer) polygons.push({ id: way.id, tags, outer, holes: [] });
  }

  let unclosedRings = 0;
  for (const relation of multipolygons) {
    const tags = relation.tags!;
    const memberNodes = (inner: boolean): number[][] =>
      relation.members
        .filter((m) => m.type === 'way' && (m.role === 'inner') === inner)
        .map((m) => ways.get(m.ref)?.nodes ?? []);
    const outers = stitchRings(memberNodes(false));
    const inners = stitchRings(memberNodes(true));
    unclosedRings += outers.unclosed + inners.unclosed;
    const holes = inners.rings.map((ids) => toRing(ids, false)).filter((ring): ring is Ring => ring !== null);
    for (const ids of outers.rings) {
      const outer = toRing(ids, true);
      if (!outer) continue;
      polygons.push({
        id: relation.id,
        tags,
        outer,
        holes: holes.filter((hole) => pointInRing(hole[0]!, outer)),
      });
    }
  }
  if (unclosedRings > 0) warnings.push(`${unclosedRings} multipolygon ring(s) could not be closed and were skipped`);

  const seenRings = new Set<string>();
  const uniquePolygons = polygons.filter((polygon) => {
    const key = `${featureOf(polygon.tags)}:${ringKey(polygon.outer)}`;
    if (seenRings.has(key)) return false;
    seenRings.add(key);
    return true;
  });

  const roads: Road[] = [];
  const coastlines: Vec2[][] = [];
  for (const way of ways.values()) {
    const tags = way.tags ?? {};
    if (tags.natural === 'coastline') {
      coastlines.push(toPoints(way.nodes));
      continue;
    }
    const spec = ROAD_BY_HIGHWAY[tags.highway ?? ''];
    if (!spec) continue;
    const points = toPoints(way.nodes);
    if (points.length < 2) continue;
    const drivable = spec.kind !== 'path';
    const oneway = tags.oneway === 'yes' || tags.junction === 'roundabout';
    const tagged = drivable ? taggedLanes(tags, oneway) : null;
    const lanes = tagged?.counts ?? { forward: 1, backward: oneway ? 0 : 1, turn: 0 };
    const width = tagged ? tagged.total * LANE_WIDTH : spec.width;
    roads.push({
      id: way.id,
      name: tags.name ?? null,
      kind: spec.kind,
      width,
      drivable,
      sidewalks: drivable && spec.kind !== 'service' && tags.sidewalk !== 'no' && tags.sidewalk !== 'none',
      oneway,
      lanes,
      points,
    });
  }

  const decoStreetSegments: [Vec2, Vec2][] = [];
  for (const road of roads) {
    if (road.name === null || !DECO_STREETS.has(road.name)) continue;
    for (let i = 0; i < road.points.length - 1; i++) decoStreetSegments.push([road.points[i]!, road.points[i + 1]!]);
  }
  const nearDecoStreet = (p: Vec2): boolean =>
    decoStreetSegments.some(([a, b]) => distanceToSegmentSquared(p, a, b) <= DECO_RADIUS * DECO_RADIUS);

  const buildings: Building[] = [];
  const areas: Area[] = [];
  for (const polygon of uniquePolygons) {
    if (polygon.tags.building !== undefined) {
      if (polygon.tags.building === 'no') continue;
      const height = buildingHeight(polygon.tags, signedArea(polygon.outer));
      let style: BuildingStyle = 'residential';
      if (height >= TOWER_HEIGHT) style = 'tower';
      else if (height < DECO_MAX_HEIGHT && nearDecoStreet(centroid(polygon.outer))) style = 'deco';
      buildings.push({ id: polygon.id, outer: polygon.outer, holes: polygon.holes, height, style });
      continue;
    }
    const kind = areaKindOf(polygon.tags);
    if (kind) areas.push({ kind, outer: polygon.outer, holes: polygon.holes });
  }

  const lamps: Vec2[] = [];
  const trees: Vec2[] = [];
  const signals: Vec2[] = [];
  for (const element of elements) {
    if (element.type !== 'node' || !element.tags) continue;
    const point = nodes.get(element.id)!;
    if (element.tags.highway === 'street_lamp') lamps.push(point);
    else if (element.tags.highway === 'traffic_signals') signals.push(point);
    else if (element.tags.natural === 'tree') trees.push(point);
  }

  const southWest = project(BBOX.south, BBOX.west);
  const northEast = project(BBOX.north, BBOX.east);
  const features: CityFeatures = {
    buildings,
    roads,
    coastlines,
    areas,
    lamps,
    trees,
    signals,
    bounds: { minX: southWest.x, maxX: northEast.x, minZ: northEast.z, maxZ: southWest.z },
  };
  return { features, warnings };
}
