import { MeshStandardNodeMaterial, type DataTexture } from 'three/webgpu';
import { color, float, min, mix, mx_noise_float, positionWorld, smoothstep, texture, vec2, vertexColor } from 'three/tsl';
import { palette } from '../../../../shared/theme/palette';
import type { CityManifest } from '../../model/cityData';
import { POOL_TEXEL_METERS, poolTextureSize } from '../../model/lampPool';
import { shoreDistance, type Shore } from './shoreField';
import { nightFactor } from '../../../../shared/time/timeUniforms';

const POOL_STRENGTH = 0.15;
const DRY_ROUGHNESS = 0.9;
const ASPHALT_DAY_ROUGHNESS = 0.875;
const ASPHALT_NIGHT_ROUGHNESS = 0.625;
const WEAR_SCALE = 0.08;
const WEAR_ROUGHNESS = 0.025;
const WET_SAND_WIDTH = 10;
const WET_SAND_DARKEN = 0.35;
const WET_SAND_ROUGHNESS = 0.35;
const WET_SAND_EDGE_FADE = 30;
const GRAIN_SCALE = 2;
const GRAIN_STRENGTH = 0.04;

export function createGroundMaterial(
  pool: DataTexture,
  bounds: CityManifest['bounds'],
  shore: { texture: DataTexture; area: Shore },
  options: { asphalt: boolean; grain: boolean },
): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const edgeDistance = min(
    min(positionWorld.x.sub(bounds.minX), float(bounds.maxX).sub(positionWorld.x)),
    min(positionWorld.z.sub(bounds.minZ), float(bounds.maxZ).sub(positionWorld.z)),
  );
  const wetSand = smoothstep(-WET_SAND_WIDTH, 0, shoreDistance(shore.texture, shore.area)).mul(smoothstep(0, WET_SAND_EDGE_FADE, edgeDistance));
  let albedo = vertexColor().rgb.mul(float(1).sub(wetSand.mul(WET_SAND_DARKEN)));
  if (options.grain) albedo = albedo.mul(mx_noise_float(positionWorld.xz.mul(GRAIN_SCALE)).mul(GRAIN_STRENGTH).add(1));
  material.colorNode = albedo;
  const wear = mx_noise_float(positionWorld.xz.mul(WEAR_SCALE)).mul(WEAR_ROUGHNESS);
  const baseRoughness = options.asphalt ? mix(float(ASPHALT_DAY_ROUGHNESS), float(ASPHALT_NIGHT_ROUGHNESS), nightFactor).add(wear) : float(DRY_ROUGHNESS);
  material.roughnessNode = mix(baseRoughness, float(WET_SAND_ROUGHNESS), wetSand);
  const { width, height } = poolTextureSize(bounds);
  const extent = vec2(width * POOL_TEXEL_METERS, height * POOL_TEXEL_METERS);
  const poolUv = positionWorld.xz.sub(vec2(bounds.minX, bounds.minZ)).div(extent);
  material.emissiveNode = color(palette.lampLight).mul(texture(pool, poolUv).r).mul(nightFactor.mul(POOL_STRENGTH));
  return material;
}
