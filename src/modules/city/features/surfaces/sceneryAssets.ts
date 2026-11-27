import { NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, type ColorSpace, type Texture } from 'three/webgpu';

export interface TextureSet {
  albedo: Texture;
  normal: Texture;
  orm: Texture;
}

const FULL_SET = ['albedo', 'normal', 'orm'] as const;

const TEXTURE_SETS = {
  asphalt: { directory: 'asphalt', maps: ['normal'] },
  concrete: { directory: 'concrete', maps: FULL_SET },
  concreteWall: { directory: 'concrete-wall', maps: FULL_SET },
  grass: { directory: 'grass', maps: FULL_SET },
  plaster: { directory: 'plaster', maps: FULL_SET },
  roofGravel: { directory: 'roof-gravel', maps: FULL_SET },
  sand: { directory: 'sand', maps: FULL_SET },
  sandTrodden: { directory: 'sand-trodden', maps: FULL_SET },
  sandWet: { directory: 'sand-wet', maps: FULL_SET },
} as const satisfies Record<string, { directory: string; maps: readonly (keyof TextureSet)[] }>;

type TextureSets = typeof TEXTURE_SETS;

export type SceneryAssets = { [K in keyof TextureSets]: Pick<TextureSet, TextureSets[K]['maps'][number]> };

const TEXTURE_ROOT = `${import.meta.env.BASE_URL}assets/textures`;
const SET_MAPS = { albedo: SRGBColorSpace, normal: NoColorSpace, orm: NoColorSpace } satisfies Record<keyof TextureSet, ColorSpace>;

export async function loadSceneryAssets(onProgress?: (fraction: number) => void): Promise<SceneryAssets> {
  const loader = new TextureLoader();
  const sets = Object.entries(TEXTURE_SETS);
  const total = sets.reduce((sum, [, set]) => sum + set.maps.length, 0);
  let loaded = 0;
  const load = async (path: string, colorSpace: ColorSpace): Promise<Texture> => {
    const texture = await loader.loadAsync(`${TEXTURE_ROOT}/${path}.webp`);
    texture.colorSpace = colorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    onProgress?.(++loaded / total);
    return texture;
  };
  const loadSet = async ([name, { directory, maps }]: (typeof sets)[number]): Promise<[string, Partial<TextureSet>]> => {
    const textures = await Promise.all(maps.map(async (map) => [map, await load(`${directory}/${map}`, SET_MAPS[map])] as const));
    return [name, Object.fromEntries(textures)];
  };
  return Object.fromEntries(await Promise.all(sets.map(loadSet))) as SceneryAssets;
}

export function setSceneryAnisotropy(assets: SceneryAssets, anisotropy: number): void {
  for (const set of Object.values(assets)) {
    for (const texture of Object.values<Texture>(set)) {
      if (texture.anisotropy === anisotropy) continue;
      texture.anisotropy = anisotropy;
      texture.needsUpdate = true;
    }
  }
}
