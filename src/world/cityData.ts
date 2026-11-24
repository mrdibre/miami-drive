export interface CityManifest {
  version: number;
  tileSize: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  tiles: { key: string; minX: number; minZ: number }[];
  spawn: { x: number; z: number; yaw: number };
  roadNames: string[];
  roadPoints: number[][];
  attribution: string;
}

export interface MeshArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface CityTile {
  buildings: MeshArrays;
  roads: MeshArrays;
  sidewalks: MeshArrays;
  ground: MeshArrays;
  collider: { positions: Float32Array; indices: Uint32Array };
  lamps: Float32Array;
  palms: Float32Array;
}

export interface CityData {
  manifest: CityManifest;
  tiles: Map<string, CityTile>;
}

interface RawMesh {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

interface RawTile {
  buildings: RawMesh;
  roads: RawMesh;
  sidewalks: RawMesh;
  ground: RawMesh;
  collider: { positions: number[]; indices: number[] };
  lamps: [number, number][];
  palms: [number, number][];
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

export class CityLoadError extends Error {
  constructor(options: { cause: unknown }) {
    super('Falha ao carregar a cidade', options);
  }
}

function srgbToLinear(channel: number): number {
  return channel < 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function toLinearColors(values: number[]): Float32Array {
  const linear = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) linear[i] = srgbToLinear(values[i]!);
  return linear;
}

function toMeshArrays(mesh: RawMesh): MeshArrays {
  return {
    positions: Float32Array.from(mesh.positions),
    normals: Float32Array.from(mesh.normals),
    colors: toLinearColors(mesh.colors),
    indices: Uint32Array.from(mesh.indices),
  };
}

function toTile(raw: RawTile): CityTile {
  return {
    buildings: toMeshArrays(raw.buildings),
    roads: toMeshArrays(raw.roads),
    sidewalks: toMeshArrays(raw.sidewalks),
    ground: toMeshArrays(raw.ground),
    collider: {
      positions: Float32Array.from(raw.collider.positions),
      indices: Uint32Array.from(raw.collider.indices),
    },
    lamps: Float32Array.from(raw.lamps.flat()),
    palms: Float32Array.from(raw.palms.flat()),
  };
}

export async function loadCity(): Promise<CityData> {
  try {
    const manifest = await fetchJson<CityManifest>('/city/manifest.json');
    const entries = await Promise.all(
      manifest.tiles.map(async ({ key }) => [key, toTile(await fetchJson<RawTile>(`/city/tiles/${key}.json`))] as const),
    );
    return { manifest, tiles: new Map(entries) };
  } catch (cause) {
    throw new CityLoadError({ cause });
  }
}
