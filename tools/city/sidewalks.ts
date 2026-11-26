import { pointKey, polylineLength, slicePolyline } from './polyline.ts';
import type { Road, Vec2 } from './types.ts';

export const SIDEWALK_WIDTH = 2;
export const CURB_HEIGHT = 0.12;
const JUNCTION_CLEARANCE = 2.5;
const MIN_SIDEWALK_LENGTH = 1;

export function junctionCuts(roads: Road[]): (road: Road) => [number, number][] {
  const nodes = new Map<string, { arms: number; roads: { id: number; half: number }[] }>();
  for (const road of roads) {
    if (!road.drivable) continue;
    road.points.forEach((p, k) => {
      const key = pointKey(p);
      const node = nodes.get(key) ?? { arms: 0, roads: [] };
      node.arms += k === 0 || k === road.points.length - 1 ? 1 : 2;
      node.roads.push({ id: road.id, half: road.width / 2 });
      nodes.set(key, node);
    });
  }
  return (road) => {
    const cuts: [number, number][] = [];
    let travelled = 0;
    road.points.forEach((p, k) => {
      if (k > 0) travelled += Math.hypot(p.x - road.points[k - 1]!.x, p.z - road.points[k - 1]!.z);
      const node = nodes.get(pointKey(p));
      if (!node || node.arms < 3) return;
      const others = node.roads.filter((other) => other.id !== road.id).map((other) => other.half);
      const cut = Math.max(road.width / 2, ...others) + JUNCTION_CLEARANCE;
      cuts.push([travelled - cut, travelled + cut]);
    });
    return cuts;
  };
}

export function sidewalkSpans(road: Road, cuts: [number, number][]): [number, number][] {
  const length = polylineLength(road.points);
  const spans: [number, number][] = [];
  let from = 0;
  for (const [start, end] of [...cuts].sort((a, b) => a[0] - b[0])) {
    if (start - from >= MIN_SIDEWALK_LENGTH) spans.push([from, start]);
    from = Math.max(from, end);
  }
  if (length - from >= MIN_SIDEWALK_LENGTH) spans.push([from, length]);
  return spans;
}

export function sidewalkPieces(road: Road, cuts: [number, number][]): Vec2[][] {
  return sidewalkSpans(road, cuts).map(([from, to]) => slicePolyline(road.points, from, to));
}
