import { signedArea } from './projection.ts';
import type { Rect, Ring, Vec2 } from './types.ts';

type Edge = { inside: (p: Vec2) => boolean; intersect: (a: Vec2, b: Vec2) => Vec2 };

function atX(a: Vec2, b: Vec2, x: number): Vec2 {
  return { x, z: a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x) };
}

function atZ(a: Vec2, b: Vec2, z: number): Vec2 {
  return { x: a.x + ((b.x - a.x) * (z - a.z)) / (b.z - a.z), z };
}

function rectEdges(rect: Rect): Edge[] {
  return [
    { inside: (p) => p.x >= rect.minX, intersect: (a, b) => atX(a, b, rect.minX) },
    { inside: (p) => p.x <= rect.maxX, intersect: (a, b) => atX(a, b, rect.maxX) },
    { inside: (p) => p.z >= rect.minZ, intersect: (a, b) => atZ(a, b, rect.minZ) },
    { inside: (p) => p.z <= rect.maxZ, intersect: (a, b) => atZ(a, b, rect.maxZ) },
  ];
}

export function clipPolygonToRect(ring: Ring, rect: Rect): Ring | null {
  let output = ring;
  for (const edge of rectEdges(rect)) {
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i++) {
      const current = input[i]!;
      const previous = input[(i + input.length - 1) % input.length]!;
      if (edge.inside(current)) {
        if (!edge.inside(previous)) output.push(edge.intersect(previous, current));
        output.push(current);
      } else if (edge.inside(previous)) {
        output.push(edge.intersect(previous, current));
      }
    }
    if (output.length === 0) return null;
  }
  return output.length >= 3 && Math.abs(signedArea(output)) > 1e-9 ? output : null;
}

export function clipSegment(a: Vec2, b: Vec2, rect: Rect): [number, number] | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const p = [-dx, dx, -dz, dz];
  const q = [a.x - rect.minX, rect.maxX - a.x, a.z - rect.minZ, rect.maxZ - a.z];
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 4; k++) {
    if (p[k] === 0) {
      if (q[k]! < 0) return null;
      continue;
    }
    const t = q[k]! / p[k]!;
    if (p[k]! < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

export function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

export function clipPolylineToRect(points: Vec2[], rect: Rect): Vec2[][] {
  const pieces: Vec2[][] = [];
  let current: Vec2[] | null = null;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const range = clipSegment(a, b, rect);
    if (!range) {
      current = null;
      continue;
    }
    const [t0, t1] = range;
    if (current === null || t0 > 0) {
      current = [lerp(a, b, t0)];
      pieces.push(current);
    }
    current.push(lerp(a, b, t1));
    if (t1 < 1) current = null;
  }
  return pieces.filter((piece) => piece.length >= 2);
}
