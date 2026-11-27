import type { Vec2 } from './types.ts';

const STATION_EPSILON = 0.01;

export interface PolylineSample {
  point: Vec2;
  direction: Vec2;
}

export function pointKey(p: Vec2): string {
  return `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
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

export function withStations(points: Vec2[], stations: number[]): Vec2[] {
  const sorted = [...stations].sort((a, b) => a - b);
  const out: Vec2[] = [points[0]!];
  let travelled = 0;
  let next = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    while (next < sorted.length && sorted[next]! < travelled + length) {
      const t = (sorted[next++]! - travelled) / length;
      if (t > STATION_EPSILON && (1 - t) * length > STATION_EPSILON) out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
    out.push(b);
    travelled += length;
  }
  return out;
}

export function openSpans(length: number, cuts: [number, number][], minLength: number): [number, number][] {
  const spans: [number, number][] = [];
  let from = 0;
  for (const [start, end] of [...cuts].sort((a, b) => a[0] - b[0])) {
    if (start - from >= minLength) spans.push([from, start]);
    from = Math.max(from, end);
  }
  if (length - from >= minLength) spans.push([from, length]);
  return spans;
}
