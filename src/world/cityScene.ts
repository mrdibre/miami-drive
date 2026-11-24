import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type Material,
} from 'three/webgpu';
import { color, vertexColor } from 'three/tsl';
import { createFacadeMaterial } from '../render/facadeMaterial';
import { createGroundMaterial } from '../render/groundMaterial';
import { createShoreTexture } from '../render/shoreField';
import { createWater } from '../render/waterMaterial';
import { nightFactor } from '../render/timeUniforms';
import { palette } from '../theme/palette';
import type { BuildingMesh, CityData, MeshArrays } from './cityData';
import { createLampPoolTexture } from './streetLights';

export const WATER_LEVEL = -0.3;
const OCEAN_MARGIN = 2000;
export const LAMP_HEIGHT = 5;
const PALM_TRUNK_HEIGHT = 7;
const PALM_CROWN_HEIGHT = 2.5;
const LAMP_HEAD_DAY_GLOW = 0.05;
const LAMP_HEAD_NIGHT_GLOW = 1;
const NEON_DAY_GLOW = 0.6;
const NEON_NIGHT_GLOW = 1;

const matte = (hex: string) => new MeshStandardNodeMaterial({ color: hex, roughness: 0.8 });

function createLampHeadMaterial(): MeshStandardNodeMaterial {
  const material = matte(palette.cream);
  material.emissiveNode = color(palette.lampLight).mul(nightFactor.mul(LAMP_HEAD_NIGHT_GLOW).add(LAMP_HEAD_DAY_GLOW));
  return material;
}

function createNeonMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  material.colorNode = vertexColor().rgb.mul(nightFactor.mul(NEON_NIGHT_GLOW).add(NEON_DAY_GLOW));
  return material;
}

function toGeometry(mesh: MeshArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
  geometry.setAttribute('color', new BufferAttribute(mesh.colors, 3));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function toBuildingGeometry(mesh: BuildingMesh): BufferGeometry {
  const geometry = toGeometry(mesh);
  geometry.setAttribute('facade', new BufferAttribute(mesh.facade, 4));
  geometry.setAttribute('facadeTop', new BufferAttribute(mesh.facadeTop, 1));
  return geometry;
}

function createInstances(
  geometry: BufferGeometry,
  material: Material,
  points: Float32Array[],
  height: number,
): InstancedMesh | null {
  const count = points.reduce((sum, list) => sum + list.length / 2, 0);
  if (count === 0) return null;
  const mesh = new InstancedMesh(geometry, material, count);
  const matrix = new Matrix4();
  let index = 0;
  for (const list of points) {
    for (let i = 0; i < list.length; i += 2) {
      matrix.makeTranslation(list[i]!, height, list[i + 1]!);
      mesh.setMatrixAt(index++, matrix);
    }
  }
  return mesh;
}

export interface CityScene {
  group: Group;
  setReflections(enabled: boolean): void;
  setReflectionScale(scale: number): void;
}

export function createCityScene(city: CityData): CityScene {
  const group = new Group();
  const tiles = [...city.tiles.values()];
  const lamps = tiles.map((tile) => tile.lamps);
  const palms = tiles.map((tile) => tile.palms);
  const { bounds } = city.manifest;
  const pool = createLampPoolTexture(bounds, lamps);
  const shore = { texture: createShoreTexture(city.shore), area: city.shore };
  const dry = createGroundMaterial(pool, bounds, shore, { wet: false, grain: true });
  const groundLayers = [
    ['ground', dry],
    ['skirt', dry],
    ['roads', createGroundMaterial(pool, bounds, shore, { wet: true, grain: false })],
    ['sidewalks', dry],
  ] as const;
  const facade = createFacadeMaterial();
  const neon = createNeonMaterial();
  for (const tile of tiles) {
    for (const [key, material] of groundLayers) {
      if (tile[key].indices.length === 0) continue;
      const mesh = new Mesh(toGeometry(tile[key]), material);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (tile.neon.indices.length > 0) group.add(new Mesh(toGeometry(tile.neon), neon));
    if (tile.buildings.indices.length === 0) continue;
    const buildings = new Mesh(toBuildingGeometry(tile.buildings), facade);
    buildings.receiveShadow = true;
    buildings.castShadow = true;
    group.add(buildings);
  }

  const instanced = [
    createInstances(new CylinderGeometry(0.08, 0.1, LAMP_HEIGHT, 8), matte(palette.glass), lamps, LAMP_HEIGHT / 2),
    createInstances(new BoxGeometry(0.6, 0.15, 0.3), createLampHeadMaterial(), lamps, LAMP_HEIGHT),
    createInstances(new CylinderGeometry(0.15, 0.25, PALM_TRUNK_HEIGHT, 8), matte(palette.land), palms, PALM_TRUNK_HEIGHT / 2),
    createInstances(new ConeGeometry(1.8, PALM_CROWN_HEIGHT, 8), matte(palette.grass), palms, PALM_TRUNK_HEIGHT + PALM_CROWN_HEIGHT / 2),
  ];
  for (const mesh of instanced) {
    if (!mesh) continue;
    mesh.castShadow = true;
    group.add(mesh);
  }

  const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) + OCEAN_MARGIN * 2;
  const water = createWater(shore.texture, shore.area, size);
  water.mesh.position.set((bounds.minX + bounds.maxX) / 2, WATER_LEVEL, (bounds.minZ + bounds.maxZ) / 2);
  group.add(water.mesh);
  return { group, setReflections: water.setReflections, setReflectionScale: water.setReflectionScale };
}
