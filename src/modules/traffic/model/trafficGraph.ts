import { CityLoadError } from '../../city';

const CELL_SIZE = 50;
const CELL_KEY_OFFSET = 32768;
const CELL_KEY_STRIDE = 65536;
const TRAFFIC_URL = `${import.meta.env.BASE_URL}city/traffic.json`;

export type TrafficKind = 'major' | 'secondary' | 'local';

export interface TrafficGraphData {
  junctions: { x: number; z: number; signal: boolean }[];
  segments: {
    points: [number, number][];
    kind: TrafficKind;
    next: number[];
    junction: number;
    endJunction: number;
    group: 0 | 1;
  }[];
}

export interface TrafficSegment {
  xs: Float32Array;
  zs: Float32Array;
  distances: Float32Array;
  length: number;
  kind: TrafficKind;
  next: readonly number[];
  junction: number;
  endJunction: number;
  group: 0 | 1;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface LanePose {
  x: number;
  z: number;
  yaw: number;
}

export interface TrafficGraph {
  junctions: TrafficGraphData['junctions'];
  segments: TrafficSegment[];
  sample(segment: number, distance: number, out: LanePose): LanePose;
  segmentsNear(x: number, z: number, radius: number, visit: (segment: number) => void): void;
}

const cellOf = (value: number) => Math.floor(value / CELL_SIZE);
const cellKey = (cx: number, cz: number) => (cx + CELL_KEY_OFFSET) * CELL_KEY_STRIDE + cz + CELL_KEY_OFFSET;

function toSegment(raw: TrafficGraphData['segments'][number]): TrafficSegment {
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
    xs,
    zs,
    distances,
    length: distances[count - 1]!,
    kind: raw.kind,
    next: raw.next,
    junction: raw.junction,
    endJunction: raw.endJunction,
    group: raw.group,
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

export function createTrafficGraph(data: TrafficGraphData): TrafficGraph {
  const segments = data.segments.map(toSegment);
  const cells = new Map<number, number[]>();
  segments.forEach((segment, index) => {
    for (let i = 0; i < segment.xs.length - 1; i++) {
      const [ax, az, bx, bz] = [segment.xs[i]!, segment.zs[i]!, segment.xs[i + 1]!, segment.zs[i + 1]!];
      for (let cx = cellOf(Math.min(ax, bx)); cx <= cellOf(Math.max(ax, bx)); cx++) {
        for (let cz = cellOf(Math.min(az, bz)); cz <= cellOf(Math.max(az, bz)); cz++) {
          const bucket = cells.get(cellKey(cx, cz)) ?? [];
          if (bucket.at(-1) !== index) bucket.push(index);
          cells.set(cellKey(cx, cz), bucket);
        }
      }
    }
  });
  const visitedAt = new Uint32Array(segments.length);
  let query = 0;

  return {
    junctions: data.junctions,
    segments,
    sample(index, distance, out) {
      const segment = segments[index]!;
      const clamped = Math.min(Math.max(distance, 0), segment.length);
      const i = pieceAt(segment.distances, clamped);
      const dx = segment.xs[i + 1]! - segment.xs[i]!;
      const dz = segment.zs[i + 1]! - segment.zs[i]!;
      const span = segment.distances[i + 1]! - segment.distances[i]!;
      const t = span > 0 ? (clamped - segment.distances[i]!) / span : 0;
      out.x = segment.xs[i]! + dx * t;
      out.z = segment.zs[i]! + dz * t;
      out.yaw = Math.atan2(-dx, -dz);
      return out;
    },
    segmentsNear(x, z, radius, visit) {
      query++;
      for (let cx = cellOf(x - radius); cx <= cellOf(x + radius); cx++) {
        for (let cz = cellOf(z - radius); cz <= cellOf(z + radius); cz++) {
          const bucket = cells.get(cellKey(cx, cz));
          if (!bucket) continue;
          for (const index of bucket) {
            if (visitedAt[index] === query) continue;
            visitedAt[index] = query;
            const segment = segments[index]!;
            const gapX = Math.max(segment.minX - x, 0, x - segment.maxX);
            const gapZ = Math.max(segment.minZ - z, 0, z - segment.maxZ);
            if (gapX * gapX + gapZ * gapZ <= radius * radius) visit(index);
          }
        }
      }
    },
  };
}

export async function loadTrafficGraphData(): Promise<TrafficGraphData> {
  try {
    const response = await fetch(TRAFFIC_URL);
    if (!response.ok) throw new Error(`${TRAFFIC_URL}: HTTP ${response.status}`);
    return (await response.json()) as TrafficGraphData;
  } catch (cause) {
    throw new CityLoadError({ cause });
  }
}
