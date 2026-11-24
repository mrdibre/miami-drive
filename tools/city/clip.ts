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
