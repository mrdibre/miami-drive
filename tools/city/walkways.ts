import { offsetPath } from './geometry.ts';
import { pointKey, polylineLength, slicePolyline } from './polyline.ts';
import { segmentsCross } from './projection.ts';
import { CURB_HEIGHT, SIDEWALK_WIDTH, sidewalkSpans } from './sidewalks.ts';
import { isTrafficKind } from './traffic.ts';
import type { Road, TrafficGraphData, Vec2, WalkwayCrossing, WalkwayEdge, WalkwayGraphData } from './types.ts';

const CORNER_REACH = 12;
const PATH_SNAP = 3;
const CROSSING_JUNCTION_REACH = 20;
const CROSSING_LENGTH_SLACK = 2;
const ALONG_ROAD_COS = 0.5;
const ROAD_CLEARANCE_MARGIN = 0.25;
const SAMPLE_SPACING = 0.5;
const MIN_RUN_LENGTH = 1;
const CELL = 16;

interface Draft {
  points: Vec2[];
  y: number;
  crossing: WalkwayCrossing | null;
}

interface Centreline {
  a: Vec2;
  b: Vec2;
  road: Road;
}

interface SidewalkEnd {
  point: Vec2;
  road: Road;
}

interface Piece {
  road: Road;
  from: number;
  to: number;
  start: Map<1 | -1, Vec2>;
  end: Map<1 | -1, Vec2>;
}

interface Run {
  points: Vec2[];
  blocker: Road | null;
}

interface GapContext {
  blockerAt: (p: Vec2, ignore: Road) => Road | null;
  crosses: (a: Vec2, b: Vec2) => boolean;
  isClear: (a: Vec2, b: Vec2) => boolean;
  crossingAt: (from: Vec2, to: Vec2, road: Road) => WalkwayCrossing;
}

interface Split {
  segment: number;
  t: number;
  point: Vec2;
}

export interface WalkwayBuild {
  graph: WalkwayGraphData;
  stats: { edges: number; crossings: number; keptShare: number };
}

const distance = (a: Vec2, b: Vec2): number => Math.hypot(b.x - a.x, b.z - a.z);
const midpoint = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
const round2 = (value: number): number => Math.round(value * 100) / 100;
const strictReach = (road: Road): number => road.width / 2 + ROAD_CLEARANCE_MARGIN;
const sidewalkOffset = (road: Road): number => road.width / 2 + SIDEWALK_WIDTH / 2;

function projectOnSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  return lengthSq === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSq));
}

const distanceToSegment = (p: Vec2, a: Vec2, b: Vec2): number => distance(p, lerp(a, b, projectOnSegment(p, a, b)));

function createGrid<T>(): { add: (item: T, minX: number, minZ: number, maxX: number, maxZ: number) => void; query: (minX: number, minZ: number, maxX: number, maxZ: number) => Set<T> } {
  const cells = new Map<string, T[]>();
  const each = (minX: number, minZ: number, maxX: number, maxZ: number, visit: (key: string) => void): void => {
    for (let i = Math.floor(minX / CELL); i <= Math.floor(maxX / CELL); i++) {
      for (let j = Math.floor(minZ / CELL); j <= Math.floor(maxZ / CELL); j++) visit(`${i}_${j}`);
    }
  };
  return {
    add: (item, minX, minZ, maxX, maxZ) =>
      each(minX, minZ, maxX, maxZ, (key) => {
        const cell = cells.get(key);
        if (cell) cell.push(item);
        else cells.set(key, [item]);
      }),
    query: (minX, minZ, maxX, maxZ) => {
      const found = new Set<T>();
      each(minX, minZ, maxX, maxZ, (key) => {
        for (const item of cells.get(key) ?? []) found.add(item);
      });
      return found;
    },
  };
}

function createCentrelineIndex(roads: Road[]): { blockerAt: (p: Vec2, reach: (road: Road) => number, ignore?: Road) => Road | null; crosses: (a: Vec2, b: Vec2, ignore?: Road) => boolean } {
  const grid = createGrid<Centreline>();
  for (const road of roads) {
    if (!road.drivable) continue;
    const pad = road.width / 2 + SIDEWALK_WIDTH;
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]!;
      const b = road.points[i + 1]!;
      grid.add({ a, b, road }, Math.min(a.x, b.x) - pad, Math.min(a.z, b.z) - pad, Math.max(a.x, b.x) + pad, Math.max(a.z, b.z) + pad);
    }
  }
  return {
    blockerAt: (p, reach, ignore) => {
      for (const line of grid.query(p.x, p.z, p.x, p.z)) {
        if (line.road !== ignore && distanceToSegment(p, line.a, line.b) < reach(line.road)) return line.road;
      }
      return null;
    },
    crosses: (a, b, ignore) => {
      for (const line of grid.query(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z))) {
        if (line.road !== ignore && segmentsCross(a, b, line.a, line.b)) return true;
      }
      return false;
    },
  };
}

function classify(points: Vec2[], blockerAt: (p: Vec2) => Road | null): Run[] {
  const samples: { point: Vec2; vertex: boolean }[] = [{ point: points[0]!, vertex: true }];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const steps = Math.max(1, Math.ceil(distance(a, b) / SAMPLE_SPACING));
    for (let k = 1; k < steps; k++) samples.push({ point: lerp(a, b, k / steps), vertex: false });
    samples.push({ point: b, vertex: true });
  }
  const runs: Run[] = [];
  let open: typeof samples = [];
  let openBlocker: Road | null = null;
  const close = (): void => {
    runs.push({ blocker: openBlocker, points: open.filter((s, i) => s.vertex || i === 0 || i === open.length - 1).map((s) => s.point) });
  };
  for (const sample of samples) {
    const blocker = blockerAt(sample.point);
    if (open.length > 0 && blocker !== openBlocker) {
      close();
      open = [];
    }
    openBlocker = blocker;
    open.push(sample);
  }
  close();
  return runs;
}

function clearRuns(points: Vec2[], blockerAt: (p: Vec2) => Road | null): Vec2[][] {
  return classify(points, blockerAt)
    .filter((run) => run.blocker === null && run.points.length > 1 && polylineLength(run.points) >= MIN_RUN_LENGTH)
    .map((run) => run.points);
}

function crossingFinder(traffic: TrafficGraphData): (from: Vec2, to: Vec2, road: Road) => WalkwayCrossing {
  return (from, to, road) => {
    const unsignalled: WalkwayCrossing = { junction: -1, group: 0 };
    if (!isTrafficKind(road.kind)) return unsignalled;
    const at = midpoint(from, to);
    let junction = -1;
    let best = CROSSING_JUNCTION_REACH;
    traffic.junctions.forEach((j, i) => {
      const d = Math.hypot(j.x - at.x, j.z - at.z);
      if (d <= best) {
        junction = i;
        best = d;
      }
    });
    if (junction < 0 || !traffic.junctions[junction]!.signal) return unsignalled;
    const span = distance(from, to);
    const approaches = traffic.segments.filter((segment) => segment.endJunction === junction);
    const runsAlongRoad = approaches.filter((segment) => {
      const [x, z] = segment.points.at(-1)!;
      const [px, pz] = segment.points.at(-2)!;
      return Math.abs((x - px) * (to.x - from.x) + (z - pz) * (to.z - from.z)) < ALONG_ROAD_COS * Math.hypot(x - px, z - pz) * span;
    });
    if (runsAlongRoad.length === 0) return unsignalled;
    let group: 0 | 1 = 0;
    let nearest = Infinity;
    for (const segment of runsAlongRoad) {
      const [x, z] = segment.points.at(-1)!;
      const d = Math.hypot(x - at.x, z - at.z);
      if (d < nearest) {
        nearest = d;
        group = segment.group;
      }
    }
    return { junction, group };
  };
}

function splitAt(points: Vec2[], splits: Split[]): Vec2[][] {
  const sorted = [...splits].sort((a, b) => a.segment - b.segment || a.t - b.t);
  const parts: Vec2[][] = [];
  let current: Vec2[] = [points[0]!];
  let next = 0;
  for (let i = 0; i < points.length - 1; i++) {
    while (next < sorted.length && sorted[next]!.segment === i) {
      const split = sorted[next++]!;
      current.push(split.point);
      parts.push(current);
      current = [split.point];
    }
    current.push(points[i + 1]!);
  }
  parts.push(current);
  return parts.filter((part) => polylineLength(part) > 0);
}

function splitLoop(points: Vec2[]): Vec2[][] {
  if (pointKey(points[0]!) !== pointKey(points.at(-1)!)) return [points];
  const length = polylineLength(points);
  return [slicePolyline(points, 0, length / 2), slicePolyline(points, length / 2, length)];
}

function sidewalkEdges(roads: Road[], cutsFor: (road: Road) => [number, number][], blockedStrict: (p: Vec2) => Road | null): { drafts: Draft[]; ends: SidewalkEnd[]; pieces: Piece[] } {
  const drafts: Draft[] = [];
  const ends: SidewalkEnd[] = [];
  const pieces: Piece[] = [];
  for (const road of roads) {
    if (!road.sidewalks) continue;
    for (const [from, to] of sidewalkSpans(road, cutsFor(road))) {
      const piece: Piece = { road, from, to, start: new Map(), end: new Map() };
      for (const side of [1, -1] as const) {
        const line = offsetPath(slicePolyline(road.points, from, to), side * sidewalkOffset(road));
        if (line.length < 2) continue;
        for (const run of clearRuns(line, blockedStrict)) {
          drafts.push({ points: run, y: CURB_HEIGHT, crossing: null });
          ends.push({ point: run[0]!, road }, { point: run.at(-1)!, road });
          if (run[0] === line[0]) piece.start.set(side, run[0]!);
          if (run.at(-1) === line.at(-1)) piece.end.set(side, run.at(-1)!);
        }
      }
      pieces.push(piece);
    }
  }
  return { drafts, ends, pieces };
}

function cornerJoins(ends: SidewalkEnd[], isClear: (a: Vec2, b: Vec2) => boolean): Draft[] {
  const grid = createGrid<number>();
  ends.forEach((end, i) => grid.add(i, end.point.x, end.point.z, end.point.x, end.point.z));
  const joins: Draft[] = [];
  ends.forEach((end, i) => {
    const { x, z } = end.point;
    for (const j of grid.query(x - CORNER_REACH, z - CORNER_REACH, x + CORNER_REACH, z + CORNER_REACH)) {
      const other = ends[j]!;
      if (j <= i || other.road === end.road || distance(end.point, other.point) > CORNER_REACH) continue;
      if (isClear(end.point, other.point)) joins.push({ points: [end.point, other.point], y: CURB_HEIGHT, crossing: null });
    }
  });
  return joins;
}

function crosswalks(pieces: Piece[], crossingAt: (from: Vec2, to: Vec2, road: Road) => WalkwayCrossing, crossesOther: (a: Vec2, b: Vec2, own: Road) => boolean): Draft[] {
  const drafts: Draft[] = [];
  for (const piece of pieces) {
    const length = polylineLength(piece.road.points);
    const cutEnds = [piece.from > 0 ? piece.start : null, piece.to < length ? piece.end : null];
    for (const ends of cutEnds) {
      const left = ends?.get(1);
      const right = ends?.get(-1);
      if (!left || !right) continue;
      const crossing = crossesOther(left, right, piece.road) ? { junction: -1, group: 0 as const } : crossingAt(left, right, piece.road);
      drafts.push({ points: [left, right], y: 0, crossing });
    }
  }
  return drafts;
}

function gapFills(pieces: Piece[], context: GapContext): Draft[] {
  const drafts: Draft[] = [];
  for (let k = 0; k < pieces.length - 1; k++) {
    const before = pieces[k]!;
    const after = pieces[k + 1]!;
    if (before.road !== after.road) continue;
    const road = before.road;
    for (const side of [1, -1] as const) {
      const start = before.end.get(side);
      const end = after.start.get(side);
      if (!start || !end) continue;
      const line = offsetPath(slicePolyline(road.points, before.to, after.from), side * sidewalkOffset(road));
      if (line.length < 2) continue;
      line[0] = start;
      line[line.length - 1] = end;
      const fill = gapFill(classify(line, (p) => context.blockerAt(p, road)), context);
      if (fill) drafts.push(...fill);
    }
  }
  return drafts;
}

function gapFill(runs: Run[], context: GapContext): Draft[] | null {
  if (runs[0]!.blocker || runs.at(-1)!.blocker) return null;
  const drafts: Draft[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    if (!run.blocker) {
      if (run.points.length > 1) drafts.push({ points: run.points, y: CURB_HEIGHT, crossing: null });
      continue;
    }
    const previous = runs[i - 1]!;
    const next = runs[i + 1]!;
    const from = previous.points.at(-1)!;
    const to = next.points[0]!;
    if (previous.blocker || next.blocker || run.blocker.sidewalks) return null;
    if (!context.crosses(from, to)) {
      if (!context.isClear(from, to)) return null;
      drafts.push({ points: run.points, y: CURB_HEIGHT, crossing: null });
      continue;
    }
    if (distance(from, to) > run.blocker.width + SIDEWALK_WIDTH + CROSSING_LENGTH_SLACK) return null;
    drafts.push({ points: [from, to], y: 0, crossing: context.crossingAt(from, to, run.blocker) });
  }
  return drafts;
}

function footpaths(roads: Road[], blockedWide: (p: Vec2) => Road | null): Draft[] {
  const paths = roads.filter((road) => road.kind === 'path');
  const uses = new Map<string, number>();
  for (const path of paths) {
    for (const p of path.points) uses.set(pointKey(p), (uses.get(pointKey(p)) ?? 0) + 1);
  }
  const drafts: Draft[] = [];
  for (const path of paths) {
    let start = 0;
    for (let k = 1; k < path.points.length; k++) {
      if (k < path.points.length - 1 && uses.get(pointKey(path.points[k]!))! < 2) continue;
      for (const run of clearRuns(path.points.slice(start, k + 1), blockedWide)) drafts.push({ points: run, y: 0, crossing: null });
      start = k;
    }
  }
  return drafts;
}

function snapPaths(drafts: Draft[], paths: Draft[], isClear: (a: Vec2, b: Vec2) => boolean): { splits: Map<Draft, Split[]>; connectors: Draft[] } {
  const grid = createGrid<{ draft: Draft; segment: number }>();
  for (const draft of drafts) {
    if (draft.crossing) continue;
    for (let i = 0; i < draft.points.length - 1; i++) {
      const a = draft.points[i]!;
      const b = draft.points[i + 1]!;
      grid.add({ draft, segment: i }, Math.min(a.x, b.x) - PATH_SNAP, Math.min(a.z, b.z) - PATH_SNAP, Math.max(a.x, b.x) + PATH_SNAP, Math.max(a.z, b.z) + PATH_SNAP);
    }
  }
  const splits = new Map<Draft, Split[]>();
  const connectors: Draft[] = [];
  for (const path of paths) {
    for (const end of [path.points[0]!, path.points.at(-1)!]) {
      let best: { draft: Draft; split: Split; gap: number } | null = null;
      for (const { draft, segment } of grid.query(end.x, end.z, end.x, end.z)) {
        const a = draft.points[segment]!;
        const b = draft.points[segment + 1]!;
        const t = projectOnSegment(end, a, b);
        const point = lerp(a, b, t);
        const gap = distance(end, point);
        if (gap <= PATH_SNAP && (!best || gap < best.gap)) best = { draft, split: { segment, t, point }, gap };
      }
      if (!best || !isClear(end, best.split.point)) continue;
      splits.set(best.draft, [...(splits.get(best.draft) ?? []), best.split]);
      connectors.push({ points: [end, best.split.point], y: 0, crossing: null });
    }
  }
  return { splits, connectors };
}

function largestComponent(edges: { a: number; b: number; length: number }[], nodeCount: number): boolean[] {
  const parent = Array.from({ length: nodeCount }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (const edge of edges) parent[root(edge.a)] = root(edge.b);
  const lengths = new Map<number, number>();
  for (const edge of edges) lengths.set(root(edge.a), (lengths.get(root(edge.a)) ?? 0) + edge.length);
  let largest = -1;
  let longest = -1;
  for (const [id, length] of lengths) {
    if (length > longest) {
      largest = id;
      longest = length;
    }
  }
  return edges.map((edge) => root(edge.a) === largest);
}

export function buildWalkwayGraph(roads: Road[], cutsFor: (road: Road) => [number, number][], traffic: TrafficGraphData): WalkwayBuild {
  const index = createCentrelineIndex(roads);
  const blockedStrict = (p: Vec2): Road | null => index.blockerAt(p, strictReach);
  const blockedWide = (p: Vec2): Road | null => index.blockerAt(p, sidewalkOffset);
  const isClear = (a: Vec2, b: Vec2): boolean => !index.crosses(a, b) && classify([a, b], blockedStrict).every((run) => run.blocker === null);
  const crossingAt = crossingFinder(traffic);

  const { drafts: sidewalks, ends, pieces } = sidewalkEdges(roads, cutsFor, blockedStrict);
  const walkable = [
    ...sidewalks,
    ...cornerJoins(ends, isClear),
    ...gapFills(pieces, { blockerAt: (p, ignore) => index.blockerAt(p, sidewalkOffset, ignore), crosses: index.crosses, isClear, crossingAt }),
  ];
  const paths = footpaths(roads, blockedWide);
  const { splits, connectors } = snapPaths(walkable, paths, isClear);
  const drafts = [...walkable, ...crosswalks(pieces, crossingAt, index.crosses), ...paths, ...connectors].flatMap((draft) =>
    splitAt(draft.points, splits.get(draft) ?? []).flatMap(splitLoop).map((points) => ({ ...draft, points })),
  );

  const nodeIds = new Map<string, number>();
  const nodes: [number, number][] = [];
  const nodeOf = (p: Vec2): number => {
    const point: [number, number] = [round2(p.x), round2(p.z)];
    const key = `${point[0]},${point[1]}`;
    let id = nodeIds.get(key);
    if (id === undefined) {
      id = nodes.push(point) - 1;
      nodeIds.set(key, id);
    }
    return id;
  };
  const edges = drafts
    .map((draft) => ({ draft, a: nodeOf(draft.points[0]!), b: nodeOf(draft.points.at(-1)!), length: polylineLength(draft.points) }))
    .filter((edge) => edge.a !== edge.b);
  const kept = largestComponent(edges, nodes.length);
  const totalLength = edges.reduce((sum, edge) => sum + edge.length, 0);
  const keptEdges = edges.filter((_, i) => kept[i]);

  const keptNodes = new Map<number, number>();
  const outNodes: [number, number][] = [];
  const remap = (id: number): number => {
    let out = keptNodes.get(id);
    if (out === undefined) {
      out = outNodes.push(nodes[id]!) - 1;
      keptNodes.set(id, out);
    }
    return out;
  };
  const outEdges: WalkwayEdge[] = keptEdges.map(({ draft, a, b }) => ({
    a: remap(a),
    b: remap(b),
    points: [nodes[a]!, ...draft.points.slice(1, -1).map((p): [number, number] => [round2(p.x), round2(p.z)]), nodes[b]!],
    y: draft.y,
    crossing: draft.crossing,
  }));
  return {
    graph: { nodes: outNodes, edges: outEdges },
    stats: {
      edges: outEdges.length,
      crossings: outEdges.filter((edge) => edge.crossing).length,
      keptShare: keptEdges.reduce((sum, edge) => sum + edge.length, 0) / totalLength,
    },
  };
}
