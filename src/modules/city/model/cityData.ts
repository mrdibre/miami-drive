export interface CityManifest {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  tiles: string[];
  spawn: { x: number; z: number; yaw: number };
  roadNames: string[];
  roadPoints: number[][];
  shore: { minX: number; minZ: number; width: number; height: number; texelMeters: number };
  attribution: string;
}

export interface MeshArrays {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface BuildingMesh extends MeshArrays {
  facade: Float32Array;
  facadeTop: Float32Array;
}

export interface RoadMesh extends MeshArrays {
  wheelTracks: Float32Array;
}

const DETAIL_KINDS = ['awning', 'balcony', 'eyebrow', 'fin'] as const;

export type DetailKind = (typeof DETAIL_KINDS)[number];

export interface DetailPlacement {
  kind: DetailKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
}

export interface CityTile {
  buildings: BuildingMesh;
  roads: RoadMesh;
  markings: MeshArrays;
  sidewalks: MeshArrays;
  ground: MeshArrays;
  skirt: MeshArrays;
  neon: MeshArrays;
  lamps: Float32Array;
  palms: Float32Array;
  hydrants: Float32Array;
  benches: Float32Array;
  details: DetailPlacement[];
}

export interface CityData {
  manifest: CityManifest;
  tiles: Map<string, CityTile>;
  shore: CityManifest['shore'] & { data: Uint8Array };
}

interface RawMesh {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

interface RawTile {
  buildings: RawMesh & { facade: number[]; facadeTop: number[] };
  roads: RawMesh & { wheelTracks: number[] };
  markings: RawMesh;
  sidewalks: RawMesh;
  ground: RawMesh;
  skirt: RawMesh;
  neon: RawMesh;
  lamps: [number, number][];
  palms: [number, number][];
  hydrants: [number, number, number][];
  benches: [number, number, number][];
  details: Record<DetailKind, [number, number, number, number, number][]>;
}

const CITY_URL = `${import.meta.env.BASE_URL}city/`;

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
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
    buildings: {
      ...toMeshArrays(raw.buildings),
      facade: Float32Array.from(raw.buildings.facade),
      facadeTop: Float32Array.from(raw.buildings.facadeTop),
    },
    roads: { ...toMeshArrays(raw.roads), wheelTracks: Float32Array.from(raw.roads.wheelTracks) },
    markings: toMeshArrays(raw.markings),
    sidewalks: toMeshArrays(raw.sidewalks),
    ground: toMeshArrays(raw.ground),
    skirt: toMeshArrays(raw.skirt),
    neon: toMeshArrays(raw.neon),
    lamps: Float32Array.from(raw.lamps.flat()),
    palms: Float32Array.from(raw.palms.flat()),
    hydrants: Float32Array.from(raw.hydrants.flat()),
    benches: Float32Array.from(raw.benches.flat()),
    details: DETAIL_KINDS.flatMap((kind) => raw.details[kind].map(([x, y, z, yaw, width]) => ({ kind, x, y, z, yaw, width }))),
  };
}

export async function loadCity(): Promise<CityData> {
  try {
    const manifest = await fetchJson<CityManifest>(`${CITY_URL}manifest.json`);
    const [entries, shoreData] = await Promise.all([
      Promise.all(manifest.tiles.map(async (key) => [key, toTile(await fetchJson<RawTile>(`${CITY_URL}tiles/${key}.json`))] as const)),
      fetchBytes(`${CITY_URL}shore.bin`),
    ]);
    return { manifest, tiles: new Map(entries), shore: { ...manifest.shore, data: shoreData } };
  } catch (cause) {
    throw new CityLoadError({ cause });
  }
}
