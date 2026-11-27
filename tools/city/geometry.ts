import { ShapeUtils, Vector2 } from 'three';
import type { Building, Ring, Vec2 } from './types.ts';

export type Color = [number, number, number];

export interface MeshData {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

const MITER_LIMIT = 2;
const PARAPET_THICKNESS = 0.2;

export function emptyMesh(): MeshData {
  return { positions: [], normals: [], colors: [], indices: [] };
}

export function appendMesh(target: MeshData, src: MeshData): void {
  const offset = target.positions.length / 3;
  for (const value of src.positions) target.positions.push(value);
  for (const value of src.normals) target.normals.push(value);
  for (const value of src.colors) target.colors.push(value);
  for (const index of src.indices) target.indices.push(index + offset);
}

function pushVertex(mesh: MeshData, x: number, y: number, z: number, normal: [number, number, number], color: Color): number {
  mesh.positions.push(x, y, z);
  mesh.normals.push(...normal);
  mesh.colors.push(...color);
  return mesh.positions.length / 3 - 1;
}

function crossUp(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * -(c.z - a.z) - -(b.z - a.z) * (c.x - a.x);
}

function pushFlatTriangle(mesh: MeshData, a: Vec2, b: Vec2, c: Vec2, y: number, color: Color): void {
  const [p, q, r] = crossUp(a, b, c) >= 0 ? [a, b, c] : [a, c, b];
  const up: [number, number, number] = [0, 1, 0];
  mesh.indices.push(
    pushVertex(mesh, p.x, y, p.z, up, color),
    pushVertex(mesh, q.x, y, q.z, up, color),
    pushVertex(mesh, r.x, y, r.z, up, color),
  );
}

function pushFlatQuad(mesh: MeshData, a: Vec2, b: Vec2, c: Vec2, d: Vec2, y: number, color: Color): void {
  const up: [number, number, number] = [0, 1, 0];
  const [ia, ib, ic, id] = [a, b, c, d].map((p) => pushVertex(mesh, p.x, y, p.z, up, color)) as [number, number, number, number];
  mesh.indices.push(...(crossUp(a, b, c) >= 0 ? [ia, ib, ic] : [ia, ic, ib]), ...(crossUp(a, c, d) >= 0 ? [ia, ic, id] : [ia, id, ic]));
}

export function pushWall(mesh: MeshData, a: Vec2, b: Vec2, bottom: number, top: number, color: Color): void {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  if (length === 0) return;
  const normal: [number, number, number] = [-dz / length, 0, dx / length];
  const a0 = pushVertex(mesh, a.x, bottom, a.z, normal, color);
  const b0 = pushVertex(mesh, b.x, bottom, b.z, normal, color);
  const b1 = pushVertex(mesh, b.x, top, b.z, normal, color);
  const a1 = pushVertex(mesh, a.x, top, a.z, normal, color);
  mesh.indices.push(a0, b0, b1, a0, b1, a1);
}

export function flatPolygon(outer: Ring, holes: Ring[], y: number, color: Color): MeshData {
  const mesh = emptyMesh();
  const contour = dedupeRing(outer);
  const cleanHoles = holes.map(dedupeRing);
  const toVector = (p: Vec2): Vector2 => new Vector2(p.x, -p.z);
  const triangles = ShapeUtils.triangulateShape(contour.map(toVector), cleanHoles.map((hole) => hole.map(toVector)));
  const vertices = [contour, ...cleanHoles].flat();
  const up: [number, number, number] = [0, 1, 0];
  for (const p of vertices) pushVertex(mesh, p.x, y, p.z, up, color);
  for (const [i, j, k] of triangles) {
    if (crossUp(vertices[i]!, vertices[j]!, vertices[k]!) >= 0) mesh.indices.push(i, j, k);
    else mesh.indices.push(i, k, j);
  }
  return mesh;
}

export interface BuildingGeometry {
  mesh: MeshData;
  wallU: number[];
  wallLength: number[];
  outerEdge: number[];
}

export function extrudeBuilding(b: Building, wallColor: Color, roofColor: Color, parapet: number): BuildingGeometry {
  const mesh = emptyMesh();
  const wallU: number[] = [];
  const wallLength: number[] = [];
  const outerEdge: number[] = [];
  const vertexCount = (): number => mesh.positions.length / 3;
  const padPlain = (from: number): void => {
    const added = vertexCount() - from;
    wallU.push(...new Array<number>(added).fill(0));
    wallLength.push(...new Array<number>(added).fill(0));
    outerEdge.push(...new Array<number>(added).fill(-1));
  };
  const top = b.height + parapet;
  for (const ring of [b.outer, ...b.holes]) {
    const outer = ring === b.outer;
    for (let i = 0; i < ring.length; i++) {
      const from = ring[i]!;
      const to = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      if (length === 0) continue;
      pushWall(mesh, from, to, 0, top, wallColor);
      wallU.push(0, length, length, 0);
      wallLength.push(length, length, length, length);
      outerEdge.push(...new Array<number>(4).fill(outer ? i : -1));
      const inwardX = ((to.z - from.z) / length) * PARAPET_THICKNESS;
      const inwardZ = (-(to.x - from.x) / length) * PARAPET_THICKNESS;
      const innerFrom = { x: from.x + inwardX, z: from.z + inwardZ };
      const innerTo = { x: to.x + inwardX, z: to.z + inwardZ };
      const plainStart = vertexCount();
      pushWall(mesh, innerTo, innerFrom, b.height, top, wallColor);
      pushFlatQuad(mesh, from, to, innerTo, innerFrom, top, wallColor);
      padPlain(plainStart);
    }
  }
  const roofStart = vertexCount();
  appendMesh(mesh, flatPolygon(b.outer, b.holes, b.height, roofColor));
  padPlain(roofStart);
  return { mesh, wallU, wallLength, outerEdge };
}

function dedupe(points: Vec2[]): Vec2[] {
  return points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z) > 1e-6);
}

function dedupeRing(ring: Ring): Ring {
  const points = dedupe(ring);
  while (points.length > 1 && Math.hypot(points[0]!.x - points.at(-1)!.x, points[0]!.z - points.at(-1)!.z) <= 1e-6) {
    points.pop();
  }
  return points;
}

function leftNormal(a: Vec2, b: Vec2): Vec2 {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  return { x: (b.z - a.z) / length, z: -(b.x - a.x) / length };
}

function offsetPoint(p: Vec2, normal: Vec2, distance: number): Vec2 {
  return { x: p.x + normal.x * distance, z: p.z + normal.z * distance };
}

function miterNormal(n1: Vec2, n2: Vec2): { direction: Vec2; scale: number } {
  const sx = n1.x + n2.x;
  const sz = n1.z + n2.z;
  const length = Math.hypot(sx, sz);
  if (length < 1e-9) return { direction: n1, scale: Infinity };
  const direction = { x: sx / length, z: sz / length };
  return { direction, scale: 1 / (direction.x * n1.x + direction.z * n1.z) };
}

function turnsLeft(a: Vec2, b: Vec2, c: Vec2): boolean {
  return crossUp(a, b, c) > 0;
}

export function ribbon(points: Vec2[], width: number, y: number, color: Color): MeshData {
  const mesh = emptyMesh();
  const path = dedupe(points);
  if (path.length < 2) return mesh;
  const half = width / 2;
  const normals = path.slice(1).map((p, i) => leftNormal(path[i]!, p));
  const starts: { left: Vec2; right: Vec2 }[] = [];
  const ends: { left: Vec2; right: Vec2 }[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    const before = normals[i - 1];
    const after = normals[i];
    if (!before || !after) {
      const n = (before ?? after)!;
      const edge = { left: offsetPoint(p, n, half), right: offsetPoint(p, n, -half) };
      starts.push(edge);
      ends.push(edge);
      continue;
    }
    const miter = miterNormal(before, after);
    if (miter.scale <= MITER_LIMIT) {
      const edge = { left: offsetPoint(p, miter.direction, half * miter.scale), right: offsetPoint(p, miter.direction, -half * miter.scale) };
      starts.push(edge);
      ends.push(edge);
      continue;
    }
    ends.push({ left: offsetPoint(p, before, half), right: offsetPoint(p, before, -half) });
    starts.push({ left: offsetPoint(p, after, half), right: offsetPoint(p, after, -half) });
    const outer = turnsLeft(path[i - 1]!, p, path[i + 1]!) ? -half : half;
    pushFlatTriangle(mesh, p, offsetPoint(p, before, outer), offsetPoint(p, after, outer), y, color);
  }
  for (let i = 0; i < path.length - 1; i++) {
    const from = starts[i]!;
    const to = ends[i + 1]!;
    pushFlatQuad(mesh, from.left, from.right, to.right, to.left, y, color);
  }
  return mesh;
}

function offsetPolyline(path: Vec2[], distance: number): Vec2[] {
  const normals = path.slice(1).map((p, i) => leftNormal(path[i]!, p));
  return path.map((p, i) => {
    const before = normals[i - 1];
    const after = normals[i];
    if (!before || !after) return offsetPoint(p, (before ?? after)!, distance);
    const miter = miterNormal(before, after);
    return offsetPoint(p, miter.direction, distance * Math.min(miter.scale, MITER_LIMIT));
  });
}

export function offsetPath(points: Vec2[], distance: number): Vec2[] {
  return offsetPolyline(dedupe(points), distance);
}

export function curbedStrip(
  points: Vec2[],
  innerOffset: number,
  width: number,
  height: number,
  color: Color,
  side: 1 | -1,
): MeshData {
  const mesh = emptyMesh();
  const path = dedupe(points);
  if (path.length < 2) return mesh;
  const inner = offsetPolyline(path, side * innerOffset);
  const outer = offsetPolyline(path, side * (innerOffset + width));
  for (let i = 0; i < path.length - 1; i++) {
    pushFlatQuad(mesh, inner[i]!, outer[i]!, outer[i + 1]!, inner[i + 1]!, height, color);
    if (side === 1) pushWall(mesh, inner[i]!, inner[i + 1]!, 0, height, color);
    else pushWall(mesh, inner[i + 1]!, inner[i]!, 0, height, color);
  }
  return mesh;
}
