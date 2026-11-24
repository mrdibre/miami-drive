import { MeshStandardNodeMaterial, type DataTexture } from 'three/webgpu';
import { color, float, mix, positionWorld, texture, vec2, vertexColor } from 'three/tsl';
import { palette } from '../theme/palette';
import type { CityManifest } from '../world/cityData';
import { POOL_TEXEL_METERS, poolTextureSize } from '../world/streetLights';
import { nightFactor } from './timeUniforms';

const POOL_STRENGTH = 0.15;
const DRY_ROUGHNESS = 0.9;
const WET_DAY_ROUGHNESS = 0.85;
const WET_NIGHT_ROUGHNESS = 0.35;

export function createGroundMaterial(
  pool: DataTexture | null,
  bounds: CityManifest['bounds'],
  options: { wet: boolean },
): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  material.colorNode = vertexColor().rgb;
  material.roughnessNode = options.wet ? mix(float(WET_DAY_ROUGHNESS), float(WET_NIGHT_ROUGHNESS), nightFactor) : float(DRY_ROUGHNESS);
  if (pool) {
    const { width, height } = poolTextureSize(bounds);
    const extent = vec2(width * POOL_TEXEL_METERS, height * POOL_TEXEL_METERS);
    const poolUv = positionWorld.xz.sub(vec2(bounds.minX, bounds.minZ)).div(extent);
    material.emissiveNode = color(palette.lampLight).mul(texture(pool, poolUv).r).mul(nightFactor.mul(POOL_STRENGTH));
  }
  return material;
}
