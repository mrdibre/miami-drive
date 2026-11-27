import { BufferAttribute, BufferGeometry, type DataTexture, Mesh, MeshStandardNodeMaterial } from 'three/webgpu';
import type { Node, NodeBuilder } from 'three/webgpu';
import {
  abs,
  cameraPosition,
  exp,
  float,
  max,
  mix,
  modelPosition,
  mx_noise_float,
  positionGeometry,
  positionPrevious,
  positionWorld,
  pow,
  smoothstep,
  time,
  vec2,
  vec3,
} from 'three/tsl';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import { wetSandAlbedo } from './groundMaterial';
import type { SceneryAssets } from './sceneryAssets';
import { shoreDistanceAt, type Shore } from './shoreField';

const SEABED_RADIUS = 200;
const SEABED_STEP = 1;
const DEPTH_MAX = 5.5;
const BEACH_PROFILE = 90;
const SEAWALL_PROFILE = 4;
const LAND_SINK = 0.15;
const LAND_SINK_WIDTH = 1;
const OPEN_SEA_DIRECTION = [1, 0] as const;
const EXPOSURE_PROBE = 260;
const EXPOSURE_LOW = 60;
const EXPOSURE_HIGH = 180;
const CAUSTIC_SCALE = 0.7;
const CAUSTIC_SPEED = 0.35;
const CAUSTIC_DETAIL = 1.7;
const CAUSTIC_SHARPNESS = 6;
const CAUSTIC_ONSET = 0.15;
const CAUSTIC_FADE_START = 2;
const CAUSTIC_FADE_END = 7;
const CAUSTIC_GAIN = 1.4;
const SUBMERGED_ROUGHNESS = 0.85;
const EXPOSED_ROUGHNESS = 0.4;
const SUBMERGED_LIFT = 0.6;

export function shoreExposure(shore: DataTexture, area: Shore, xz: Node<'vec2'>): Node<'float'> {
  const probe = vec2(OPEN_SEA_DIRECTION[0] * EXPOSURE_PROBE, OPEN_SEA_DIRECTION[1] * EXPOSURE_PROBE);
  return smoothstep(EXPOSURE_LOW, EXPOSURE_HIGH, shoreDistanceAt(shore, area, xz.add(probe)));
}

export function beachHeight(distance: Node<'float'>, exposure: Node<'float'>): Node<'float'> {
  const profile = mix(float(SEAWALL_PROFILE), float(BEACH_PROFILE), exposure);
  return float(1).sub(exp(max(distance, 0).negate().div(profile))).mul(-DEPTH_MAX);
}

export function caustics(xz: Node<'vec2'>, depth: Node<'float'>): Node<'float'> {
  const p = xz.mul(CAUSTIC_SCALE);
  const coarse = float(1).sub(abs(mx_noise_float(vec3(p, time.mul(CAUSTIC_SPEED)))));
  const fine = float(1).sub(abs(mx_noise_float(vec3(p.mul(CAUSTIC_DETAIL).add(vec2(3.1, 7.4)), time.mul(CAUSTIC_SPEED * CAUSTIC_DETAIL)))));
  return pow(coarse.mul(fine), CAUSTIC_SHARPNESS)
    .mul(smoothstep(0, CAUSTIC_ONSET, depth))
    .mul(float(1).sub(smoothstep(CAUSTIC_FADE_START, CAUSTIC_FADE_END, depth)))
    .mul(float(1).sub(nightFactor))
    .mul(CAUSTIC_GAIN);
}

export function followOrigin(step: number): Node<'vec2'> {
  return cameraPosition.xz.div(step).floor().mul(step);
}

export function followGrid(cells: number, radius: number, step: number): { positions: number[]; indices: number[] } {
  const linear = Math.min(1, (step * cells) / (2 * radius));
  const coordinates = Array.from({ length: cells + 1 }, (_, i) => {
    const u = (2 * i) / cells - 1;
    return radius * (linear * u + (1 - linear) * u * u * u);
  });
  const positions: number[] = [];
  for (const z of coordinates) for (const x of coordinates) positions.push(x, 0, z);
  const indices: number[] = [];
  const row = cells + 1;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * row + i;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  return { positions, indices };
}

export function needsPreviousData(builder: NodeBuilder): boolean {
  return (builder as NodeBuilder & { needsPreviousData(): boolean }).needsPreviousData();
}

class StaticSurfaceMaterial extends MeshStandardNodeMaterial {
  override setupPosition(builder: NodeBuilder): Node {
    const local = super.setupPosition(builder);
    if (needsPreviousData(builder)) positionPrevious.assign(local);
    return local;
  }
}

function createGeometry(cells: number): BufferGeometry {
  const { positions, indices } = followGrid(cells, SEABED_RADIUS, SEABED_STEP);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
}

interface Seabed {
  mesh: Mesh;
  setCells(cells: number): void;
}

export function createSeabed(shore: DataTexture, area: Shore, waterLevel: number, assets: SceneryAssets, cells: number): Seabed {
  const xz = positionGeometry.xz.add(followOrigin(SEABED_STEP));
  const distance = shoreDistanceAt(shore, area, xz);
  const landSink = float(1).sub(smoothstep(-LAND_SINK_WIDTH, 0, distance)).mul(LAND_SINK);
  const height = beachHeight(distance, shoreExposure(shore, area, xz)).sub(landSink);

  const material = new StaticSurfaceMaterial();
  material.positionNode = vec3(xz.x, height, xz.y).sub(modelPosition);
  const depth = float(waterLevel).sub(positionWorld.y);
  const submerged = smoothstep(0, CAUSTIC_ONSET, depth);
  material.colorNode = wetSandAlbedo(assets, positionWorld.xz).mul(submerged.mul(SUBMERGED_LIFT).add(1)).mul(caustics(positionWorld.xz, depth).add(1));
  material.roughnessNode = mix(float(EXPOSED_ROUGHNESS), float(SUBMERGED_ROUGHNESS), submerged);

  const mesh = new Mesh(createGeometry(cells), material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return {
    mesh,
    setCells(next) {
      mesh.geometry.dispose();
      mesh.geometry = createGeometry(next);
    },
  };
}
