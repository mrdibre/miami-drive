import { offsetPath } from './geometry.ts';
import type { Color } from './geometry.ts';
import { cityPalette } from './palette.ts';
import { openSpans, pointKey, polylineLength, slicePolyline, withStations } from './polyline.ts';
import { JUNCTION_CLEARANCE, SIDEWALK_WIDTH } from './sidewalks.ts';
import {
  CROSSWALK_DEPTH,
  laneLayout,
  laneOffsetOf,
  MAX_JOINT_TURN_COS,
  MAX_SHARED_OFFSET_STEP,
  MAX_TURN_COS,
  STOP_BAR_CLEARANCE,
  STOP_BAR_WIDTH,
  TRANSITION_SETBACK,
} from './streetLayout.ts';
import { isTrafficKind } from './traffic.ts';
import type { StopLine, TrafficBuild } from './traffic.ts';
import type { Road, RoadKind, Vec2, WalkwayGraphData } from './types.ts';

const LINE_WIDTH = 0.1;
const DOUBLE_LINE_GAP = 0.1;
const EDGE_LINE_WIDTH = 0.15;
const EDGE_INSET = 0.3;
const EDGE_LINE_KINDS: readonly RoadKind[] = ['major', 'secondary'];
const DASH_LENGTH = 3;
const DASH_PERIOD = 12;
const CROSSWALK_EDGE_WIDTH = 0.3;
const CROSSWALK_BAR_WIDTH = 0.6;
const CROSSWALK_BAR_PERIOD = 1.2;
const CROSSWALK_KERB_INSET = 0.3;
const LINE_GAP = 0.5;
const STOP_BAR_LINE_GAP = 0.05;
const BEND_STEPS = 10;
const STOPPED_CAR_LENGTH = 4.6;
const MIN_LINE_LENGTH = 1;
const MIN_JUNCTION_ARMS = 3;
const OPPOSITE_ARM_COS = -0.85;
const MIN_ARM_SIN = 0.35;
const WHEEL_TRACK_RAMP = 4;
const MARKING_LIFT = 0.004;

export interface Stripe {
  points: Vec2[];
  width: number;
  y: number;
  color: Color;
}

export interface JunctionArm {
  at: number;
  sign: 1 | -1;
  reach: number;
  stop: number;
  bend: boolean;
}

export interface JunctionLayout {
  arms: Map<Road, JunctionArm[]>;
  bends: Bend[];
}

export interface WheelTracks {
  points: Vec2[];
  at: (p: Vec2) => [number, number, number];
}

interface NodeArm {
  road: Road;
  at: number;
  sign: 1 | -1;
  direction: Vec2;
}

interface LineSpec {
  offset: number;
  width: number;
  color: Color;
  dashed: boolean;
}

interface Bend {
  node: Vec2;
  arms: [NodeArm, NodeArm];
}

const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.z * b.z;
const armSpan = (arm: { at: number; sign: 1 | -1 }, length: number): [number, number] =>
  arm.sign > 0 ? [arm.at, arm.at + length] : [arm.at - length, arm.at];

const unit = (from: Vec2, to: Vec2): Vec2 => {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  return { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
};

function cumulative(points: Vec2[]): number[] {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z));
  return at;
}

function project(points: Vec2[], at: number[], p: Vec2): { along: number; lateral: number; distance: number } {
  let best = { along: 0, lateral: 0, distance: Infinity };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = at[i + 1]! - at[i]!;
    if (length === 0) continue;
    const dx = (b.x - a.x) / length;
    const dz = (b.z - a.z) / length;
    const t = Math.min(length, Math.max(0, (p.x - a.x) * dx + (p.z - a.z) * dz));
    const distance = Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
    if (distance < best.distance) best = { along: at[i]! + t, lateral: (p.x - a.x) * dz - (p.z - a.z) * dx, distance };
  }
  return best;
}

function lanesAlong(arm: NodeArm, entering: boolean): string {
  const { forward, backward, turn } = arm.road.lanes;
  return ((arm.sign < 0) === entering ? [forward, turn, backward] : [backward, turn, forward]).join(',');
}

function isBend([a, b]: NodeArm[]): boolean {
  const turn = -dot(a!.direction, b!.direction);
  if (a!.road === b!.road && a!.at === b!.at) return turn < MAX_TURN_COS;
  const offsetStep = Math.abs(laneOffsetOf(a!.road) - laneOffsetOf(b!.road)) > MAX_SHARED_OFFSET_STEP;
  return turn < MAX_JOINT_TURN_COS || offsetStep || lanesAlong(a!, true) !== lanesAlong(b!, false);
}

export function junctionLayout(roads: Road[]): JunctionLayout {
  const nodes = new Map<string, { point: Vec2; arms: NodeArm[] }>();
  for (const road of roads) {
    if (!road.drivable || !isTrafficKind(road.kind)) continue;
    const at = cumulative(road.points);
    const last = road.points.length - 1;
    road.points.forEach((p, k) => {
      const node = nodes.get(pointKey(p)) ?? { point: p, arms: [] };
      if (k > 0 && at[k]! > at[k - 1]!) node.arms.push({ road, at: at[k]!, sign: -1, direction: unit(p, road.points[k - 1]!) });
      if (k < last && at[k + 1]! > at[k]!) node.arms.push({ road, at: at[k]!, sign: 1, direction: unit(p, road.points[k + 1]!) });
      nodes.set(pointKey(p), node);
    });
  }
  const layout: JunctionLayout = { arms: new Map(), bends: [] };
  const add = (arm: NodeArm, entry: Omit<JunctionArm, 'at' | 'sign'>): void => {
    layout.arms.set(arm.road, [...(layout.arms.get(arm.road) ?? []), { at: arm.at, sign: arm.sign, ...entry }]);
  };
  for (const { point, arms } of nodes.values()) {
    if (arms.length === 2 && isBend(arms)) {
      layout.bends.push({ node: point, arms: arms as [NodeArm, NodeArm] });
      for (const arm of arms) add(arm, { reach: arm.road.width / 2, stop: TRANSITION_SETBACK, bend: true });
      continue;
    }
    if (arms.length < MIN_JUNCTION_ARMS) continue;
    const widest = Math.max(...arms.map((arm) => arm.road.width / 2));
    const crosswalkStop = widest + JUNCTION_CLEARANCE + CROSSWALK_DEPTH / 2 + LINE_GAP;
    for (const arm of arms) {
      let reach = widest;
      for (const other of arms) {
        const cos = dot(arm.direction, other.direction);
        if (other === arm || cos < OPPOSITE_ARM_COS) continue;
        const sin = Math.max(MIN_ARM_SIN, Math.sqrt(Math.max(0, 1 - cos * cos)));
        reach = Math.max(reach, (other.road.width / 2 + (arm.road.width / 2) * Math.abs(cos)) / sin);
      }
      add(arm, { reach, stop: Math.max(reach + LINE_GAP, crosswalkStop), bend: false });
    }
  }
  return layout;
}

export function wheelTracks(road: Road, layout: JunctionLayout): WheelTracks | null {
  if (!road.drivable || !isTrafficKind(road.kind)) return null;
  const own = layout.arms.get(road) ?? [];
  const points = withStations(road.points, own.flatMap((arm) => [arm.at + arm.sign * arm.reach, arm.at + arm.sign * (arm.reach + WHEEL_TRACK_RAMP)]));
  const at = cumulative(points);
  const { laneWidth } = laneLayout(road);
  const presence = (along: number): number =>
    own.reduce((least, arm) => {
      const into = (along - arm.at) * arm.sign;
      return into < 0 ? least : Math.min(least, Math.min(1, Math.max(0, (into - arm.reach) / WHEEL_TRACK_RAMP)));
    }, 1);
  return {
    points,
    at: (p) => {
      const { along, lateral } = project(points, at, p);
      return [lateral + road.width / 2, laneWidth, presence(along)];
    },
  };
}

function lineSpecs(road: Road): LineSpec[] {
  const half = road.width / 2;
  const { forward, backward, turn, laneWidth } = laneLayout(road);
  const lines: LineSpec[] = [];
  const paint = (offset: number, width: number, color: Color, dashed: boolean): void => {
    lines.push({ offset, width, color, dashed });
  };
  const pair = (DOUBLE_LINE_GAP + LINE_WIDTH) / 2;
  const forwardEdge = forward * laneWidth - half;
  const backwardEdge = half - backward * laneWidth;
  for (let k = 1; k < forward; k++) paint(k * laneWidth - half, LINE_WIDTH, cityPalette.paintWhite, true);
  for (let k = 1; k < backward; k++) paint(half - k * laneWidth, LINE_WIDTH, cityPalette.paintWhite, true);
  if (backward > 0 && turn > 0) {
    paint(forwardEdge - pair, LINE_WIDTH, cityPalette.paintYellow, false);
    paint(forwardEdge + pair, LINE_WIDTH, cityPalette.paintYellow, true);
    paint(backwardEdge + pair, LINE_WIDTH, cityPalette.paintYellow, false);
    paint(backwardEdge - pair, LINE_WIDTH, cityPalette.paintYellow, true);
  } else if (backward > 0) {
    for (const side of [1, -1]) paint(forwardEdge + side * pair, LINE_WIDTH, cityPalette.paintYellow, false);
  }
  if (EDGE_LINE_KINDS.includes(road.kind)) {
    const edge = half - EDGE_INSET - EDGE_LINE_WIDTH / 2;
    paint(edge, EDGE_LINE_WIDTH, road.oneway ? cityPalette.paintYellow : cityPalette.paintWhite, false);
    paint(-edge, EDGE_LINE_WIDTH, cityPalette.paintWhite, false);
  }
  return lines;
}

const stripeAlong = (centre: Vec2[], line: LineSpec, y: number): Stripe => ({ points: offsetPath(centre, line.offset), width: line.width, y, color: line.color });

function roadLines(road: Road, spans: [number, number][], y: number): Stripe[] {
  const stripes: Stripe[] = [];
  const lines = lineSpecs(road);
  for (const [from, to] of spans) {
    const centre = slicePolyline(road.points, from, to);
    for (const line of lines) if (!line.dashed) stripes.push(stripeAlong(centre, line, y));
    for (let start = from + (DASH_PERIOD - DASH_LENGTH) / 2; start + DASH_LENGTH <= to; start += DASH_PERIOD) {
      const dash = slicePolyline(road.points, start, start + DASH_LENGTH);
      for (const line of lines) if (line.dashed) stripes.push(stripeAlong(dash, line, y));
    }
  }
  return stripes;
}

function bendLines(bend: Bend, y: number): Stripe[] {
  const [entering, leaving] = bend.arms;
  if (entering.road.width !== leaving.road.width || lanesAlong(entering, true) !== lanesAlong(leaving, false)) return [];
  const endOf = (arm: NodeArm): Vec2 => {
    const length = polylineLength(arm.road.points);
    const at = Math.min(Math.max(arm.at + arm.sign * TRANSITION_SETBACK, 0), length);
    return slicePolyline(arm.road.points, at, at)[0]!;
  };
  const p0 = endOf(entering);
  const p2 = endOf(leaving);
  const curve = Array.from({ length: BEND_STEPS + 1 }, (_, i) => {
    const t = i / BEND_STEPS;
    const [a, b, c] = [(1 - t) ** 2, 2 * (1 - t) * t, t * t];
    return { x: a * p0.x + b * bend.node.x + c * p2.x, z: a * p0.z + b * bend.node.z + c * p2.z };
  });
  const mirror = entering.sign > 0 ? -1 : 1;
  return lineSpecs(entering.road)
    .filter((line) => !line.dashed)
    .map((line) => stripeAlong(curve, { ...line, offset: line.offset * mirror }, y));
}

function stopBar(stop: StopLine, forward: boolean, y: number): Stripe {
  const { road, end, direction } = stop;
  const { forward: forwardLanes, backward: backwardLanes, laneWidth } = laneLayout(road);
  const right = { x: -direction.z, z: direction.x };
  const half = road.width / 2;
  const shift = STOP_BAR_CLEARANCE + STOP_BAR_WIDTH / 2;
  const centre = { x: end.x - right.x * laneOffsetOf(road) + direction.x * shift, z: end.z - right.z * laneOffsetOf(road) + direction.z * shift };
  const from = road.oneway ? EDGE_INSET - half : half - (forward ? forwardLanes : backwardLanes) * laneWidth + DOUBLE_LINE_GAP / 2 + LINE_WIDTH;
  const to = half - EDGE_INSET;
  const across = (lateral: number): Vec2 => ({ x: centre.x + right.x * lateral, z: centre.z + right.z * lateral });
  return { points: [across(from), across(to)], width: STOP_BAR_WIDTH, y, color: cityPalette.paintWhite };
}

function crosswalk(a: Vec2, b: Vec2, y: number): Stripe[] {
  const across = unit(a, b);
  const along = { x: -across.z, z: across.x };
  const centre = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const half = Math.hypot(b.x - a.x, b.z - a.z) / 2 - SIDEWALK_WIDTH / 2 - CROSSWALK_KERB_INSET;
  if (half < CROSSWALK_BAR_WIDTH) return [];
  const at = (u: number, v: number): Vec2 => ({ x: centre.x + across.x * u + along.x * v, z: centre.z + across.z * u + along.z * v });
  const paint = (points: Vec2[], width: number): Stripe => ({ points, width, y, color: cityPalette.paintWhite });
  const edge = CROSSWALK_DEPTH / 2 - CROSSWALK_EDGE_WIDTH / 2;
  const bar = CROSSWALK_DEPTH / 2 - CROSSWALK_EDGE_WIDTH;
  const bars = Math.floor((2 * half - CROSSWALK_BAR_WIDTH) / CROSSWALK_BAR_PERIOD) + 1;
  const first = (-(bars - 1) * CROSSWALK_BAR_PERIOD) / 2;
  return [
    paint([at(-half, edge), at(half, edge)], CROSSWALK_EDGE_WIDTH),
    paint([at(-half, -edge), at(half, -edge)], CROSSWALK_EDGE_WIDTH),
    ...Array.from({ length: bars }, (_, i) => paint([at(first + i * CROSSWALK_BAR_PERIOD, -bar), at(first + i * CROSSWALK_BAR_PERIOD, bar)], CROSSWALK_BAR_WIDTH)),
  ];
}

export function roadMarkings(roads: Road[], junctions: JunctionLayout, walkways: WalkwayGraphData, traffic: TrafficBuild, roadY: (road: Road) => number): Stripe[] {
  const marked = roads.filter((road) => road.drivable && isTrafficKind(road.kind));
  const layout = new Map(marked.map((road) => [road, { at: cumulative(road.points), cuts: [] as [number, number][] }]));
  const nearestRoad = (p: Vec2): { road: Road; along: number; distance: number } | null => {
    let nearest: { road: Road; along: number; distance: number } | null = null;
    for (const road of marked) {
      const hit = project(road.points, layout.get(road)!.at, p);
      if (hit.distance < road.width / 2 && (!nearest || hit.distance < nearest.distance)) nearest = { road, ...hit };
    }
    return nearest;
  };
  const stripes: Stripe[] = [];
  const stopZones = new Map<Road, [number, number][]>();
  for (const stop of traffic.stopLines) {
    const { road, end, direction } = stop;
    const own = layout.get(road);
    if (!own) continue;
    const { along } = project(road.points, own.at, end);
    const tangent = slicePolyline(road.points, Math.max(0, along - 0.5), along + 0.5);
    const towardNode: 1 | -1 = dot(direction, unit(tangent[0]!, tangent.at(-1)!)) > 0 ? 1 : -1;
    stripes.push(stopBar(stop, towardNode > 0, roadY(road) + MARKING_LIFT));
    const zone = [along - towardNode * STOPPED_CAR_LENGTH, along + towardNode * (STOP_BAR_CLEARANCE + STOP_BAR_WIDTH)];
    stopZones.set(road, [...(stopZones.get(road) ?? []), [Math.min(...zone), Math.max(...zone)]]);
    const barEdge = along + towardNode * (STOP_BAR_CLEARANCE - STOP_BAR_LINE_GAP);
    const node = (junctions.arms.get(road) ?? [])
      .filter((arm) => !arm.bend && arm.sign === -towardNode && (arm.at - barEdge) * towardNode >= 0)
      .reduce((best, arm) => Math.min(best, Math.abs(arm.at - barEdge)), Infinity);
    if (node !== Infinity) own.cuts.push(armSpan({ at: barEdge, sign: towardNode }, node));
  }
  for (const edge of walkways.edges) {
    if (!edge.crossing || edge.crossing.junction < 0) continue;
    const [ax, az] = edge.points[0]!;
    const [bx, bz] = edge.points.at(-1)!;
    const nearest = nearestRoad({ x: (ax + bx) / 2, z: (az + bz) / 2 });
    if (!nearest) continue;
    const [from, to] = [nearest.along - CROSSWALK_DEPTH / 2, nearest.along + CROSSWALK_DEPTH / 2];
    if ((stopZones.get(nearest.road) ?? []).some(([start, end]) => start < to && end > from)) continue;
    stripes.push(...crosswalk({ x: ax, z: az }, { x: bx, z: bz }, roadY(nearest.road) + MARKING_LIFT));
    layout.get(nearest.road)!.cuts.push([from - LINE_GAP, to + LINE_GAP]);
  }
  for (const road of marked) {
    for (const arm of junctions.arms.get(road) ?? []) if (!arm.bend) layout.get(road)!.cuts.push(armSpan(arm, arm.stop));
  }
  const crossesCut = (arm: NodeArm, length: number): boolean => {
    const [from, to] = armSpan(arm, length);
    return layout.get(arm.road)!.cuts.some(([start, end]) => start < to && end > from);
  };
  const clearBends = junctions.bends.filter((bend) => !bend.arms.some((arm) => crossesCut(arm, TRANSITION_SETBACK)));
  for (const bend of junctions.bends) {
    for (const arm of bend.arms) layout.get(arm.road)!.cuts.push(armSpan(arm, TRANSITION_SETBACK));
  }
  for (const bend of clearBends) {
    const [first, second] = bend.arms;
    stripes.push(...bendLines(bend, Math.max(roadY(first.road), roadY(second.road)) + MARKING_LIFT));
  }
  for (const road of marked) {
    const { cuts } = layout.get(road)!;
    stripes.push(...roadLines(road, openSpans(polylineLength(road.points), cuts, MIN_LINE_LENGTH), roadY(road) + MARKING_LIFT));
  }
  return stripes;
}
