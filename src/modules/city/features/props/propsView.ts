import { Group, InstancedMesh, Matrix4, MeshStandardNodeMaterial, Quaternion, Vector3, type BufferGeometry } from 'three/webgpu';
import { attribute, float, mix, positionGeometry, vec2, vertexColor } from 'three/tsl';
import { valueNoise } from '../../model/valueNoise';
import { createBenchGeometry } from './benchGeometry';
import { propsConfig } from './config';
import { createHydrantGeometry } from './hydrantGeometry';

const PAINT_NOISE_SCALE = 8;
const GRAIN_ALONG = 1.5;
const GRAIN_ACROSS = 45;

function createPropMaterial(): MeshStandardNodeMaterial {
  const { finish } = propsConfig;
  const surface = attribute('surface', 'vec3');
  const grain = surface.z;
  const along = mix(float(PAINT_NOISE_SCALE), float(GRAIN_ALONG), grain);
  const across = mix(float(PAINT_NOISE_SCALE), float(GRAIN_ACROSS), grain);
  const noise = valueNoise(vec2(positionGeometry.x.mul(along), positionGeometry.y.add(positionGeometry.z).mul(across)));
  const strength = mix(float(finish.paintNoise), float(finish.woodGrain * 2), grain);
  const material = new MeshStandardNodeMaterial();
  material.colorNode = vertexColor().rgb.mul(noise.sub(0.5).mul(strength).add(1));
  material.roughnessNode = surface.x;
  material.metalnessNode = surface.y;
  return material;
}

function createInstances(geometry: BufferGeometry, material: MeshStandardNodeMaterial, placements: Float32Array, groundY: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, placements.length / 3);
  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const unit = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  for (let i = 0; i < placements.length; i += 3) {
    position.set(placements[i]!, groundY, placements[i + 1]!);
    rotation.setFromAxisAngle(up, placements[i + 2]!);
    mesh.setMatrixAt(i / 3, matrix.compose(position, rotation, unit));
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createProps(placements: { hydrants: Float32Array[]; benches: Float32Array[] }): { group: Group; setShadows(enabled: boolean): void } {
  const group = new Group();
  const casters: InstancedMesh[] = [];
  const material = createPropMaterial();
  const kinds = [
    [createHydrantGeometry, placements.hydrants, propsConfig.hydrant.groundY],
    [createBenchGeometry, placements.benches, propsConfig.bench.groundY],
  ] as const;
  for (const [createGeometry, tiles, groundY] of kinds) {
    if (tiles.every((list) => list.length === 0)) continue;
    const geometry = createGeometry();
    for (const list of tiles) {
      if (list.length === 0) continue;
      const mesh = createInstances(geometry, material, list, groundY);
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
