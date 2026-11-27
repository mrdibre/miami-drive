import { MeshStandardNodeMaterial, type DataTexture } from 'three/webgpu';
import { cameraViewMatrix, float, mix, mx_noise_float, normalize, positionWorld, smoothstep, vec3, vec4, vertexColor } from 'three/tsl';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import type { CityManifest } from '../../model/cityData';
import { ASPHALT_NIGHT_ROUGHNESS_SCALE, asphaltNormal, lampPoolLight } from './groundMaterial';
import type { SceneryAssets } from './sceneryAssets';

const FADE_FREQUENCY = 0.35;
const CHIP_FREQUENCY = 8;
const GRIME_FREQUENCY = 1.6;
const FADE_WEIGHT = 0.6;
const CHIP_WEIGHT = 0.35;
const COVER_BIAS = 0.4;
const FULL_COVER = 0.65;
const WORN_PAINT = 0.45;
const GRIME_CONTRAST = 0.12;
const BARE_ASPHALT = 0.05;
const RELIEF_STRENGTH = 0.45;
const PAINT_ROUGHNESS = 0.68;
const WORN_ROUGHNESS = 0.82;
const NIGHT_CONTRAST = 0.88;
const POOL_PAINT_GAIN = 1.8;
const POLYGON_OFFSET_FACTOR = -1;
const POLYGON_OFFSET_UNITS = -4;

export function createMarkingMaterial(pool: DataTexture, bounds: CityManifest['bounds'], assets: SceneryAssets): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  const fadePatches = mx_noise_float(positionWorld.xz.mul(FADE_FREQUENCY));
  const chips = mx_noise_float(positionWorld.xz.mul(CHIP_FREQUENCY));
  const grime = mx_noise_float(positionWorld.xz.mul(GRIME_FREQUENCY));
  const cover = fadePatches.mul(FADE_WEIGHT).add(chips.mul(CHIP_WEIGHT)).add(COVER_BIAS);
  const thickness = smoothstep(0, FULL_COVER, cover);

  const paint = vertexColor().rgb.mul(mix(float(WORN_PAINT), float(1), thickness));
  const coverage = smoothstep(0, 0.15, cover);
  const albedo = mix(vec3(BARE_ASPHALT), paint, coverage)
    .mul(grime.mul(GRIME_CONTRAST).add(1));
  material.colorNode = albedo.mul(mix(float(1), float(NIGHT_CONTRAST), nightFactor));
  material.opacityNode = cover;
  material.alphaTest = 0.001;
  const wornRoughness = mix(float(WORN_ROUGHNESS), float(WORN_ROUGHNESS * ASPHALT_NIGHT_ROUGHNESS_SCALE), nightFactor);
  material.roughnessNode = mix(wornRoughness, float(PAINT_ROUGHNESS), thickness);

  const world = normalize(mix(vec3(0, 1, 0), normalize(asphaltNormal(assets)), RELIEF_STRENGTH));
  material.normalNode = cameraViewMatrix.mul(vec4(world, 0)).xyz;
  material.emissiveNode = lampPoolLight(pool, bounds).mul(mix(float(1), float(POOL_PAINT_GAIN), coverage));

  material.polygonOffset = true;
  material.polygonOffsetFactor = POLYGON_OFFSET_FACTOR;
  material.polygonOffsetUnits = POLYGON_OFFSET_UNITS;
  return material;
}
