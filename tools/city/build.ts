import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { clipPolygonToRect, clipPolylineToRect } from './clip.ts';
import { buildLandPolygons } from './coastline.ts';
import { appendMesh, curbedStrip, emptyMesh, extrudeBuilding, flatPolygon, pushWall, ribbon } from './geometry.ts';
import type { Color, MeshData } from './geometry.ts';
import { MESH_DETAILS_FLAG, facadeSeed, placeDetails } from './details.ts';
import { createLandMask } from './landMask.ts';
import type { LandMask } from './landMask.ts';
import { junctionLayout, roadMarkings, wheelTracks } from './markings.ts';
import { neonStrips } from './neon.ts';
import { extractFeatures } from './osm.ts';
import { cityPalette } from './palette.ts';
import { createFootprintIndex, createRoadClearance, placeBenches, placeHydrants, placeLamps, placePalms } from './placements.ts';
import type { FootprintIndex } from './placements.ts';
import { polylineLength, samplePolyline } from './polyline.ts';
import { bakeShoreField } from './shoreField.ts';
import { laneOffsetOf } from './streetLayout.ts';
import { buildTrafficGraph } from './traffic.ts';
import { buildWalkwayGraph } from './walkways.ts';
import { centroid, pointInRing, segmentsCross, signedArea } from './projection.ts';
import { CURB_HEIGHT, SIDEWALK_WIDTH, junctionCuts, sidewalkPieces } from './sidewalks.ts';
import type { Area, Building, BuildingStyle, DetailKind, DetailPlacement, PropPlacement, Rect, Ring, Road, RoadKind, Vec2 } from './types.ts';
import { defaultPlayerConfig } from '../../src/modules/player/config.ts';
import { defaultCarConfig } from '../../src/modules/vehicle/config.ts';

const SNAPSHOT = 'data/osm/south-beach.json';
const OVERRIDES = 'data/city/overrides.json';
const OUTPUT = 'public/city';
const TILE_SIZE = 250;
const ROAD_Y: Record<RoadKind, number> = { path: 0.04, service: 0.045, local: 0.05, secondary: 0.055, major: 0.06 };
const MIN_ROAD_LENGTH = 1;
const LAND_Y = 0;
const SKIRT_DEPTH = 1.5;
const SKIRT_PROBE = 1;
const BOUNDS_EPSILON = 0.01;
const SHORE_TEXEL = 4;
const SHORE_MARGIN = 600;
const AREA_Y: Record<'beach' | 'park', number> = { beach: 0.01, park: 0.02 };
const ROAD_POINT_SPACING = 10;
const ROAD_POINT_FOOTPRINT_CLEARANCE = 3;
const STYLE_CODES: Record<BuildingStyle, number> = { deco: 0, residential: 1, tower: 2 };
const PARAPET_HEIGHT: Record<BuildingStyle, number> = { deco: 0.9, residential: 0.6, tower: 1.2 };
const SPAWN_STREET = 'Ocean Drive';
const KERB_CAR_OFFSET = 1.1;
const PARKED_CAR_LANE_CLEARANCE = 2.6;
const SPAWN_JUNCTION_CLEARANCE = 30;
const PLAYER_SPAWN_FOOTPRINT_CLEARANCE = 1;
const DECO_COLORS: Color[] = [cityPalette.blush, cityPalette.mint, cityPalette.cream];
const STYLE_COLORS: Record<Exclude<BuildingStyle, 'deco'>, Color> = {
  residential: cityPalette.residential,
  tower: cityPalette.glassTower,
};

interface Tile {
  buildings: MeshData;
  facade: number[];
  facadeTop: number[];
  neon: MeshData;
  roads: MeshData;
  wheelTracks: number[];
  markings: MeshData;
  sidewalks: MeshData;
  ground: MeshData;
  skirt: MeshData;
  lamps: Vec2[];
  palms: Vec2[];
  hydrants: PropPlacement[];
  benches: PropPlacement[];
  details: DetailPlacement[];
}

interface Override {
  osmId: number;
  skip: true;
}

const tiles = new Map<string, Tile>();

function tileIndex(value: number): number {
  return Math.floor(value / TILE_SIZE);
}

function tileKey(p: Vec2): string {
  return `${tileIndex(p.x)}_${tileIndex(p.z)}`;
}

function withinOneTile(ring: Ring): boolean {
  const key = tileKey(ring[0]!);
  return ring.every((p) => tileKey(p) === key);
}

function tileAt(key: string): Tile {
  let tile = tiles.get(key);
  if (!tile) {
    tile = { buildings: emptyMesh(), facade: [], facadeTop: [], neon: emptyMesh(), roads: emptyMesh(), wheelTracks: [], markings: emptyMesh(), sidewalks: emptyMesh(), ground: emptyMesh(), skirt: emptyMesh(), lamps: [], palms: [], hydrants: [], benches: [], details: [] };
    tiles.set(key, tile);
  }
  return tile;
}

function tileRuns(points: Vec2[]): { key: string; points: Vec2[] }[] {
  const runs: { key: string; start: number; end: number }[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const key = tileKey({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
    const last = runs.at(-1);
    if (last && last.key === key) last.end = i + 1;
    else runs.push({ key, start: i, end: i + 1 });
  }
  return runs.map((run) => ({ key: run.key, points: points.slice(run.start, Math.min(run.end + 2, points.length)) }));
}

function boundsOf(ring: Ring): Rect {
  const xs = ring.map((p) => p.x);
  const zs = ring.map((p) => p.z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

function ringInsideRing(inner: Ring, outer: Ring): boolean {
  if (!pointInRing(inner[0]!, outer)) return false;
  const box = boundsOf(inner);
  for (let i = 0; i < outer.length; i++) {
    const c = outer[i]!;
    const d = outer[(i + 1) % outer.length]!;
    if (Math.max(c.x, d.x) < box.minX || Math.min(c.x, d.x) > box.maxX) continue;
    if (Math.max(c.z, d.z) < box.minZ || Math.min(c.z, d.z) > box.maxZ) continue;
    for (let j = 0; j < inner.length; j++) {
      if (segmentsCross(inner[j]!, inner[(j + 1) % inner.length]!, c, d)) return false;
    }
  }
  return true;
}

function addGround(outer: Ring, holes: Ring[], y: number, color: Color): number {
  const box = boundsOf(outer);
  const tileHoles = new Map<string, Ring[]>();
  let straddling = 0;
  for (const hole of holes) {
    if (!withinOneTile(hole)) {
      straddling++;
      continue;
    }
    const key = tileKey(hole[0]!);
    tileHoles.set(key, [...(tileHoles.get(key) ?? []), hole]);
  }
  for (let i = tileIndex(box.minX); i <= tileIndex(box.maxX); i++) {
    for (let j = tileIndex(box.minZ); j <= tileIndex(box.maxZ); j++) {
      const rect = { minX: i * TILE_SIZE, maxX: (i + 1) * TILE_SIZE, minZ: j * TILE_SIZE, maxZ: (j + 1) * TILE_SIZE };
      const clipped = clipPolygonToRect(outer, rect);
      if (!clipped) continue;
      const key = `${i}_${j}`;
      appendMesh(tileAt(key).ground, flatPolygon(clipped, tileHoles.get(key) ?? [], y, color));
    }
  }
  return straddling;
}

function onBoundsEdge(a: Vec2, b: Vec2, bounds: Rect): boolean {
  const near = (u: number, v: number): boolean => Math.abs(u - v) < BOUNDS_EPSILON;
  return (
    (near(a.x, bounds.minX) && near(b.x, bounds.minX)) ||
    (near(a.x, bounds.maxX) && near(b.x, bounds.maxX)) ||
    (near(a.z, bounds.minZ) && near(b.z, bounds.minZ)) ||
    (near(a.z, bounds.maxZ) && near(b.z, bounds.maxZ))
  );
}

function addSkirts(rings: Ring[], mask: LandMask, bounds: Rect): number {
  let walls = 0;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length === 0 || onBoundsEdge(a, b, bounds)) continue;
      const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      const probe = { x: (-(b.z - a.z) / length) * SKIRT_PROBE, z: ((b.x - a.x) / length) * SKIRT_PROBE };
      const leftIsWater = !mask.contains({ x: mid.x + probe.x, z: mid.z + probe.z });
      const rightIsWater = !mask.contains({ x: mid.x - probe.x, z: mid.z - probe.z });
      if (leftIsWater === rightIsWater) continue;
      pushWall(tileAt(tileKey(mid)).skirt, leftIsWater ? a : b, leftIsWater ? b : a, -SKIRT_DEPTH, 0, cityPalette.sand);
      walls++;
    }
  }
  return walls;
}

function roofColor(building: Building): Color {
  return building.style === 'tower' ? cityPalette.roofDark : cityPalette.roofLight;
}

function buildingColor(building: Building): Color {
  return building.style === 'deco' ? DECO_COLORS[building.id % DECO_COLORS.length]! : STYLE_COLORS[building.style];
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function roundedMesh(mesh: MeshData): MeshData {
  return {
    positions: mesh.positions.map((v, i) => round(v, i % 3 === 1 ? 3 : 2)),
    normals: mesh.normals.map((v) => round(v, 3)),
    colors: mesh.colors.map((v) => round(v, 3)),
    indices: mesh.indices,
  };
}

function yawOf(direction: Vec2): number {
  return Math.atan2(-direction.x, -direction.z);
}

function northFacing(yaw: number): number {
  if (Math.cos(yaw) >= 0) return yaw;
  return yaw > 0 ? yaw - Math.PI : yaw + Math.PI;
}

// Where the game puts the player beside the spawn car (`besidePassengerDoor`), from the same configs it reads.
function playerBeside(car: { x: number; z: number; yaw: number }): Vec2 {
  const side = defaultCarConfig.chassis.halfExtents.x + defaultPlayerConfig.car.spawnGap;
  const along = defaultPlayerConfig.car.doorOffsetZ;
  return {
    x: car.x + Math.cos(car.yaw) * side + Math.sin(car.yaw) * along,
    z: car.z - Math.sin(car.yaw) * side + Math.cos(car.yaw) * along,
  };
}

function kerbSpawn(roads: Road[], mask: LandMask, footprints: FootprintIndex, junctions: Vec2[]): { x: number; z: number; yaw: number } {
  let best: { x: number; z: number; yaw: number } | null = null;
  for (const road of roads) {
    if (!road.drivable || road.name !== SPAWN_STREET) continue;
    const kerb = road.width / 2 - KERB_CAR_OFFSET;
    if (kerb - laneOffsetOf(road) < PARKED_CAR_LANE_CLEARANCE) continue;
    for (const { point, direction } of samplePolyline(road.points, ROAD_POINT_SPACING, 0)) {
      const yaw = road.oneway ? yawOf(direction) : northFacing(yawOf(direction));
      const x = point.x + Math.cos(yaw) * kerb;
      const z = point.z - Math.sin(yaw) * kerb;
      if (best && Math.hypot(x, z) >= Math.hypot(best.x, best.z)) continue;
      if (!mask.contains({ x, z }) || footprints.near({ x, z }, ROAD_POINT_FOOTPRINT_CLEARANCE)) continue;
      const player = playerBeside({ x, z, yaw });
      if (!mask.contains(player) || footprints.near(player, PLAYER_SPAWN_FOOTPRINT_CLEARANCE)) continue;
      if (junctions.some((j) => Math.hypot(j.x - x, j.z - z) < SPAWN_JUNCTION_CLEARANCE)) continue;
      best = { x: round(x, 2), z: round(z, 2), yaw: round(yaw, 3) };
    }
  }
  if (!best) throw new Error(`No kerb on ${SPAWN_STREET} leaves its traffic lane clear for the spawn car`);
  return best;
}

function main(): void {
  const startedAt = performance.now();
  const { features, warnings } = extractFeatures(JSON.parse(readFileSync(SNAPSHOT, 'utf8')));
  for (const warning of warnings) console.warn(warning);
  const skipped = new Set((JSON.parse(readFileSync(OVERRIDES, 'utf8')) as Override[]).filter((o) => o.skip).map((o) => o.osmId));
  const buildings = features.buildings.filter((b) => !skipped.has(b.id));

  const land = buildLandPolygons(features.coastlines, features.bounds);
  if (!land.some((ring) => pointInRing({ x: 0, z: 0 }, ring))) {
    throw new Error('Origin is not on land — coastline data may be reversed');
  }

  const water = features.areas.filter((a) => a.kind === 'water');
  const landHoles = land.map((ring) => water.filter((area) => ringInsideRing(area.outer, ring)).map((area) => area.outer));
  const maskHoles = landHoles.flat().filter(withinOneTile);
  const mask = createLandMask(land, maskHoles);
  const roads = features.roads.flatMap((road) =>
    clipPolylineToRect(road.points, features.bounds)
      .flatMap((points) => (road.drivable ? mask.splitOverLand(points) : [points]))
      .filter((points) => polylineLength(points) >= MIN_ROAD_LENGTH)
      .map((points) => ({ ...road, points })),
  );
  const drivableLength = (list: Road[]): number => list.filter((r) => r.drivable).reduce((sum, r) => sum + polylineLength(r.points), 0);
  const droppedDrivable = drivableLength(features.roads) - drivableLength(roads);

  const footprints = createFootprintIndex(buildings);
  const frontage = createRoadClearance(roads.filter((road) => road.drivable && road.kind !== 'service'));
  const styleCounts: Record<BuildingStyle, number> = { deco: 0, residential: 0, tower: 0 };
  const detailCounts: Record<DetailKind, number> = { awning: 0, balcony: 0, eyebrow: 0, fin: 0 };
  for (const building of buildings) {
    styleCounts[building.style]++;
    const tile = tileAt(tileKey(centroid(building.outer)));
    const { mesh, wallU, wallLength, outerEdge } = extrudeBuilding(building, buildingColor(building), roofColor(building), PARAPET_HEIGHT[building.style]);
    appendMesh(tile.buildings, mesh);
    const details = placeDetails(building, frontage, footprints);
    for (const detail of details.placements) detailCounts[detail.kind]++;
    tile.details.push(...details.placements);
    const seed = facadeSeed(building);
    for (let v = 0; v < mesh.positions.length / 3; v++) {
      const style = STYLE_CODES[building.style] + (details.walls.has(outerEdge[v]!) ? MESH_DETAILS_FLAG : 0);
      tile.facade.push(seed, style, round(wallU[v]!, 2), round(wallLength[v]!, 2));
      tile.facadeTop.push(building.height);
    }
  }

  let neonCount = 0;
  for (const strip of neonStrips(buildings, roads)) {
    appendMesh(tileAt(tileKey(centroid(strip.building.outer))).neon, strip.mesh);
    neonCount += strip.mesh.positions.length / 12;
  }

  let roadRuns = 0;
  const cutsFor = junctionCuts(roads);
  const junctions = junctionLayout(roads);
  for (const road of roads) {
    const color = road.drivable ? cityPalette.asphalt : cityPalette.sidewalk;
    const tracks = wheelTracks(road, junctions);
    for (const run of tileRuns(tracks?.points ?? road.points)) {
      const tile = tileAt(run.key);
      const mesh = ribbon(run.points, road.width, ROAD_Y[road.kind], color);
      for (let v = 0; v < mesh.positions.length; v += 3) {
        const values = tracks ? tracks.at({ x: mesh.positions[v]!, z: mesh.positions[v + 2]! }) : [0, 0, 0];
        tile.wheelTracks.push(...values.map((value) => round(value, 2)));
      }
      appendMesh(tile.roads, mesh);
      roadRuns++;
    }
    if (!road.sidewalks) continue;
    for (const piece of sidewalkPieces(road, cutsFor(road))) {
      for (const run of tileRuns(piece)) {
        const sidewalks = tileAt(run.key).sidewalks;
        for (const side of [1, -1] as const) {
          appendMesh(sidewalks, curbedStrip(run.points, road.width / 2, SIDEWALK_WIDTH, CURB_HEIGHT, cityPalette.sidewalk, side));
        }
      }
    }
  }

  let straddlingWater = 0;
  let straddlingAreaHoles = 0;
  land.forEach((ring, i) => {
    straddlingWater += addGround(ring, landHoles[i]!, LAND_Y, cityPalette.land);
  });
  const groundAreas = features.areas.filter((a): a is Area & { kind: 'beach' | 'park' } => a.kind !== 'water');
  for (const area of groundAreas) {
    straddlingAreaHoles += addGround(area.outer, area.holes, AREA_Y[area.kind], area.kind === 'beach' ? cityPalette.sand : cityPalette.grass);
  }
  if (straddlingWater > 0) console.warn(`Ignored ${straddlingWater} water-in-land hole(s) that cross a tile boundary`);
  if (straddlingAreaHoles > 0) console.warn(`Ignored ${straddlingAreaHoles} park/beach hole(s) that cross a tile boundary`);

  const skirtWalls = addSkirts([...land, ...maskHoles], mask, features.bounds);

  const clearance = createRoadClearance(roads.filter((road) => road.drivable));
  const { lamps, procedural } = placeLamps(roads, features.lamps, footprints, clearance);
  for (const lamp of lamps) tileAt(tileKey(lamp)).lamps.push(lamp);
  const palms = placePalms(roads, features.trees, footprints, clearance);
  for (const palm of palms) tileAt(tileKey(palm)).palms.push(palm);

  const roadNames: string[] = [];
  const roadPoints: [number, number, number, number][] = [];
  for (const road of roads) {
    if (!road.drivable) continue;
    let nameIndex = -1;
    if (road.name !== null) {
      nameIndex = roadNames.indexOf(road.name);
      if (nameIndex === -1) nameIndex = roadNames.push(road.name) - 1;
    }
    for (const sample of samplePolyline(road.points, ROAD_POINT_SPACING, 0)) {
      const point = { x: round(sample.point.x, 2), z: round(sample.point.z, 2) };
      if (!mask.contains(point) || footprints.near(point, ROAD_POINT_FOOTPRINT_CLEARANCE)) continue;
      roadPoints.push([point.x, point.z, round(yawOf(sample.direction), 3), nameIndex]);
    }
  }
  const traffic = buildTrafficGraph(roads, features.signals, mask, footprints);
  const spawn = kerbSpawn(roads, mask, footprints, traffic.graph.junctions);
  const walkways = buildWalkwayGraph(roads, cutsFor, traffic.graph);
  const hydrants = placeHydrants(roads, {
    footprints,
    clearance,
    driveways: createRoadClearance(roads.filter((road) => road.kind === 'service')),
    mask,
    cutsFor,
    crossings: walkways.graph.edges.filter((edge) => edge.crossing).map((edge) => [edge.points[0]!, edge.points.at(-1)!].map(([x, z]) => ({ x, z })) as [Vec2, Vec2]),
    posts: [...lamps, ...palms],
    spawns: [spawn, playerBeside(spawn)],
  });
  for (const hydrant of hydrants) tileAt(tileKey(hydrant)).hydrants.push(hydrant);
  const benches = placeBenches(roads, {
    footprints,
    clearance,
    paths: createRoadClearance(roads.filter((road) => road.kind === 'path')),
    mask,
    areas: groundAreas,
    posts: [...lamps, ...palms, ...hydrants],
  });
  for (const bench of benches) tileAt(tileKey(bench)).benches.push(bench);
  const stripes = roadMarkings(roads, junctions, walkways.graph, traffic, (road) => ROAD_Y[road.kind]);
  for (const stripe of stripes) {
    for (const run of tileRuns(stripe.points)) appendMesh(tileAt(run.key).markings, ribbon(run.points, stripe.width, stripe.y, stripe.color));
  }

  rmSync(OUTPUT, { recursive: true, force: true });
  mkdirSync(`${OUTPUT}/tiles`, { recursive: true });
  let bytes = 0;
  const write = (path: string, data: unknown): void => {
    const json = JSON.stringify(data);
    writeFileSync(path, json);
    bytes += Buffer.byteLength(json);
  };
  const keys = [...tiles.keys()].sort();
  const toPairs = (points: Vec2[]): [number, number][] => points.map((p) => [round(p.x, 2), round(p.z, 2)]);
  const toTriples = (props: PropPlacement[]): [number, number, number][] => props.map((p) => [round(p.x, 2), round(p.z, 2), round(p.yaw, 3)]);
  const byKind = (details: DetailPlacement[]): Record<DetailKind, number[][]> => {
    const grouped: Record<DetailKind, number[][]> = { awning: [], balcony: [], eyebrow: [], fin: [] };
    for (const { kind, x, y, z, yaw, width } of details) grouped[kind].push([x, y, z, yaw, width]);
    return grouped;
  };
  for (const key of keys) {
    const tile = tiles.get(key)!;
    const [buildingMesh, roadMesh, markingMesh, sidewalkMesh, groundMesh, neonMesh, skirtMesh] = [tile.buildings, tile.roads, tile.markings, tile.sidewalks, tile.ground, tile.neon, tile.skirt].map(roundedMesh);
    write(`${OUTPUT}/tiles/${key}.json`, {
      buildings: { ...buildingMesh, facade: tile.facade, facadeTop: tile.facadeTop },
      neon: neonMesh,
      roads: { ...roadMesh, wheelTracks: tile.wheelTracks },
      markings: markingMesh,
      sidewalks: sidewalkMesh,
      ground: groundMesh,
      skirt: skirtMesh,
      lamps: toPairs(tile.lamps),
      palms: toPairs(tile.palms),
      hydrants: toTriples(tile.hydrants),
      benches: toTriples(tile.benches),
      details: byKind(tile.details),
    });
  }
  const shoreArea = {
    minX: features.bounds.minX - SHORE_MARGIN,
    maxX: features.bounds.maxX + SHORE_MARGIN,
    minZ: features.bounds.minZ - SHORE_MARGIN,
    maxZ: features.bounds.maxZ + SHORE_MARGIN,
  };
  const shore = bakeShoreField(mask, shoreArea, SHORE_TEXEL);
  writeFileSync(`${OUTPUT}/shore.bin`, shore.data);
  bytes += shore.data.byteLength;
  write(`${OUTPUT}/traffic.json`, traffic.graph);
  write(`${OUTPUT}/walkways.json`, walkways.graph);
  write(`${OUTPUT}/manifest.json`, {
    bounds: {
      minX: round(features.bounds.minX, 2),
      maxX: round(features.bounds.maxX, 2),
      minZ: round(features.bounds.minZ, 2),
      maxZ: round(features.bounds.maxZ, 2),
    },
    tiles: keys,
    spawn,
    roadNames,
    roadPoints,
    shore: { minX: shoreArea.minX, minZ: shoreArea.minZ, width: shore.width, height: shore.height, texelMeters: SHORE_TEXEL },
    attribution: '© OpenStreetMap contributors',
  });

  const bounds = features.bounds;
  const landFraction = land.reduce((sum, ring) => sum + signedArea(ring), 0) / ((bounds.maxX - bounds.minX) * (bounds.maxZ - bounds.minZ));
  console.log(`tiles: ${keys.length}`);
  console.log(`buildings: deco ${styleCounts.deco} / residential ${styleCounts.residential} / tower ${styleCounts.tower} (${skipped.size} override(s))`);
  console.log(`neon strips: ${neonCount}`);
  console.log(`road segments: ${roadRuns} (from ${features.roads.length} roads; ${(droppedDrivable / 1000).toFixed(2)} km of drivable road outside the bounds or off land dropped)`);
  console.log(`road points: ${roadPoints.length}`);
  console.log(`lamps: ${lamps.length} (${lamps.length - procedural} OSM + ${procedural} procedural)`);
  console.log(`palms: ${palms.length}`);
  console.log(`hydrants: ${hydrants.length}, benches: ${benches.length}`);
  console.log(`details: ${Object.entries(detailCounts).map(([kind, count]) => `${kind} ${count}`).join(' / ')}`);
  console.log(`shore field: ${shore.width}×${shore.height}, ${skirtWalls} skirt walls`);
  console.log(`land fraction: ${landFraction.toFixed(3)}`);
  const signalled = traffic.graph.junctions.filter((j) => j.signal).length;
  console.log(`traffic: ${traffic.lanes} lanes, ${traffic.connectors} connectors, ${traffic.graph.junctions.length} junctions (${traffic.clusteredNodes} OSM junction nodes merged into clusters; ${signalled} signalled from ${features.signals.length} OSM signals), ${traffic.tooTight} connectors under the minimum turn radius dropped, ${(traffic.keptLaneShare * 100).toFixed(1)}% of lane length kept after pruning`);
  console.log(`walkways: ${walkways.stats.edges} edges, ${walkways.stats.crossings} crossings, ${(walkways.stats.keptShare * 100).toFixed(1)}% of walkway length kept after pruning`);
  console.log(`markings: ${stripes.length} stripes`);
  console.log(`spawn: (${spawn.x}, ${spawn.z}) yaw ${spawn.yaw} on ${SPAWN_STREET}`);
  console.log(`output: ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  console.log(`build: ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
