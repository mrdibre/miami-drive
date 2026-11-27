import {
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Quaternion,
  Vector3,
  type Material,
} from 'three/webgpu';
import { CHUNK_SIZE, MAX_TILT, PALM_VARIANTS, ROYAL_SHARE, SCALE_MAX, SCALE_MIN, type PalmSpecies } from './config';
import { createCrownGeometry, createTrunkGeometry } from './palmGeometry';
import { createFrondMaterial, createTrunkMaterial } from './palmMaterial';

const UP = new Vector3(0, 1, 0);
const CROWN_SEED = 7331;

interface Placement {
  matrix: Matrix4;
  x: number;
  z: number;
  seed: number;
}

function positionHash(x: number, z: number, salt: number): number {
  let h = Math.imul(Math.round(x * 100) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(Math.round(z * 100) + salt * 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function variantsOf(species: PalmSpecies): number[] {
  return PALM_VARIANTS.flatMap((variant, index) => (variant.species === species ? [index] : []));
}

function place(x: number, z: number): { variant: number; placement: Placement } {
  const species: PalmSpecies = positionHash(x, z, 1) < ROYAL_SHARE ? 'royal' : 'coconut';
  const candidates = variantsOf(species);
  const variant = candidates[Math.floor(positionHash(x, z, 2) * candidates.length)]!;
  const yaw = new Quaternion().setFromAxisAngle(UP, positionHash(x, z, 3) * Math.PI * 2);
  const tiltAzimuth = positionHash(x, z, 4) * Math.PI * 2;
  const tiltAxis = new Vector3(Math.cos(tiltAzimuth), 0, Math.sin(tiltAzimuth));
  const tilt = new Quaternion().setFromAxisAngle(tiltAxis, positionHash(x, z, 5) * MAX_TILT[species]);
  const scale = MathUtils.lerp(SCALE_MIN, SCALE_MAX, positionHash(x, z, 6));
  const matrix = new Matrix4().compose(new Vector3(x, 0, z), tilt.multiply(yaw), new Vector3(scale, scale, scale));
  return { variant, placement: { matrix, x, z, seed: positionHash(x, z, 7) } };
}

function withInstanceData(base: BufferGeometry, instanceData: InstancedBufferAttribute): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(base.index);
  geometry.setAttribute('palmInstance', instanceData);
  geometry.boundingSphere = base.boundingSphere;
  return geometry;
}

function createInstances(
  placements: Placement[],
  parts: readonly { geometry: BufferGeometry; material: Material }[],
): InstancedMesh[] {
  const instanceData = new InstancedBufferAttribute(new Float32Array(placements.length * 3), 3);
  placements.forEach((placement, i) => instanceData.setXYZ(i, placement.x, placement.z, placement.seed));
  const meshes = parts.map(({ geometry, material }) => new InstancedMesh(withInstanceData(geometry, instanceData), material, placements.length));
  const [first] = meshes;
  placements.forEach((placement, i) => first!.setMatrixAt(i, placement.matrix));
  for (const mesh of meshes) {
    mesh.instanceMatrix = first!.instanceMatrix;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return meshes;
}

export function createPalms(points: Float32Array[]): { group: Group; setShadows(enabled: boolean): void } {
  const group = new Group();
  const casters: InstancedMesh[] = [];
  const materials = {
    coconut: { trunk: createTrunkMaterial('coconut'), frond: createFrondMaterial('coconut') },
    royal: { trunk: createTrunkMaterial('royal'), frond: createFrondMaterial('royal') },
  };
  const parts = PALM_VARIANTS.map((variant, index) => [
    { geometry: createTrunkGeometry(variant), material: materials[variant.species].trunk },
    { geometry: createCrownGeometry(variant, CROWN_SEED + index), material: materials[variant.species].frond },
  ]);
  const buckets = new Map<string, { variant: number; placements: Placement[] }>();
  for (const list of points) {
    for (let i = 0; i < list.length; i += 2) {
      const x = list[i]!;
      const z = list[i + 1]!;
      const { variant, placement } = place(x, z);
      const key = `${variant}:${Math.floor(x / CHUNK_SIZE)}:${Math.floor(z / CHUNK_SIZE)}`;
      const bucket = buckets.get(key);
      if (bucket) bucket.placements.push(placement);
      else buckets.set(key, { variant, placements: [placement] });
    }
  }
  for (const { variant, placements } of buckets.values()) {
    for (const mesh of createInstances(placements, parts[variant]!)) {
      group.add(mesh);
      casters.push(mesh);
    }
  }
  return {
    group,
    setShadows(enabled) {
      for (const mesh of casters) mesh.castShadow = enabled;
    },
  };
}
