const CELL_SIZE = 50;
const CELL_KEY_OFFSET = 32768;
const CELL_KEY_STRIDE = 65536;
const WALKWAYS_URL = `${import.meta.env.BASE_URL}city/walkways.json`;

export interface WalkwayCrossing {
  junction: number;
  group: 0 | 1;
}

export interface WalkwayGraphData {
  nodes: [number, number][];
  edges: {
    a: number;
    b: number;
    points: [number, number][];
    y: number;
    crossing: WalkwayCrossing | null;
  }[];
}

export interface WalkwayEdge {
  a: number;
  b: number;
  xs: Float32Array;
  zs: Float32Array;
  distances: Float32Array;
  length: number;
  y: number;
  crossing: WalkwayCrossing | null;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface WalkPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface WalkwaySpot {
  edge: number;
  distance: number;
  x: number;
  y: number;
  z: number;
}

export interface WalkwayGraph {
  edges: WalkwayEdge[];
  edgesAt(node: number, visit: (edge: number) => void): void;
  sample(edge: number, distance: number, out: WalkPose): WalkPose;
  edgesNear(x: number, z: number, radius: number, visit: (edge: number) => void): void;
  nearest(x: number, z: number, radius: number, accept: (edge: number, x: number, z: number) => boolean, out: WalkwaySpot): boolean;
}

export const isSidewalk = (edge: WalkwayEdge) => edge.crossing === null;

const cellOf = (value: number) => Math.floor(value / CELL_SIZE);
const cellKey = (cx: number, cz: number) => (cx + CELL_KEY_OFFSET) * CELL_KEY_STRIDE + cz + CELL_KEY_OFFSET;

function toEdge(raw: WalkwayGraphData['edges'][number]): WalkwayEdge {
  const count = raw.points.length;
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  const distances = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const [x, z] = raw.points[i]!;
    xs[i] = x;
    zs[i] = z;
    if (i > 0) distances[i] = distances[i - 1]! + Math.hypot(x - xs[i - 1]!, z - zs[i - 1]!);
  }
  return {
    a: raw.a,
    b: raw.b,
    xs,
    zs,
    distances,
    length: distances[count - 1]!,
    y: raw.y,
    crossing: raw.crossing,
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  };
}

function pieceAt(distances: Float32Array, distance: number): number {
  let low = 0;
  let high = distances.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (distances[mid]! <= distance) low = mid;
    else high = mid - 1;
  }
  return low;
}

function indexIncidence(nodeCount: number, edges: readonly WalkwayEdge[]): { starts: Int32Array; list: Int32Array } {
  const starts = new Int32Array(nodeCount + 1);
  for (const edge of edges) {
    starts[edge.a + 1]!++;
    if (edge.b !== edge.a) starts[edge.b + 1]!++;
  }
  for (let i = 0; i < nodeCount; i++) starts[i + 1]! += starts[i]!;
  const list = new Int32Array(starts[nodeCount]!);
  const fill = starts.slice(0, nodeCount);
  edges.forEach((edge, index) => {
    list[fill[edge.a]!++] = index;
    if (edge.b !== edge.a) list[fill[edge.b]!++] = index;
  });
  return { starts, list };
}

export function createWalkwayGraph(data: WalkwayGraphData): WalkwayGraph {
  const edges = data.edges.map(toEdge);
  const { starts, list } = indexIncidence(data.nodes.length, edges);
  const cells = new Map<number, number[]>();
  edges.forEach((edge, index) => {
    for (let i = 0; i < edge.xs.length - 1; i++) {
      const [ax, az, bx, bz] = [edge.xs[i]!, edge.zs[i]!, edge.xs[i + 1]!, edge.zs[i + 1]!];
      for (let cx = cellOf(Math.min(ax, bx)); cx <= cellOf(Math.max(ax, bx)); cx++) {
        for (let cz = cellOf(Math.min(az, bz)); cz <= cellOf(Math.max(az, bz)); cz++) {
          const bucket = cells.get(cellKey(cx, cz)) ?? [];
          if (bucket.at(-1) !== index) bucket.push(index);
          cells.set(cellKey(cx, cz), bucket);
        }
      }
    }
  });
  const visitedAt = new Uint32Array(edges.length);
  let query = 0;

  function edgesNear(x: number, z: number, radius: number, visit: (edge: number) => void): void {
    query++;
    for (let cx = cellOf(x - radius); cx <= cellOf(x + radius); cx++) {
      for (let cz = cellOf(z - radius); cz <= cellOf(z + radius); cz++) {
        const bucket = cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const index of bucket) {
          if (visitedAt[index] === query) continue;
          visitedAt[index] = query;
          const edge = edges[index]!;
          const gapX = Math.max(edge.minX - x, 0, x - edge.maxX);
          const gapZ = Math.max(edge.minZ - z, 0, z - edge.maxZ);
          if (gapX * gapX + gapZ * gapZ <= radius * radius) visit(index);
        }
      }
    }
  }

  let fromX = 0;
  let fromZ = 0;
  let bestSquared = 0;
  let accepts: (edge: number, x: number, z: number) => boolean = () => true;
  let found: WalkwaySpot = { edge: -1, distance: 0, x: 0, y: 0, z: 0 };
  const measureEdge = (index: number) => {
    const edge = edges[index]!;
    for (let i = 0; i < edge.xs.length - 1; i++) {
      const ax = edge.xs[i]!;
      const az = edge.zs[i]!;
      const dx = edge.xs[i + 1]! - ax;
      const dz = edge.zs[i + 1]! - az;
      const lengthSquared = dx * dx + dz * dz;
      const t = lengthSquared === 0 ? 0 : Math.min(Math.max(((fromX - ax) * dx + (fromZ - az) * dz) / lengthSquared, 0), 1);
      const x = ax + dx * t;
      const z = az + dz * t;
      const squared = (x - fromX) ** 2 + (z - fromZ) ** 2;
      if (squared >= bestSquared || !accepts(index, x, z)) continue;
      bestSquared = squared;
      found.edge = index;
      found.distance = edge.distances[i]! + (edge.distances[i + 1]! - edge.distances[i]!) * t;
      found.x = x;
      found.y = edge.y;
      found.z = z;
    }
  };

  return {
    edges,
    edgesAt(node, visit) {
      for (let i = starts[node]!; i < starts[node + 1]!; i++) visit(list[i]!);
    },
    sample(index, distance, out) {
      const edge = edges[index]!;
      const clamped = Math.min(Math.max(distance, 0), edge.length);
      const i = pieceAt(edge.distances, clamped);
      const dx = edge.xs[i + 1]! - edge.xs[i]!;
      const dz = edge.zs[i + 1]! - edge.zs[i]!;
      const span = edge.distances[i + 1]! - edge.distances[i]!;
      const t = span > 0 ? (clamped - edge.distances[i]!) / span : 0;
      out.x = edge.xs[i]! + dx * t;
      out.y = edge.y;
      out.z = edge.zs[i]! + dz * t;
      out.yaw = Math.atan2(-dx, -dz);
      return out;
    },
    edgesNear,
    nearest(x, z, radius, accept, out) {
      fromX = x;
      fromZ = z;
      bestSquared = radius * radius;
      accepts = accept;
      found = out;
      out.edge = -1;
      edgesNear(x, z, radius, measureEdge);
      return out.edge >= 0;
    },
  };
}

export async function loadWalkwayGraphData(): Promise<WalkwayGraphData> {
  const response = await fetch(WALKWAYS_URL);
  if (!response.ok) throw new Error(`${WALKWAYS_URL}: HTTP ${response.status}`);
  return (await response.json()) as WalkwayGraphData;
}
