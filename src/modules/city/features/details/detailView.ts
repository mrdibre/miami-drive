import {
  BufferGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { abs, attribute, color, float, fract, fwidth, max, mix, positionWorld, smoothstep, step, vec2, vertexColor } from 'three/tsl';
import type { DetailKind, DetailPlacement } from '../../model/cityData';
import { valueNoise } from '../../model/valueNoise';
import { detailsConfig } from './config';
import { createDetailGeometry } from './detailGeometry';

const STRIPE_HALF_BAND = 0.25;
const WHITE = new Color(1, 1, 1);
const TINTS: Partial<Record<DetailKind, readonly string[]>> = {
  awning: detailsConfig.awning.colors,
  fin: detailsConfig.fin.colors,
};

function createDetailMaterial(): MeshStandardNodeMaterial {
  const { finish } = detailsConfig;
  const surface = attribute('surface', 'vec4');
  const tint = attribute('tint', 'vec3');
  const stripeU = surface.w;
  const aa = max(fwidth(stripeU), 1e-4);
  const band = smoothstep(aa.negate(), aa, float(STRIPE_HALF_BAND).sub(abs(fract(stripeU).sub(0.5))));
  const stripe = band.mul(step(0, stripeU));
  const base = mix(vertexColor().rgb, tint, surface.z);
  const weathering = valueNoise(vec2(positionWorld.x.add(positionWorld.z), positionWorld.y).mul(finish.weatheringScale));
  const material = new MeshStandardNodeMaterial();
  material.colorNode = mix(base, color(finish.stripeColor), stripe).mul(weathering.sub(0.5).mul(finish.weathering).add(1));
  material.roughnessNode = surface.x;
  material.metalnessNode = surface.y;
  return material;
}

function placementHash(placement: DetailPlacement): number {
  const value = Math.sin(placement.x * 12.9898 + placement.z * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function tintOf(placement: DetailPlacement): Color {
  const choices = TINTS[placement.kind];
  if (!choices) return WHITE;
  return new Color(choices[Math.floor(placementHash(placement) * choices.length)]!);
}

function withTints(template: BufferGeometry, tints: Float32Array): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, attribute] of Object.entries(template.attributes)) geometry.setAttribute(name, attribute);
  geometry.setAttribute('tint', new InstancedBufferAttribute(tints, 3));
  geometry.boundingSphere = template.boundingSphere;
  return geometry;
}

function templateWidth(width: number): number {
  const { widthStep } = detailsConfig;
  return Math.max(widthStep, Math.round(width / widthStep) * widthStep);
}

export function createBuildingDetails(placements: DetailPlacement[][]): Group {
  const group = new Group();
  const material = createDetailMaterial();
  const batches = new Map<string, { kind: DetailKind; width: number; items: DetailPlacement[] }>();
  placements.forEach((tile, index) => {
    for (const placement of tile) {
      const width = templateWidth(placement.width);
      const key = `${index}:${placement.kind}:${width}`;
      const batch = batches.get(key) ?? { kind: placement.kind, width, items: [] };
      batch.items.push(placement);
      batches.set(key, batch);
    }
  });
  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3(1, 1, 1);
  const up = new Vector3(0, 1, 0);
  const templates = new Map<string, BufferGeometry>();
  for (const { kind, width, items } of batches.values()) {
    const key = `${kind}:${width}`;
    const template = templates.get(key) ?? createDetailGeometry(kind, width);
    templates.set(key, template);
    const tints = new Float32Array(items.length * 3);
    const mesh = new InstancedMesh(withTints(template, tints), material, items.length);
    items.forEach((item, index) => {
      position.set(item.x, item.y, item.z);
      rotation.setFromAxisAngle(up, item.yaw);
      scale.x = item.width / width;
      mesh.setMatrixAt(index, matrix.compose(position, rotation, scale));
      tintOf(item).toArray(tints, index * 3);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
