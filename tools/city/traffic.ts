import type { LandMask } from './landMask.ts';
import { pointKey, polylineLength, slicePolyline } from './polyline.ts';
import type { Road, RoadKind, TrafficGraphData, Vec2 } from './types.ts';

const LANE_SPEED: Partial<Record<RoadKind, number>> = { major: 13.4, secondary: 12, local: 10 };
const JUNCTION_MIN_ARMS = 3;
const STOP_LINE_CLEARANCE = 1;
const SIGNAL_SNAP = 20;
const DEAD_END_SETBACK = 6;
const TRANSITION_SETBACK = 8;
const MAX_SHARED_OFFSET_STEP = 0.05;
const MIN_LANE_LENGTH = 2;
const MIN_PIECE_LENGTH = 0.5;
const DUPLICATE_POINT = 0.01;
const MIN_MITER_COS = 0.5;
const NEAR_PARALLEL = Math.sin((10 * Math.PI) / 180);
const GROUP_AXIS_COS = Math.cos(Math.PI / 4);
const CURVE_STEPS = 8;

interface Piece {
  road: Road;
  points: Vec2[];
  startKey: string;
  endKey: string;
}

interface Arm {
  piece: number;
  atStart: boolean;
  direction: Vec2;
}

interface GraphNode {
  point: Vec2;
  arms: Arm[];
  junction: number;
}

interface Lane {
  points: Vec2[];
  speed: number;
  startArm: string;
  endArm: string;
  endKey: string;
  offset: number;
}

interface Segment {
  points: Vec2[];
  speed: number;
  next: number[];
  junction: number;
  endJunction: number;
  group: 0 | 1;
}

export interface TrafficBuild {
  graph: TrafficGraphData;
  lanes: number;
  connectors: number;
  keptLaneShare: number;
}

const laneOffsetOf = (road: Road): number => (road.oneway ? 0 : road.width / 4);

const armKey = (piece: number, atStart: boolean): string => `${piece}:${atStart ? 's' : 'e'}`;

function direction(from: Vec2, to: Vec2): Vec2 {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  return length === 0 ? { x: 0, z: -1 } : { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
}

const right = (d: Vec2): Vec2 => ({ x: -d.z, z: d.x });
const along = (p: Vec2, d: Vec2, distance: number): Vec2 => ({ x: p.x + d.x * distance, z: p.z + d.z * distance });
const startDirection = (points: Vec2[]): Vec2 => direction(points[0]!, points[1]!);
const endDirection = (points: Vec2[]): Vec2 => direction(points[points.length - 2]!, points[points.length - 1]!);

function dedupe(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > DUPLICATE_POINT) out.push(p);
  }
  return out;
}

function mitered(p: Vec2, before: Vec2, after: Vec2, distance: number): Vec2 {
  const sum = { x: before.x + after.x, z: before.z + after.z };
  const blended = Math.hypot(sum.x, sum.z) < DUPLICATE_POINT ? after : direction({ x: 0, z: 0 }, sum);
  const cos = Math.max(MIN_MITER_COS, blended.x * after.x + blended.z * after.z);
  return along(p, right(blended), distance / cos);
}

function offsetPolyline(points: Vec2[], distance: number): Vec2[] {
  const last = points.length - 1;
  return points.map((p, i) =>
    mitered(p, direction(points[Math.max(0, i - 1)]!, points[Math.max(1, i)]!), direction(points[Math.min(last - 1, i)]!, points[Math.min(last, i + 1)]!), distance),
  );
}

function quadratic(p0: Vec2, control: Vec2, p2: Vec2): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    points.push({ x: a * p0.x + b * control.x + c * p2.x, z: a * p0.z + b * control.z + c * p2.z });
  }
  return points;
}

function turnControl(p0: Vec2, t0: Vec2, p2: Vec2, t2: Vec2): Vec2 {
  const midpoint = { x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 };
  const cross = t0.x * t2.z - t0.z * t2.x;
  if (Math.abs(cross) < NEAR_PARALLEL) return midpoint;
  const dx = p2.x - p0.x;
  const dz = p2.z - p0.z;
  const s = (dx * t2.z - dz * t2.x) / cross;
  const u = (dx * t0.z - dz * t0.x) / cross;
  return s > 0 && u < 0 ? along(p0, t0, s) : midpoint;
}

function splitAtJunctions(roads: Road[]): Piece[] {
  const arms = new Map<string, number>();
  for (const road of roads) {
    road.points.forEach((p, k) => {
      const key = pointKey(p);
      arms.set(key, (arms.get(key) ?? 0) + (k === 0 || k === road.points.length - 1 ? 1 : 2));
    });
  }
  const pieces: Piece[] = [];
  for (const road of roads) {
    const points = dedupe(road.points);
    let start = 0;
    for (let k = 1; k < points.length; k++) {
      const atJunction = (arms.get(pointKey(points[k]!)) ?? 0) >= JUNCTION_MIN_ARMS;
      if (k < points.length - 1 && !atJunction) continue;
      const slice = points.slice(start, k + 1);
      if (polylineLength(slice) >= MIN_PIECE_LENGTH) {
        pieces.push({ road, points: slice, startKey: pointKey(slice[0]!), endKey: pointKey(slice.at(-1)!) });
      }
      start = k;
    }
  }
  return pieces;
}

function collectNodes(pieces: Piece[]): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  const add = (key: string, point: Vec2, arm: Arm): void => {
    const node = nodes.get(key) ?? { point, arms: [], junction: -1 };
    node.arms.push(arm);
    nodes.set(key, node);
  };
  pieces.forEach((piece, i) => {
    const reversed = [...piece.points].reverse();
    add(piece.startKey, piece.points[0]!, { piece: i, atStart: true, direction: startDirection(piece.points) });
    add(piece.endKey, piece.points.at(-1)!, { piece: i, atStart: false, direction: startDirection(reversed) });
  });
  return nodes;
}

function trims(length: number, start: number, end: number): [number, number] {
  const wanted = start + end;
  if (wanted === 0) return [0, 0];
  const keep = Math.min(length, Math.max(MIN_LANE_LENGTH, length - wanted));
  const scale = (length - keep) / wanted;
  return [start * scale, end * scale];
}

function buildLanes(pieces: Piece[], nodes: Map<string, GraphNode>, stopLine: number[]): Lane[] {
  const setback = (key: string, twoWay: boolean): number => {
    const node = nodes.get(key)!;
    if (node.junction >= 0) return stopLine[node.junction]!;
    if (node.arms.length === 1) return twoWay ? DEAD_END_SETBACK : 0;
    const [a, b] = node.arms.map((arm) => laneOffsetOf(pieces[arm.piece]!.road));
    return Math.abs(a! - b!) > MAX_SHARED_OFFSET_STEP ? TRANSITION_SETBACK : 0;
  };
  const lanes: Lane[] = [];
  pieces.forEach((piece, i) => {
    const { road } = piece;
    const twoWay = !road.oneway;
    const length = polylineLength(piece.points);
    const [from, to] = trims(length, setback(piece.startKey, twoWay), setback(piece.endKey, twoWay));
    const centre = dedupe(slicePolyline(piece.points, from, length - to));
    if (centre.length < 2) return;
    const speed = LANE_SPEED[road.kind]!;
    const offset = laneOffsetOf(road);
    lanes.push({ points: offsetPolyline(centre, offset), speed, startArm: armKey(i, true), endArm: armKey(i, false), endKey: piece.endKey, offset });
    if (twoWay) {
      lanes.push({ points: offsetPolyline([...centre].reverse(), offset), speed, startArm: armKey(i, false), endArm: armKey(i, true), endKey: piece.startKey, offset });
    }
  });
  return lanes;
}

function largestComponent(segments: Segment[]): boolean[] {
  const count = segments.length;
  const index = new Int32Array(count).fill(-1);
  const low = new Int32Array(count);
  const onStack = new Uint8Array(count);
  const component = new Int32Array(count).fill(-1);
  const stack: number[] = [];
  const sizes: number[] = [];
  let counter = 0;
  for (let root = 0; root < count; root++) {
    if (index[root] !== -1) continue;
    const work: [number, number][] = [[root, 0]];
    while (work.length > 0) {
      const frame = work.at(-1)!;
      const [v, edge] = frame;
      if (edge === 0) {
        index[v] = low[v] = counter++;
        stack.push(v);
        onStack[v] = 1;
      }
      const next = segments[v]!.next;
      if (edge < next.length) {
        frame[1]++;
        const w = next[edge]!;
        if (index[w] === -1) work.push([w, 0]);
        else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
        continue;
      }
      work.pop();
      const parent = work.at(-1);
      if (parent) low[parent[0]] = Math.min(low[parent[0]]!, low[v]!);
      if (low[v] !== index[v]) continue;
      const id = sizes.length;
      let size = 0;
      let w: number;
      do {
        w = stack.pop()!;
        onStack[w] = 0;
        component[w] = id;
        size++;
      } while (w !== v);
      sizes.push(size);
    }
  }
  const largest = sizes.indexOf(Math.max(...sizes));
  return Array.from(component, (id) => id === largest);
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function buildTrafficGraph(roads: Road[], signals: Vec2[], mask: LandMask): TrafficBuild {
  const pieces = splitAtJunctions(roads.filter((road) => road.drivable && LANE_SPEED[road.kind] !== undefined));
  const nodes = collectNodes(pieces);
  const junctionKeys = [...nodes.keys()].filter((key) => nodes.get(key)!.arms.length >= JUNCTION_MIN_ARMS);
  junctionKeys.forEach((key, i) => {
    nodes.get(key)!.junction = i;
  });
  const stopLine = junctionKeys.map((key) => Math.max(...nodes.get(key)!.arms.map((arm) => pieces[arm.piece]!.road.width / 2)) + STOP_LINE_CLEARANCE);
  const lanes = buildLanes(pieces, nodes, stopLine);

  const arriving = new Map<string, number>();
  const leaving = new Map<string, number>();
  lanes.forEach((lane, i) => {
    arriving.set(lane.endArm, i);
    leaving.set(lane.startArm, i);
  });

  const segments: Segment[] = lanes.map((lane) => ({ points: lane.points, speed: lane.speed, next: [], junction: -1, endJunction: nodes.get(lane.endKey)!.junction, group: 0 }));
  const connect = (from: number, to: number, points: Vec2[], junction: number): boolean => {
    if (!mask.contains(points[CURVE_STEPS / 2]!)) return false;
    segments[from]!.next.push(segments.length);
    segments.push({ points, speed: Math.min(lanes[from]!.speed, lanes[to]!.speed), next: [to], junction, endJunction: -1, group: 0 });
    return true;
  };
  const turn = (from: number, to: number): Vec2[] => {
    const p0 = lanes[from]!.points.at(-1)!;
    const p2 = lanes[to]!.points[0]!;
    return quadratic(p0, turnControl(p0, endDirection(lanes[from]!.points), p2, startDirection(lanes[to]!.points)), p2);
  };
  const uTurn = (from: number, to: number): void => {
    const p0 = lanes[from]!.points.at(-1)!;
    const p2 = lanes[to]!.points[0]!;
    const forward = endDirection(lanes[from]!.points);
    const control = along({ x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 }, forward, 2 * DEAD_END_SETBACK);
    connect(from, to, quadratic(p0, control, p2), -1);
  };

  for (const node of nodes.values()) {
    const armKeys = node.arms.map((arm) => armKey(arm.piece, arm.atStart));
    if (node.junction >= 0) {
      for (const inArm of armKeys) {
        const from = arriving.get(inArm);
        if (from === undefined) continue;
        const exits = armKeys.filter((outArm) => outArm !== inArm && leaving.has(outArm));
        const targets = exits.length > 0 ? exits : leaving.has(inArm) ? [inArm] : [];
        for (const outArm of targets) connect(from, leaving.get(outArm)!, turn(from, leaving.get(outArm)!), node.junction);
      }
      continue;
    }
    const linked = new Set<number>();
    if (armKeys.length === 2) {
      for (const [inArm, outArm] of [armKeys, [...armKeys].reverse()] as [string, string][]) {
        const from = arriving.get(inArm);
        const to = leaving.get(outArm);
        if (from === undefined || to === undefined) continue;
        const inLane = lanes[from]!;
        const outLane = lanes[to]!;
        if (Math.abs(inLane.offset - outLane.offset) > MAX_SHARED_OFFSET_STEP) {
          if (connect(from, to, turn(from, to), -1)) linked.add(from);
          continue;
        }
        const shared = mitered(node.point, endDirection(inLane.points), startDirection(outLane.points), (inLane.offset + outLane.offset) / 2);
        inLane.points[inLane.points.length - 1] = shared;
        outLane.points[0] = { ...shared };
        segments[from]!.next.push(to);
        linked.add(from);
      }
    }
    for (const inArm of armKeys) {
      const from = arriving.get(inArm);
      const back = leaving.get(inArm);
      if (from !== undefined && back !== undefined && !linked.has(from) && lanes[from]!.offset > 0) uTurn(from, back);
    }
  }

  const junctions = junctionKeys.map((key) => ({ ...nodes.get(key)!.point, signal: false }));
  for (const signal of signals) {
    let best = -1;
    let bestDistance = SIGNAL_SNAP;
    junctions.forEach((junction, i) => {
      const distance = Math.hypot(junction.x - signal.x, junction.z - signal.z);
      if (distance <= bestDistance) {
        best = i;
        bestDistance = distance;
      }
    });
    if (best >= 0) junctions[best]!.signal = true;
  }
  for (const segment of segments) {
    if (segment.endJunction < 0 || !junctions[segment.endJunction]!.signal) continue;
    const axis = nodes.get(junctionKeys[segment.endJunction]!)!.arms[0]!.direction;
    const heading = endDirection(segment.points);
    segment.group = Math.abs(axis.x * heading.x + axis.z * heading.z) >= GROUP_AXIS_COS ? 0 : 1;
  }

  const kept = largestComponent(segments);
  const laneLength = (keep: (i: number) => boolean): number =>
    lanes.reduce((sum, lane, i) => sum + (keep(i) ? polylineLength(lane.points) : 0), 0);
  const keptLaneShare = laneLength((i) => kept[i]!) / laneLength(() => true);
  const keptLanes = kept.filter((keep, i) => keep && i < lanes.length).length;

  const segmentIndex = new Map<number, number>();
  segments.forEach((_, i) => {
    if (kept[i]) segmentIndex.set(i, segmentIndex.size);
  });
  const junctionIndex = new Map<number, number>();
  const keepJunction = (j: number): number => {
    if (j < 0) return -1;
    if (!junctionIndex.has(j)) junctionIndex.set(j, junctionIndex.size);
    return junctionIndex.get(j)!;
  };
  const outSegments = segments
    .filter((_, i) => kept[i])
    .map((segment) => ({
      points: segment.points.map((p): [number, number] => [round2(p.x), round2(p.z)]),
      speed: segment.speed,
      next: segment.next.filter((n) => kept[n]).map((n) => segmentIndex.get(n)!),
      junction: keepJunction(segment.junction),
      endJunction: keepJunction(segment.endJunction),
      group: segment.group,
    }));
  const outJunctions = [...junctionIndex.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([j]) => ({ x: round2(junctions[j]!.x), z: round2(junctions[j]!.z), signal: junctions[j]!.signal }));
  return {
    graph: { junctions: outJunctions, segments: outSegments },
    lanes: keptLanes,
    connectors: outSegments.length - keptLanes,
    keptLaneShare,
  };
}
