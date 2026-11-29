import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import type { ModelPart, PalmModel } from '../../model/sceneryModels';
import { CROWN_RADIUS, MAX_TILT, NEAR_DISTANCE, RESORT_DISTANCE, SCALE_MAX, SCALE_MIN } from './config';
import { createPalmMaterial } from './palmMaterial';

const UP = new Vector3(0, 1, 0);
const LEVELS = ['near', 'far'] as const;
const PARTS = ['trunk', 'leaf'] as const;

interface Placement {
  matrix: Matrix4;
  x: number;
  z: number;
  seed: number;
}

interface LevelMeshes {
  meshes: InstancedMesh[];
  instance: InstancedBufferAttribute;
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

function place(x: number, z: number, variants: number): { variant: number; placement: Placement } {
  const variant = Math.floor(positionHash(x, z, 2) * variants);
  const yaw = new Quaternion().setFromAxisAngle(UP, positionHash(x, z, 3) * Math.PI * 2);
  const tiltAzimuth = positionHash(x, z, 4) * Math.PI * 2;
  const tiltAxis = new Vector3(Math.cos(tiltAzimuth), 0, Math.sin(tiltAzimuth));
  const tilt = new Quaternion().setFromAxisAngle(tiltAxis, positionHash(x, z, 5) * MAX_TILT);
  const scale = MathUtils.lerp(SCALE_MIN, SCALE_MAX, positionHash(x, z, 6));
  const matrix = new Matrix4().compose(new Vector3(x, 0, z), tilt.multiply(yaw), new Vector3(scale, scale, scale));
  return { variant, placement: { matrix, x, z, seed: positionHash(x, z, 7) } };
}

// Per-vertex wind weights: bend grows with height, flutter with reach from the trunk, and the phase spreads fronds apart.
function withWind(source: BufferGeometry, leaf: boolean, height: number, instance: InstancedBufferAttribute): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(source.index);
  const position = source.getAttribute('position');
  const wind = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const rise = Math.max(0, y / height);
    wind[i * 3] = rise * rise;
    wind[i * 3 + 1] = leaf ? Math.min(1, Math.hypot(x, z) / CROWN_RADIUS) : 0;
    wind[i * 3 + 2] = positionHash(x, z, 11);
  }
  geometry.setAttribute('palmWind', new BufferAttribute(wind, 3));
  geometry.setAttribute('palmInstance', instance);
  geometry.computeBoundingSphere();
  return geometry;
}

function heightOf(part: ModelPart): number {
  const position = part.geometry.getAttribute('position');
  let top = 0;
  for (let i = 0; i < position.count; i++) top = Math.max(top, position.getY(i));
  return top;
}

export function createPalms(
  points: Float32Array[],
  models: readonly PalmModel[],
): { group: Group; setShadows(enabled: boolean): void; update(x: number, z: number): void } {
  const group = new Group();
  const materials = new Map<Material, Material>();
  const converted = (part: ModelPart, leaf: boolean) => {
    const existing = materials.get(part.material);
    if (existing) return existing;
    const material = createPalmMaterial(part.material, leaf);
    materials.set(part.material, material);
    return material;
  };

  const byVariant = models.map(() => [] as Placement[]);
  for (const list of points) {
    for (let i = 0; i < list.length; i += 2) {
      const { variant, placement } = place(list[i]!, list[i + 1]!, models.length);
      byVariant[variant]!.push(placement);
    }
  }

  const variants = models.flatMap((model, index) => {
    const placements = byVariant[index]!;
    if (placements.length === 0) return [];
    const height = heightOf(model.leaf.near);
    const levels = Object.fromEntries(
      LEVELS.map((level) => {
        const instance = new InstancedBufferAttribute(new Float32Array(placements.length * 3), 3);
        const meshes = PARTS.map((kind) => {
          const part = model[kind][level];
          const mesh = new InstancedMesh(withWind(part.geometry, kind === 'leaf', height, instance), converted(part, kind === 'leaf'), placements.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          // Instances are re-sorted between the levels as the camera moves, so the geometry's own bounds never cover them.
          mesh.frustumCulled = false;
          mesh.count = 0;
          group.add(mesh);
          return mesh;
        });
        meshes[1]!.instanceMatrix = meshes[0]!.instanceMatrix;
        return [level, { meshes, instance }];
      }),
    ) as Record<(typeof LEVELS)[number], LevelMeshes>;
    return [{ placements, levels }];
  });

  const last = { x: Number.POSITIVE_INFINITY, z: Number.POSITIVE_INFINITY };
  const nearSquared = NEAR_DISTANCE * NEAR_DISTANCE;

  return {
    group,
    setShadows(enabled) {
      for (const mesh of group.children as InstancedMesh[]) mesh.castShadow = enabled;
    },
    update(x, z) {
      if (Math.hypot(x - last.x, z - last.z) < RESORT_DISTANCE) return;
      last.x = x;
      last.z = z;
      for (const { placements, levels } of variants) {
        const counts = { near: 0, far: 0 };
        for (const placement of placements) {
          const dx = placement.x - x;
          const dz = placement.z - z;
          const level = dx * dx + dz * dz < nearSquared ? 'near' : 'far';
          const { meshes, instance } = levels[level];
          const i = counts[level]++;
          meshes[0]!.setMatrixAt(i, placement.matrix);
          instance.setXYZ(i, placement.x, placement.z, placement.seed);
        }
        for (const level of LEVELS) {
          const { meshes, instance } = levels[level];
          for (const mesh of meshes) mesh.count = counts[level];
          meshes[0]!.instanceMatrix.needsUpdate = true;
          instance.needsUpdate = true;
        }
      }
    },
  };
}
