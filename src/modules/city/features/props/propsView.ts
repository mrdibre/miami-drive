import { Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { ModelPart, PropKind } from '../../model/sceneryModels';
import { propsConfig } from './config';

const UP = new Vector3(0, 1, 0);
const TRASHCAN_SALT = 0x2545f491;

function unitHash(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 100) ^ TRASHCAN_SALT, 0x85ebca6b) ^ Math.imul(Math.round(z * 100), 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function createInstances(parts: readonly ModelPart[], placements: Float32Array, groundY: number): InstancedMesh[] {
  const count = placements.length / 3;
  const meshes = parts.map(({ geometry, material }) => new InstancedMesh(geometry, material, count));
  const [first] = meshes;
  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const unit = new Vector3(1, 1, 1);
  for (let i = 0; i < placements.length; i += 3) {
    position.set(placements[i]!, groundY, placements[i + 1]!);
    rotation.setFromAxisAngle(UP, placements[i + 2]!);
    first!.setMatrixAt(i / 3, matrix.compose(position, rotation, unit));
  }
  first!.computeBoundingSphere();
  for (const mesh of meshes) {
    mesh.instanceMatrix = first!.instanceMatrix;
    mesh.boundingSphere = first!.boundingSphere;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return meshes;
}

function trashcansBeside(benches: Float32Array): Float32Array {
  const { share, offset } = propsConfig.trashcan;
  const cans: number[] = [];
  for (let i = 0; i < benches.length; i += 3) {
    const x = benches[i]!;
    const z = benches[i + 1]!;
    const yaw = benches[i + 2]!;
    if (unitHash(x, z) >= share) continue;
    cans.push(x + Math.cos(yaw) * offset, z - Math.sin(yaw) * offset, yaw);
  }
  return Float32Array.from(cans);
}

export function createProps(
  placements: { hydrants: Float32Array[]; benches: Float32Array[] },
  models: Record<PropKind, ModelPart[]>,
): { group: Group; setShadows(enabled: boolean): void } {
  const group = new Group();
  const kinds: [PropKind, Float32Array[]][] = [
    ['hydrant', placements.hydrants],
    ['bench', placements.benches],
    ['trashcan', placements.benches.map(trashcansBeside)],
  ];
  for (const [kind, tiles] of kinds) {
    for (const list of tiles) {
      if (list.length === 0) continue;
      for (const mesh of createInstances(models[kind], list, propsConfig[kind].groundY)) group.add(mesh);
    }
  }
  return {
    group,
    setShadows(enabled) {
      for (const mesh of group.children as InstancedMesh[]) mesh.castShadow = enabled;
    },
  };
}
