import {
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
import { vertexColor } from 'three/tsl';
import { createFacadeMaterial } from './features/surfaces/facadeMaterial';
import { createGroundMaterial, GROUND_SURFACES, groundSurfaceOf } from './features/surfaces/groundMaterial';
import { createMarkingMaterial } from './features/surfaces/markingMaterial';
import type { SceneryAssets } from './features/surfaces/sceneryAssets';
import { createShoreTexture } from './features/surfaces/shoreField';
import { createWater } from './features/surfaces/waterMaterial';
import { nightFactor } from '../../shared/time/timeUniforms';
import { palette } from '../../shared/theme/palette';
import type { BuildingMesh, CityData, MeshArrays, RoadMesh } from './model/cityData';
import { createLampPool, type LampPool } from './model/lampPool';

export const WATER_LEVEL = -0.3;
export const FALL_LIMIT_Y = -3.5;
const OCEAN_MARGIN = 2000;
const PALM_TRUNK_HEIGHT = 7;
const PALM_CROWN_HEIGHT = 2.5;
const NEON_DAY_GLOW = 0.6;
const NEON_NIGHT_GLOW = 1;

const matte = (hex: string) => new MeshStandardNodeMaterial({ color: hex, roughness: 0.8 });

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

function toGroundGeometry(mesh: MeshArrays): BufferGeometry {
  const geometry = toGeometry(mesh);
  const { colors, indices } = mesh;
  const bySurface = GROUND_SURFACES.map(() => [] as number[]);
  for (let i = 0; i < indices.length; i += 3) {
    const c = indices[i]! * 3;
    const surface = GROUND_SURFACES.indexOf(groundSurfaceOf(colors[c]!, colors[c + 1]!, colors[c + 2]!));
    bySurface[surface]!.push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
  }
  geometry.setIndex(new BufferAttribute(Uint32Array.from(bySurface.flat()), 1));
  let start = 0;
  bySurface.forEach((list, surface) => {
    if (list.length > 0) geometry.addGroup(start, list.length, surface);
    start += list.length;
  });
  return geometry;
}

function toRoadGeometry(mesh: RoadMesh): BufferGeometry {
  const geometry = toGroundGeometry(mesh);
  geometry.setAttribute('wheelTracks', new BufferAttribute(mesh.wheelTracks, 3));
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
  lampPool: LampPool;
}

export function createCityScene(city: CityData, assets: SceneryAssets): CityScene {
  const group = new Group();
  const tiles = [...city.tiles.values()];
  const lamps = tiles.map((tile) => tile.lamps);
  const palms = tiles.map((tile) => tile.palms);
  const { bounds } = city.manifest;
  const lampPool = createLampPool(bounds, lamps);
  const pool = lampPool.texture;
  const shore = { texture: createShoreTexture(city.shore), area: city.shore };
  const surfaceMaterials = GROUND_SURFACES.map((surface) => createGroundMaterial(pool, bounds, shore, assets, surface));
  const roadMaterials = GROUND_SURFACES.map((surface, i) => (surface === 'asphalt' ? createGroundMaterial(pool, bounds, shore, assets, surface, true) : surfaceMaterials[i]!));
  const markings = createMarkingMaterial(pool, bounds, assets);
  const facade = createFacadeMaterial(assets);
  const neon = createNeonMaterial();
  const addSurface = (geometry: BufferGeometry, material: Material | Material[]): void => {
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  for (const tile of tiles) {
    if (tile.ground.indices.length > 0) addSurface(toGroundGeometry(tile.ground), surfaceMaterials);
    if (tile.roads.indices.length > 0) addSurface(toRoadGeometry(tile.roads), roadMaterials);
    if (tile.sidewalks.indices.length > 0) addSurface(toGroundGeometry(tile.sidewalks), surfaceMaterials);
    if (tile.markings.indices.length > 0) addSurface(toGeometry(tile.markings), markings);
    if (tile.skirt.indices.length > 0) {
      const skirt = new Mesh(toGeometry(tile.skirt), surfaceMaterials[GROUND_SURFACES.indexOf('sand')]);
      skirt.receiveShadow = true;
      group.add(skirt);
    }
    if (tile.neon.indices.length > 0) group.add(new Mesh(toGeometry(tile.neon), neon));
    if (tile.buildings.indices.length === 0) continue;
    const buildings = new Mesh(toBuildingGeometry(tile.buildings), facade);
    buildings.receiveShadow = true;
    buildings.castShadow = true;
    group.add(buildings);
  }

  const instanced = [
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
  return { group, setReflections: water.setReflections, setReflectionScale: water.setReflectionScale, lampPool };
}
