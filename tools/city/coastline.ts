import { signedArea } from './projection.ts';
import type { Rect, Ring, Vec2 } from './types.ts';

const ENDPOINT_TOLERANCE = 0.01;
const INSIDE_EPSILON = 1e-6;
const SLIVER_AREA = 1e-6;

interface Piece {
  points: Vec2[];
  entry: number;
  exit: number;
}

function samePoint(a: Vec2, b: Vec2): boolean {
  return Math.hypot(a.x - b.x, a.z - b.z) <= ENDPOINT_TOLERANCE;
}

function isClosed(chain: Vec2[]): boolean {
  return chain.length >= 4 && samePoint(chain[0]!, chain[chain.length - 1]!);
}

function stitch(coastlines: Vec2[][]): Vec2[][] {
  const chains = coastlines.filter((way) => way.length >= 2).map((way) => [...way]);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < chains.length && !merged; i++) {
      if (isClosed(chains[i]!)) continue;
      for (let j = 0; j < chains.length; j++) {
        if (i === j || isClosed(chains[j]!)) continue;
        if (!samePoint(chains[i]![chains[i]!.length - 1]!, chains[j]![0]!)) continue;
        chains[i] = chains[i]!.concat(chains[j]!.slice(1));
        chains.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return chains;
}

function strictlyInside(p: Vec2, rect: Rect): boolean {
  return (
    p.x > rect.minX + INSIDE_EPSILON &&
    p.x < rect.maxX - INSIDE_EPSILON &&
    p.z > rect.minZ + INSIDE_EPSILON &&
    p.z < rect.maxZ - INSIDE_EPSILON
  );
}

function outside(p: Vec2, rect: Rect): boolean {
  return p.x < rect.minX || p.x > rect.maxX || p.z < rect.minZ || p.z > rect.maxZ;
}

function clipSegment(a: Vec2, b: Vec2, rect: Rect): [number, number] | null {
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

function gapError(p: Vec2): Error {
  return new Error(`Coastline gap near (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
}

function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

function clipChain(chain: Vec2[], rect: Rect): Vec2[][] {
  const pieces: Vec2[][] = [];
  let current: Vec2[] | null = null;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i]!;
    const b = chain[i + 1]!;
    const range = clipSegment(a, b, rect);
    if (!range) continue;
    const [t0, t1] = range;
    if (current === null) {
      if (t0 === 0 && strictlyInside(a, rect)) throw gapError(a);
      current = [lerp(a, b, t0)];
    }
    const end = lerp(a, b, t1);
    if (!samePoint(current[current.length - 1]!, end)) current.push(end);
    if (t1 < 1) {
      pieces.push(current);
      current = null;
    }
  }
  if (current !== null) {
    const last = current[current.length - 1]!;
    if (strictlyInside(last, rect)) throw gapError(last);
    pieces.push(current);
  }
  return pieces.filter((piece) => piece.length >= 2);
}

function perimeter(rect: Rect): { width: number; height: number; total: number } {
  const width = rect.maxX - rect.minX;
  const height = rect.maxZ - rect.minZ;
  return { width, height, total: 2 * (width + height) };
}

function boundaryPosition(p: Vec2, rect: Rect): number {
  const { width, height } = perimeter(rect);
  const n = -p.z;
  const nMin = -rect.maxZ;
  const nMax = -rect.minZ;
  const candidates = [
    { distance: Math.abs(n - nMin), s: p.x - rect.minX },
    { distance: Math.abs(p.x - rect.maxX), s: width + (n - nMin) },
    { distance: Math.abs(n - nMax), s: width + height + (rect.maxX - p.x) },
    { distance: Math.abs(p.x - rect.minX), s: 2 * width + height + (nMax - n) },
  ];
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0]!.s;
}

function rectRing(rect: Rect): Ring {
  return [
    { x: rect.minX, z: rect.maxZ },
    { x: rect.maxX, z: rect.maxZ },
    { x: rect.maxX, z: rect.minZ },
    { x: rect.minX, z: rect.minZ },
  ];
}

function traceLandRings(pieces: Piece[], rect: Rect): Ring[] {
  const { width, height, total } = perimeter(rect);
  const corners = rectRing(rect).map((point, k) => ({ point, s: [0, width, width + height, 2 * width + height][k]! }));
  const forward = (from: number, to: number): number => (((to - from) % total) + total) % total;
  const used = new Set<Piece>();
  const rings: Ring[] = [];
  let slivers = 0;
  for (const start of pieces) {
    if (used.has(start)) continue;
    const ring: Ring = [];
    let current = start;
    for (;;) {
      used.add(current);
      ring.push(...current.points);
      let next = pieces[0]!;
      for (const candidate of pieces) {
        if (forward(current.exit, candidate.entry) < forward(current.exit, next.entry)) next = candidate;
      }
      const gap = forward(current.exit, next.entry);
      const exit = current.exit;
      const walked = corners
        .map((corner) => ({ point: corner.point, d: forward(exit, corner.s) }))
        .filter((corner) => corner.d > 0 && corner.d < gap)
        .sort((a, b) => a.d - b.d);
      ring.push(...walked.map((corner) => corner.point));
      if (next === start) break;
      if (used.has(next)) throw new Error('Coastline pieces do not close into land rings');
      current = next;
    }
    const area = ring.length >= 3 ? signedArea(ring) : 0;
    if (Math.abs(area) <= SLIVER_AREA) slivers++;
    else if (area < 0) {
      const p = ring[0]!;
      throw new Error(`Coastline direction inconsistent near (${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
    } else rings.push(ring);
  }
  if (slivers > 0) console.warn(`Skipped ${slivers} degenerate coastline sliver ring(s)`);
  return rings;
}

export function buildLandPolygons(coastlines: Vec2[][], bounds: Rect): Ring[] {
  const islands: Ring[] = [];
  const pieces: Piece[] = [];
  for (const chain of stitch(coastlines)) {
    let open = chain;
    if (isClosed(chain)) {
      const ring = chain.slice(0, -1);
      const firstOutside = ring.findIndex((p) => outside(p, bounds));
      if (firstOutside === -1) {
        if (signedArea(ring) > 0) islands.push(ring);
        continue;
      }
      open = [...ring.slice(firstOutside), ...ring.slice(0, firstOutside), ring[firstOutside]!];
    }
    for (const points of clipChain(open, bounds)) {
      pieces.push({
        points,
        entry: boundaryPosition(points[0]!, bounds),
        exit: boundaryPosition(points[points.length - 1]!, bounds),
      });
    }
  }
  if (pieces.length === 0 && islands.length === 0) return [rectRing(bounds)];
  return [...traceLandRings(pieces, bounds), ...islands];
}
