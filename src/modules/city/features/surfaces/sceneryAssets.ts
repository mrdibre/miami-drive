import { NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, type ColorSpace, type Texture } from 'three/webgpu';

export interface TextureSet {
  albedo: Texture;
  normal: Texture;
  orm: Texture;
}

const TEXTURE_SETS = {
  asphalt: 'asphalt',
  asphaltPatch: 'asphalt-patch',
  concrete: 'concrete',
  concreteWall: 'concrete-wall',
  grass: 'grass',
  plaster: 'plaster',
  roofGravel: 'roof-gravel',
  sand: 'sand',
  sandTrodden: 'sand-trodden',
  sandWet: 'sand-wet',
} as const;

export type SceneryAssets = Record<keyof typeof TEXTURE_SETS, TextureSet>;

const TEXTURE_ROOT = `${import.meta.env.BASE_URL}assets/textures`;
const SET_MAPS = { albedo: SRGBColorSpace, normal: NoColorSpace, orm: NoColorSpace } satisfies Record<keyof TextureSet, ColorSpace>;

export async function loadSceneryAssets(onProgress?: (fraction: number) => void): Promise<SceneryAssets> {
  const loader = new TextureLoader();
  const sets = Object.entries(TEXTURE_SETS);
  const total = sets.length * Object.keys(SET_MAPS).length;
  let loaded = 0;
  const load = async (path: string, colorSpace: ColorSpace): Promise<Texture> => {
    const texture = await loader.loadAsync(`${TEXTURE_ROOT}/${path}.webp`);
    texture.colorSpace = colorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    onProgress?.(++loaded / total);
    return texture;
  };
  const loadSet = async ([name, directory]: [string, string]): Promise<[string, TextureSet]> => {
    const [albedo, normal, orm] = await Promise.all([
      load(`${directory}/albedo`, SET_MAPS.albedo),
      load(`${directory}/normal`, SET_MAPS.normal),
      load(`${directory}/orm`, SET_MAPS.orm),
    ]);
    return [name, { albedo, normal, orm }];
  };
  return Object.fromEntries(await Promise.all(sets.map(loadSet))) as SceneryAssets;
}

export function setSceneryAnisotropy(assets: SceneryAssets, anisotropy: number): void {
  for (const set of Object.values(assets)) {
    for (const texture of [set.albedo, set.normal, set.orm]) {
      if (texture.anisotropy === anisotropy) continue;
      texture.anisotropy = anisotropy;
      texture.needsUpdate = true;
    }
  }
}
