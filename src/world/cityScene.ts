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
  MeshStandardNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { palette } from '../theme/palette';
import type { CityData, MeshArrays } from './cityData';

const OCEAN_Y = -0.3;
const OCEAN_MARGIN = 2000;
const LAMP_HEIGHT = 5;
const PALM_TRUNK_HEIGHT = 7;
const PALM_CROWN_HEIGHT = 2.5;

const groundMaterial = () => new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9 });
const buildingMaterial = () => new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.7 });

function toGeometry(mesh: MeshArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
  geometry.setAttribute('color', new BufferAttribute(mesh.colors, 3));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function createInstances(
  geometry: BufferGeometry,
  hex: string,
  points: Float32Array[],
  height: number,
): InstancedMesh | null {
  const count = points.reduce((sum, list) => sum + list.length / 2, 0);
  if (count === 0) return null;
  const mesh = new InstancedMesh(geometry, new MeshStandardNodeMaterial({ color: hex, roughness: 0.8 }), count);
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

function createOcean(bounds: CityData['manifest']['bounds']): Mesh {
  const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) + OCEAN_MARGIN * 2;
  const ocean = new Mesh(
    new PlaneGeometry(size, size).rotateX(-Math.PI / 2),
    new MeshStandardNodeMaterial({ color: palette.ocean, roughness: 0.2 }),
  );
  ocean.position.set((bounds.minX + bounds.maxX) / 2, OCEAN_Y, (bounds.minZ + bounds.maxZ) / 2);
  return ocean;
}

export function createCityScene(city: CityData): Group {
  const group = new Group();
  const layers = [
    { key: 'ground', material: groundMaterial() },
    { key: 'roads', material: groundMaterial() },
    { key: 'sidewalks', material: groundMaterial() },
    { key: 'buildings', material: buildingMaterial() },
  ] as const;
  for (const tile of city.tiles.values()) {
    for (const { key, material } of layers) {
      if (tile[key].indices.length === 0) continue;
      const mesh = new Mesh(toGeometry(tile[key]), material);
      mesh.receiveShadow = true;
      mesh.castShadow = key === 'buildings';
      group.add(mesh);
    }
  }

  const tiles = [...city.tiles.values()];
  const lamps = tiles.map((tile) => tile.lamps);
  const palms = tiles.map((tile) => tile.palms);
  const instanced = [
    createInstances(new CylinderGeometry(0.08, 0.1, LAMP_HEIGHT, 8), palette.glass, lamps, LAMP_HEIGHT / 2),
    createInstances(new BoxGeometry(0.6, 0.15, 0.3), palette.cream, lamps, LAMP_HEIGHT),
    createInstances(new CylinderGeometry(0.15, 0.25, PALM_TRUNK_HEIGHT, 8), palette.land, palms, PALM_TRUNK_HEIGHT / 2),
    createInstances(new ConeGeometry(1.8, PALM_CROWN_HEIGHT, 8), palette.grass, palms, PALM_TRUNK_HEIGHT + PALM_CROWN_HEIGHT / 2),
  ];
  for (const mesh of instanced) {
    if (!mesh) continue;
    mesh.castShadow = true;
    group.add(mesh);
  }

  group.add(createOcean(city.manifest.bounds));
  return group;
}
