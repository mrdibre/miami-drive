import type { LandMask } from './landMask.ts';
import type { FootprintIndex } from './placements.ts';
import { pointKey, polylineLength, slicePolyline } from './polyline.ts';
import { laneOffsetOf, MAX_JOINT_TURN_COS, MAX_SHARED_OFFSET_STEP, MAX_TURN_COS, stopLineSetback, TRANSITION_SETBACK } from './streetLayout.ts';
import type { Road, TrafficGraphData, TrafficKind, Vec2 } from './types.ts';

const KINDS_SLOWEST_FIRST: readonly TrafficKind[] = ['local', 'secondary', 'major'];
const JUNCTION_MIN_ARMS = 3;
const STOP_LINE_CLEARANCE = 1;
const RIGHT_TURN_RADIUS = 5;
const MIN_JUNCTION_LINK = 6;
const CLUSTER_CHORD_LINK = 2 * MIN_JUNCTION_LINK;
const SIGNAL_SNAP = 20;
const MIN_LANE_LENGTH = 2;
const MIN_PIECE_LENGTH = 0.5;
const DUPLICATE_POINT = 0.01;
const MIN_POINT_SPACING = 0.5;
const CONNECTOR_POINT_SPACING = 1;
const MIN_MITER_COS = 0.5;
const GROUP_HALF_WIDTH = Math.PI / 4;
const SPLIT_AXIS_STEP = Math.PI / 180;
const CURVE_STEPS = 12;
const CHORD_TANGENT_REACH = 0.4;
const NEAR_PARALLEL = Math.sin((10 * Math.PI) / 180);
const MIN_TURN_RADIUS = 4.5;
const BULB_RADIUS = 5.5;
const BULB_APPROACH = 12;
const BULB_ARC_STEPS = 12;
const BULB_CLEARANCE = 1;

interface Piece {
  road: Road;
  kind: TrafficKind;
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
  trim: number;
}

interface Corridor {
  from: string;
  to: string;
  pieces: number[];
  length: number;
  forward: boolean;
  backward: boolean;
}

interface Cluster {
  members: string[];
  signal: boolean;
}

interface Lane {
  road: Road;
  points: Vec2[];
  kind: TrafficKind;
  startArm: string;
  endArm: string;
  endKey: string;
  offset: number;
}

interface Segment {
  points: Vec2[];
  kind: TrafficKind;
  next: number[];
  junction: number;
  endJunction: number;
  group: 0 | 1;
}

export interface StopLine {
  road: Road;
  end: Vec2;
  direction: Vec2;
}

export interface TrafficBuild {
  graph: TrafficGraphData;
  stopLines: StopLine[];
  lanes: number;
  connectors: number;
  clusteredNodes: number;
  tooTight: number;
  keptLaneShare: number;
}

export const isTrafficKind = (kind: string): kind is TrafficKind => (KINDS_SLOWEST_FIRST as readonly string[]).includes(kind);
const slower = (a: TrafficKind, b: TrafficKind): TrafficKind => (KINDS_SLOWEST_FIRST.indexOf(a) <= KINDS_SLOWEST_FIRST.indexOf(b) ? a : b);
const armKey = (piece: number, atStart: boolean): string => `${piece}:${atStart ? 's' : 'e'}`;

function direction(from: Vec2, to: Vec2): Vec2 {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  return length === 0 ? { x: 0, z: -1 } : { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
}

const right = (d: Vec2): Vec2 => ({ x: -d.z, z: d.x });
const reverse = (d: Vec2): Vec2 => ({ x: -d.x, z: -d.z });
const along = (p: Vec2, d: Vec2, distance: number): Vec2 => ({ x: p.x + d.x * distance, z: p.z + d.z * distance });
const midpoint = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
const isSharpTurn = (incoming: Vec2, outgoing: Vec2, limitCos = MAX_TURN_COS): boolean => incoming.x * outgoing.x + incoming.z * outgoing.z < limitCos;
const startDirection = (points: Vec2[]): Vec2 => direction(points[0]!, points[1]!);
const endDirection = (points: Vec2[]): Vec2 => direction(points[points.length - 2]!, points[points.length - 1]!);

function dedupe(points: Vec2[], spacing: number): Vec2[] {
  const out: Vec2[] = [points[0]!];
  for (const p of points.slice(1, -1)) {
    if (Math.hypot(p.x - out.at(-1)!.x, p.z - out.at(-1)!.z) >= spacing) out.push(p);
  }
  const last = points.at(-1)!;
  if (out.length > 1 && Math.hypot(last.x - out.at(-1)!.x, last.z - out.at(-1)!.z) < spacing) out.pop();
  if (Math.hypot(last.x - out.at(-1)!.x, last.z - out.at(-1)!.z) > DUPLICATE_POINT) out.push(last);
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

function cubic(p0: Vec2, c0: Vec2, c1: Vec2, p3: Vec2): Vec2[] {
  const points: Vec2[] = [];
  for (let i = 0; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const a = (1 - t) ** 3;
    const b = 3 * (1 - t) ** 2 * t;
    const c = 3 * (1 - t) * t * t;
    const d = t ** 3;
    points.push({ x: a * p0.x + b * c0.x + c * c1.x + d * p3.x, z: a * p0.z + b * c0.z + c * c1.z + d * p3.z });
  }
  return points;
}

function tangentCurve(p0: Vec2, t0: Vec2, p3: Vec2, t3: Vec2): Vec2[] {
  const dx = p3.x - p0.x;
  const dz = p3.z - p0.z;
  const reach = Math.hypot(dx, dz) * CHORD_TANGENT_REACH;
  const spread = cubic(p0, along(p0, t0, reach), along(p3, t3, -reach), p3);
  const cross = t0.x * t3.z - t0.z * t3.x;
  const toCorner = (dx * t3.z - dz * t3.x) / cross;
  const fromCorner = -(dx * t0.z - dz * t0.x) / cross;
  if (Math.abs(cross) < NEAR_PARALLEL || toCorner <= 0 || fromCorner <= 0) return spread;
  // With unequal legs, a straight run along the longer one keeps the arc round instead of tightening at the short end.
  const leg = Math.min(toCorner, fromCorner);
  const arcStart = along(p0, t0, toCorner - leg);
  const arcEnd = along(p3, t3, leg - fromCorner);
  const turn = Math.acos(Math.max(-1, Math.min(1, t0.x * t3.x + t0.z * t3.z)));
  const arcReach = (leg / Math.tan(turn / 2)) * (4 / 3) * Math.tan(turn / 4);
  const rounded = dedupe([p0, ...cubic(arcStart, along(arcStart, t0, arcReach), along(arcEnd, t3, -arcReach), arcEnd), p3], MIN_POINT_SPACING / 5);
  return minRadius(rounded) > minRadius(spread) ? rounded : spread;
}

function minRadius(points: Vec2[]): number {
  let smallest = Infinity;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const twiceArea = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    const doubledBack = (b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z) < 0;
    if (doubledBack) return 0;
    if (twiceArea === 0) continue;
    const sides = Math.hypot(b.x - a.x, b.z - a.z) * Math.hypot(c.x - b.x, c.z - b.z) * Math.hypot(c.x - a.x, c.z - a.z);
    smallest = Math.min(smallest, sides / (2 * twiceArea));
  }
  return smallest;
}

function bulb(p0: Vec2, forward: Vec2, p2: Vec2): Vec2[] {
  const centre = midpoint(p0, p2);
  const side = direction(p2, p0);
  const half = Math.hypot(p0.x - p2.x, p0.z - p2.z) / 2;
  const radius = Math.max(BULB_RADIUS, half);
  const at = (x: number, y: number): Vec2 => along(along(centre, side, x), forward, y);
  const swing = (s: number): number => half + (radius - half) * (3 * s * s - 2 * s * s * s);
  const points: Vec2[] = [];
  for (let i = 0; i <= CURVE_STEPS; i++) points.push(at(swing(i / CURVE_STEPS), (BULB_APPROACH * i) / CURVE_STEPS));
  for (let i = 1; i < BULB_ARC_STEPS; i++) {
    const angle = (Math.PI * i) / BULB_ARC_STEPS;
    points.push(at(radius * Math.cos(angle), BULB_APPROACH + radius * Math.sin(angle)));
  }
  for (let i = CURVE_STEPS; i >= 0; i--) points.push(at(-swing(i / CURVE_STEPS), (BULB_APPROACH * i) / CURVE_STEPS));
  return points;
}

function splitPieces(roads: Road[]): Piece[] {
  const arms = new Map<string, number>();
  for (const road of roads) {
    road.points.forEach((p, k) => {
      const key = pointKey(p);
      arms.set(key, (arms.get(key) ?? 0) + (k === 0 || k === road.points.length - 1 ? 1 : 2));
    });
  }
  const pieces: Piece[] = [];
  for (const road of roads) {
    const points = dedupe(road.points, DUPLICATE_POINT);
    const kind = road.kind as TrafficKind;
    let start = 0;
    for (let k = 1; k < points.length; k++) {
      const last = k === points.length - 1;
      const atJunction = (arms.get(pointKey(points[k]!)) ?? 0) >= JUNCTION_MIN_ARMS;
      const atKink = !last && isSharpTurn(direction(points[k - 1]!, points[k]!), direction(points[k]!, points[k + 1]!));
      if (!last && !atJunction && !atKink) continue;
      const slice = points.slice(start, k + 1);
      if (polylineLength(slice) >= MIN_PIECE_LENGTH) {
        pieces.push({ road, kind, points: slice, startKey: pointKey(slice[0]!), endKey: pointKey(slice.at(-1)!) });
      }
      start = k;
    }
  }
  return pieces;
}

function collectNodes(pieces: Piece[]): Map<string, GraphNode> {
  const nodes = new Map<string, GraphNode>();
  const add = (key: string, point: Vec2, arm: Arm): void => {
    const node = nodes.get(key) ?? { point, arms: [], junction: -1, trim: 0 };
    node.arms.push(arm);
    nodes.set(key, node);
  };
  pieces.forEach((piece, i) => {
    add(piece.startKey, piece.points[0]!, { piece: i, atStart: true, direction: startDirection(piece.points) });
    add(piece.endKey, piece.points.at(-1)!, { piece: i, atStart: false, direction: startDirection([...piece.points].reverse()) });
  });
  for (const node of nodes.values()) {
    if (node.arms.length < JUNCTION_MIN_ARMS) continue;
    const roads = node.arms.map((arm) => pieces[arm.piece]!.road);
    const curbClear = Math.max(...roads.map((road) => road.width / 2)) + STOP_LINE_CLEARANCE;
    const rightTurnClear = RIGHT_TURN_RADIUS + Math.max(...roads.map(laneOffsetOf));
    node.trim = Math.max(curbClear, rightTurnClear);
  }
  return nodes;
}

function junctionCorridors(pieces: Piece[], nodes: Map<string, GraphNode>): Corridor[] {
  const corridors: Corridor[] = [];
  const traced = new Set<number>();
  for (const [from, node] of nodes) {
    if (node.arms.length < JUNCTION_MIN_ARMS) continue;
    for (const first of node.arms) {
      if (traced.has(first.piece)) continue;
      const corridor: Corridor = { from, to: from, pieces: [], length: 0, forward: true, backward: true };
      let arm: Arm | undefined = first;
      while (arm && !traced.has(arm.piece)) {
        const piece = pieces[arm.piece]!;
        traced.add(arm.piece);
        corridor.pieces.push(arm.piece);
        corridor.length += polylineLength(piece.points);
        if (piece.road.oneway) corridor[arm.atStart ? 'backward' : 'forward'] = false;
        corridor.to = arm.atStart ? piece.endKey : piece.startKey;
        const far = nodes.get(corridor.to)!;
        const cameFrom: Arm = arm;
        arm = far.arms.length === 2 ? far.arms.find((other) => other.piece !== cameFrom.piece || other.atStart === cameFrom.atStart) : undefined;
      }
      if (nodes.get(corridor.to)!.arms.length >= JUNCTION_MIN_ARMS) corridors.push(corridor);
    }
  }
  return corridors;
}

function clusterJunctions(nodes: Map<string, GraphNode>, corridors: Corridor[]): { clusters: Cluster[]; inner: Corridor[] } {
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    let at = key;
    while (parent.get(at) !== at) at = parent.get(at)!;
    parent.set(key, at);
    return at;
  };
  for (const [key, node] of nodes) if (node.arms.length >= JUNCTION_MIN_ARMS) parent.set(key, key);
  const trims = (c: Corridor): number => nodes.get(c.from)!.trim + nodes.get(c.to)!.trim;
  const inner = corridors.filter((c) => c.length < trims(c) + MIN_JUNCTION_LINK);
  for (const corridor of inner) parent.set(root(corridor.from), root(corridor.to));
  // A short road between two members of one cluster cuts across its box: a lane on it would stop past the cluster's centre.
  inner.push(...corridors.filter((c) => !inner.includes(c) && root(c.from) === root(c.to) && c.length < trims(c) + CLUSTER_CHORD_LINK));
  const clusters: Cluster[] = [];
  const ids = new Map<string, number>();
  for (const key of parent.keys()) {
    const top = root(key);
    if (!ids.has(top)) ids.set(top, clusters.push({ members: [], signal: false }) - 1);
    const id = ids.get(top)!;
    clusters[id]!.members.push(key);
    nodes.get(key)!.junction = id;
  }
  return { clusters, inner };
}

function trims(length: number, start: number, end: number, hardStart: boolean, hardEnd: boolean): [number, number] {
  const available = Math.max(0, length - MIN_LANE_LENGTH);
  const hard = (hardStart ? start : 0) + (hardEnd ? end : 0);
  const soft = start + end - hard;
  if (hard + soft <= available) return [start, end];
  const hardScale = hard > 0 ? Math.min(1, available / hard) : 0;
  const softScale = soft > 0 ? Math.max(0, available - hard * hardScale) / soft : 0;
  return [start * (hardStart ? hardScale : softScale), end * (hardEnd ? hardScale : softScale)];
}

function needsTransition(node: GraphNode, pieces: Piece[]): boolean {
  if (node.arms.length !== 2) return false;
  const [a, b] = node.arms as [Arm, Arm];
  const offsetStep = Math.abs(laneOffsetOf(pieces[a.piece]!.road) - laneOffsetOf(pieces[b.piece]!.road));
  return offsetStep > MAX_SHARED_OFFSET_STEP || isSharpTurn(reverse(a.direction), b.direction, MAX_JOINT_TURN_COS);
}

function buildLanes(pieces: Piece[], nodes: Map<string, GraphNode>, innerPieces: Set<number>): Lane[] {
  const setback = (key: string, twoWay: boolean): number => {
    const node = nodes.get(key)!;
    if (node.junction >= 0) return node.trim;
    if (node.arms.length === 1) return twoWay ? BULB_APPROACH : 0;
    return needsTransition(node, pieces) ? TRANSITION_SETBACK : 0;
  };
  const lanes: Lane[] = [];
  pieces.forEach((piece, i) => {
    if (innerPieces.has(i)) return;
    const { road, kind } = piece;
    const twoWay = !road.oneway;
    const length = polylineLength(piece.points);
    const startNode = nodes.get(piece.startKey)!;
    const endNode = nodes.get(piece.endKey)!;
    const [from, to] = trims(length, setback(piece.startKey, twoWay), setback(piece.endKey, twoWay), startNode.junction >= 0, endNode.junction >= 0);
    const centre = dedupe(slicePolyline(piece.points, from, length - to), DUPLICATE_POINT);
    if (centre.length < 2) return;
    const offset = laneOffsetOf(road);
    lanes.push({ road, points: offsetPolyline(centre, offset), kind, startArm: armKey(i, true), endArm: armKey(i, false), endKey: piece.endKey, offset });
    if (twoWay) {
      lanes.push({ road, points: offsetPolyline([...centre].reverse(), offset), kind, startArm: armKey(i, false), endArm: armKey(i, true), endKey: piece.startKey, offset });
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

function axisGap(a: number, b: number): number {
  const gap = Math.abs(a - b) % Math.PI;
  return Math.min(gap, Math.PI - gap);
}

function assignSignalGroups(approaches: Segment[]): void {
  const axes = approaches.map((segment) => {
    const heading = endDirection(segment.points);
    return Math.atan2(heading.z, heading.x);
  });
  let best: (0 | 1)[] = axes.map(() => 0);
  let bestSeparation = -1;
  for (let split = 0; split < Math.PI; split += SPLIT_AXIS_STEP) {
    const groups = axes.map((axis): 0 | 1 => (axisGap(axis, split) <= GROUP_HALF_WIDTH ? 0 : 1));
    let separation = Infinity;
    axes.forEach((a, i) => axes.forEach((b, j) => {
      if (groups[i] === 0 && groups[j] === 1) separation = Math.min(separation, axisGap(a, b));
    }));
    if (separation !== Infinity && separation > bestSeparation) {
      best = groups;
      bestSeparation = separation;
    }
  }
  approaches.forEach((segment, i) => {
    segment.group = best[i]!;
  });
}

export function buildTrafficGraph(roads: Road[], signals: Vec2[], mask: LandMask, footprints: FootprintIndex): TrafficBuild {
  const pieces = splitPieces(roads.filter((road) => road.drivable && isTrafficKind(road.kind)));
  const nodes = collectNodes(pieces);
  const { clusters, inner } = clusterJunctions(nodes, junctionCorridors(pieces, nodes));
  const innerPieces = new Set(inner.flatMap((corridor) => corridor.pieces));
  const innerRoutes = new Map<string, string[]>();
  const addRoute = (from: string, to: string): void => {
    innerRoutes.set(from, [...(innerRoutes.get(from) ?? []), to]);
  };
  for (const corridor of inner) {
    if (corridor.forward) addRoute(corridor.from, corridor.to);
    if (corridor.backward) addRoute(corridor.to, corridor.from);
  }
  const outerArms = (key: string): string[] =>
    nodes.get(key)!.arms.filter((arm) => !innerPieces.has(arm.piece)).map((arm) => armKey(arm.piece, arm.atStart));
  const reachable = (start: string): string[] => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length > 0) {
      for (const next of innerRoutes.get(queue.shift()!) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return [...seen];
  };

  const memberCluster = clusters.flatMap((cluster, id) => cluster.members.map((key) => ({ point: nodes.get(key)!.point, id })));
  for (const signal of signals) {
    let best = -1;
    let bestDistance = SIGNAL_SNAP;
    for (const { point, id } of memberCluster) {
      const distance = Math.hypot(point.x - signal.x, point.z - signal.z);
      if (distance <= bestDistance) {
        best = id;
        bestDistance = distance;
      }
    }
    if (best >= 0) clusters[best]!.signal = true;
  }
  for (const node of nodes.values()) {
    if (node.junction < 0 || !clusters[node.junction]!.signal) continue;
    node.trim = Math.max(node.trim, stopLineSetback(Math.max(...node.arms.map((arm) => pieces[arm.piece]!.road.width / 2))));
  }

  const lanes = buildLanes(pieces, nodes, innerPieces);
  const arriving = new Map<string, number>();
  const leaving = new Map<string, number>();
  lanes.forEach((lane, i) => {
    arriving.set(lane.endArm, i);
    leaving.set(lane.startArm, i);
  });
  const segments: Segment[] = lanes.map((lane) => ({ points: lane.points, kind: lane.kind, next: [], junction: -1, endJunction: nodes.get(lane.endKey)!.junction, group: 0 }));

  const linked = new Set<number>();
  const transitions: [number, number][] = [];
  for (const node of nodes.values()) {
    if (node.arms.length !== 2) continue;
    const armKeys = node.arms.map((arm) => armKey(arm.piece, arm.atStart));
    const transition = needsTransition(node, pieces);
    for (const [inArm, outArm] of [armKeys, [...armKeys].reverse()] as [string, string][]) {
      const from = arriving.get(inArm);
      const to = leaving.get(outArm);
      if (from === undefined || to === undefined) continue;
      if (transition) {
        transitions.push([from, to]);
        continue;
      }
      const inLane = lanes[from]!;
      const outLane = lanes[to]!;
      const shared = mitered(node.point, endDirection(inLane.points), startDirection(outLane.points), (inLane.offset + outLane.offset) / 2);
      inLane.points[inLane.points.length - 1] = shared;
      outLane.points[0] = { ...shared };
      segments[from]!.next.push(to);
      linked.add(from);
    }
  }
  for (const lane of lanes) lane.points.splice(0, lane.points.length, ...dedupe(lane.points, MIN_POINT_SPACING));

  const isOpen = (p: Vec2): boolean => mask.contains(p) && !footprints.near(p, BULB_CLEARANCE);
  let tooTight = 0;
  const connect = (from: number, to: number, curve: Vec2[], junction: number): void => {
    const points = dedupe(curve, CONNECTOR_POINT_SPACING).map((p) => ({ x: round2(p.x), z: round2(p.z) }));
    const approach = lanes[from]!.points.at(-2)!;
    const exit = lanes[to]!.points[1]!;
    if (minRadius([approach, ...points, exit]) < MIN_TURN_RADIUS) {
      tooTight++;
      return;
    }
    segments[from]!.next.push(segments.length);
    segments.push({ points, kind: slower(lanes[from]!.kind, lanes[to]!.kind), next: [to], junction, endJunction: -1, group: 0 });
    linked.add(from);
  };
  const turn = (from: number, to: number): Vec2[] => {
    const p0 = lanes[from]!.points.at(-1)!;
    const p2 = lanes[to]!.points[0]!;
    return tangentCurve(p0, endDirection(lanes[from]!.points), p2, startDirection(lanes[to]!.points));
  };
  for (const [from, to] of transitions) {
    const points = turn(from, to);
    if (mask.contains(points[points.length >> 1]!)) connect(from, to, points, -1);
  }

  clusters.forEach((cluster, id) => {
    for (const member of cluster.members) {
      const exitsByNode = reachable(member).flatMap(outerArms);
      for (const inArm of outerArms(member)) {
        const from = arriving.get(inArm);
        if (from === undefined) continue;
        const exits = exitsByNode.filter((outArm) => outArm !== inArm && leaving.has(outArm));
        const targets = exits.length > 0 ? exits : leaving.has(inArm) ? [inArm] : [];
        for (const outArm of targets) {
          const points = turn(from, leaving.get(outArm)!);
          if (mask.contains(points[points.length >> 1]!)) connect(from, leaving.get(outArm)!, points, id);
        }
      }
    }
  });

  for (const node of nodes.values()) {
    if (node.junction >= 0) continue;
    for (const arm of node.arms) {
      const from = arriving.get(armKey(arm.piece, arm.atStart));
      const back = leaving.get(armKey(arm.piece, arm.atStart));
      if (from === undefined || back === undefined || linked.has(from) || lanes[from]!.offset === 0) continue;
      const points = bulb(lanes[from]!.points.at(-1)!, endDirection(lanes[from]!.points), lanes[back]!.points[0]!);
      if (points.every(isOpen)) connect(from, back, points, -1);
    }
  }

  const approaches = new Map<number, Segment[]>();
  for (const segment of segments) {
    if (segment.endJunction < 0 || !clusters[segment.endJunction]!.signal) continue;
    approaches.set(segment.endJunction, [...(approaches.get(segment.endJunction) ?? []), segment]);
  }
  for (const group of approaches.values()) assignSignalGroups(group);

  const kept = largestComponent(segments);
  const laneLength = (keep: (i: number) => boolean): number =>
    lanes.reduce((sum, lane, i) => sum + (keep(i) ? polylineLength(lane.points) : 0), 0);
  const keptLaneShare = laneLength((i) => kept[i]!) / laneLength(() => true);
  const keptLanes = kept.filter((keep, i) => keep && i < lanes.length).length;
  const stopLines = lanes
    .filter((_, i) => kept[i] && segments[i]!.endJunction >= 0 && clusters[segments[i]!.endJunction]!.signal)
    .map((lane) => ({ road: lane.road, end: lane.points.at(-1)!, direction: endDirection(lane.points) }));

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
      kind: segment.kind,
      next: segment.next.filter((n) => kept[n]).map((n) => segmentIndex.get(n)!),
      junction: keepJunction(segment.junction),
      endJunction: keepJunction(segment.endJunction),
      group: segment.group,
    }));
  const outJunctions = [...junctionIndex.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([j]) => {
      const cluster = clusters[j]!;
      const points = cluster.members.map((key) => nodes.get(key)!.point);
      const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
      const z = points.reduce((sum, p) => sum + p.z, 0) / points.length;
      return { x: round2(x), z: round2(z), signal: cluster.signal };
    });
  return {
    graph: { junctions: outJunctions, segments: outSegments },
    stopLines,
    lanes: keptLanes,
    connectors: outSegments.length - keptLanes,
    clusteredNodes: clusters.filter((cluster) => cluster.members.length > 1).reduce((sum, cluster) => sum + cluster.members.length, 0),
    tooTight,
    keptLaneShare,
  };
}
