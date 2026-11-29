import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  type Material,
} from "three/webgpu";
import { vertexColor } from "three/tsl";
import { createBuildingDetails } from "./features/details/detailView";
import { createPalms } from "./features/palms/palmView";
import { createProps } from "./features/props/propsView";
import { createFacadeMaterial } from "./features/surfaces/facadeMaterial";
import {
  createGroundMaterial,
  GROUND_SURFACES,
  groundSurfaceOf,
} from "./features/surfaces/groundMaterial";
import { createMarkingMaterial } from "./features/surfaces/markingMaterial";
import type { SceneryAssets } from "./features/surfaces/sceneryAssets";
import { createSeabed } from "./features/surfaces/seabed";
import { createShoreTexture } from "./features/surfaces/shoreField";
import { createWater } from "./features/surfaces/waterMaterial";
import { nightFactor } from "../../shared/time/timeUniforms";
import type {
  BuildingMesh,
  CityData,
  MeshArrays,
  RoadMesh,
} from "./model/cityData";
import { createLampPool, type LampPool } from "./model/lampPool";
import type { SceneryModels } from "./model/sceneryModels";

export const WATER_LEVEL = -0.3;
export const FALL_LIMIT_Y = -3.5;
const OCEAN_MARGIN = 2000;
const NEON_DAY_GLOW = 0.6;
const NEON_NIGHT_GLOW = 1;

function createNeonMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  material.colorNode = vertexColor().rgb.mul(
    nightFactor.mul(NEON_NIGHT_GLOW).add(NEON_DAY_GLOW),
  );
  return material;
}

function toGeometry(mesh: MeshArrays): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
  geometry.setAttribute("color", new BufferAttribute(mesh.colors, 3));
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
    const surface = GROUND_SURFACES.indexOf(
      groundSurfaceOf(colors[c]!, colors[c + 1]!, colors[c + 2]!),
    );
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
  geometry.setAttribute(
    "wheelTracks",
    new BufferAttribute(mesh.wheelTracks, 3),
  );
  return geometry;
}

function toBuildingGeometry(mesh: BuildingMesh): BufferGeometry {
  const geometry = toGeometry(mesh);
  geometry.setAttribute("facade", new BufferAttribute(mesh.facade, 4));
  geometry.setAttribute("facadeTop", new BufferAttribute(mesh.facadeTop, 1));
  return geometry;
}

export interface CityScene {
  group: Group;
  setReflections(enabled: boolean): void;
  setReflectionScale(scale: number): void;
  setWaterCells(water: number, seabed: number): void;
  setPalmShadows(enabled: boolean): void;
  setDetailShadows(enabled: boolean): void;
  updateViewer(x: number, z: number): void;
  lampPool: LampPool;
}

interface WaterCells {
  water: number;
  seabed: number;
}

export function createCityScene(
  city: CityData,
  assets: SceneryAssets,
  models: SceneryModels,
  cells: WaterCells,
): CityScene {
  const group = new Group();
  const tiles = [...city.tiles.values()];
  const lamps = tiles.map((tile) => tile.lamps);
  const { bounds } = city.manifest;
  const lampPool = createLampPool(bounds, lamps);
  const pool = lampPool.texture;
  const shore = { texture: createShoreTexture(city.shore), area: city.shore };
  const surfaceMaterials = GROUND_SURFACES.map((surface) =>
    createGroundMaterial(pool, bounds, shore, assets, surface),
  );
  const roadMaterials = GROUND_SURFACES.map((surface, i) =>
    surface === "asphalt"
      ? createGroundMaterial(pool, bounds, shore, assets, surface, true)
      : surfaceMaterials[i]!,
  );
  const markings = createMarkingMaterial(pool, bounds, assets);
  const facade = createFacadeMaterial(assets);
  const neon = createNeonMaterial();
  const addSurface = (
    geometry: BufferGeometry,
    material: Material | Material[],
  ): void => {
    const mesh = new Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  for (const tile of tiles) {
    if (tile.ground.indices.length > 0)
      addSurface(toGroundGeometry(tile.ground), surfaceMaterials);
    if (tile.roads.indices.length > 0)
      addSurface(toRoadGeometry(tile.roads), roadMaterials);
    if (tile.sidewalks.indices.length > 0)
      addSurface(toGroundGeometry(tile.sidewalks), surfaceMaterials);
    if (tile.markings.indices.length > 0)
      addSurface(toGeometry(tile.markings), markings);
    if (tile.skirt.indices.length > 0) {
      const skirt = new Mesh(
        toGeometry(tile.skirt),
        surfaceMaterials[GROUND_SURFACES.indexOf("sand")],
      );
      skirt.receiveShadow = true;
      group.add(skirt);
    }
    if (tile.neon.indices.length > 0)
      group.add(new Mesh(toGeometry(tile.neon), neon));
    if (tile.buildings.indices.length === 0) continue;
    const buildings = new Mesh(toBuildingGeometry(tile.buildings), facade);
    buildings.receiveShadow = true;
    buildings.castShadow = true;
    group.add(buildings);
  }

  const palms = createPalms(
    tiles.map((tile) => tile.palms),
    models.palms,
  );
  group.add(palms.group);
  const props = createProps(
    {
      hydrants: tiles.map((tile) => tile.hydrants),
      benches: tiles.map((tile) => tile.benches),
    },
    models.props,
  );
  group.add(props.group);
  const details = createBuildingDetails(tiles.map((tile) => tile.details));
  group.add(details.group);

  const size =
    Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) +
    OCEAN_MARGIN * 2;
  const water = createWater(
    shore.texture,
    shore.area,
    size,
    assets,
    cells.water,
  );
  water.group.position.set(
    (bounds.minX + bounds.maxX) / 2,
    WATER_LEVEL,
    (bounds.minZ + bounds.maxZ) / 2,
  );
  group.add(water.group);
  const seabed = createSeabed(
    shore.texture,
    shore.area,
    WATER_LEVEL,
    assets,
    cells.seabed,
  );
  group.add(seabed.mesh);
  const current = { ...cells };
  return {
    group,
    setReflections: water.setReflections,
    setReflectionScale: water.setReflectionScale,
    setWaterCells(waterCells, seabedCells) {
      if (waterCells !== current.water) water.setCells(waterCells);
      if (seabedCells !== current.seabed) seabed.setCells(seabedCells);
      current.water = waterCells;
      current.seabed = seabedCells;
    },
    setPalmShadows: palms.setShadows,
    updateViewer: palms.update,
    setDetailShadows(enabled) {
      details.setShadows(enabled);
      props.setShadows(enabled);
    },
    lampPool,
  };
}
