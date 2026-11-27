import { Color, MeshStandardNodeMaterial, type DataTexture, type Node, type Texture } from 'three/webgpu';
import {
  abs,
  attribute,
  cameraViewMatrix,
  color,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  fwidth,
  max,
  min,
  mix,
  mx_noise_float,
  normalWorldGeometry,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { palette } from '../../../../shared/theme/palette';
import type { CityManifest } from '../../model/cityData';
import { POOL_TEXEL_METERS, poolTextureSize } from '../../model/lampPool';
import { shoreDistance, type Shore } from './shoreField';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import type { SceneryAssets, TextureSet } from './sceneryAssets';

export const GROUND_SURFACES = ['asphalt', 'concrete', 'land', 'grass', 'sand'] as const;

export type GroundSurface = (typeof GROUND_SURFACES)[number];

type Rgb = readonly [number, number, number];

interface SurfaceLook {
  set: 'asphalt' | 'concrete' | 'grass' | 'sand';
  tileMeters: number;
  tint: Rgb;
  roughnessScale: number;
  patchContrast: number;
  jointMeters?: number;
  repairs?: boolean;
}

const SURFACES: Record<GroundSurface, SurfaceLook> = {
  asphalt: { set: 'asphalt', tileMeters: 3, tint: [0.9, 0.92, 0.96], roughnessScale: 1.13, patchContrast: 0.16, repairs: true },
  concrete: { set: 'concrete', tileMeters: 2.5, tint: [1.08, 1.12, 1.18], roughnessScale: 1.3, patchContrast: 0.08, jointMeters: 1.5 },
  land: { set: 'concrete', tileMeters: 2.5, tint: [1.02, 1.04, 1.08], roughnessScale: 1.3, patchContrast: 0.14 },
  grass: { set: 'grass', tileMeters: 2, tint: [1.08, 1.1, 1], roughnessScale: 1.55, patchContrast: 0.22 },
  sand: { set: 'sand', tileMeters: 24, tint: [1.95, 1.8, 1.5], roughnessScale: 1.5, patchContrast: 0.05 },
};

const SURFACE_COLORS: [GroundSurface, Color][] = (
  [
    ['asphalt', palette.asphalt],
    ['concrete', palette.sidewalk],
    ['land', palette.land],
    ['grass', palette.grass],
    ['sand', palette.sand],
  ] as const
).map(([surface, hex]) => [surface, new Color(hex)]);

const POOL_STRENGTH = 0.15;
const MIN_ROUGHNESS = 0.5;
const ASPHALT_NIGHT_ROUGHNESS_SCALE = 0.714;
const SECOND_SAMPLE_SCALE = 1.37;
const SECOND_SAMPLE_ROTATION = 0.61;
const SECOND_SAMPLE_OFFSET = 0.37;
const SAMPLE_BLEND_FREQUENCY = 0.11;
const PATCH_FREQUENCY = 1 / 35;
const DETAIL_FREQUENCY = 1 / 4;
const DETAIL_CONTRAST = 0.05;
const PATCH_ROUGHNESS = 0.05;
const PANEL_TONE = 0.05;
const JOINT_WIDTH = 0.012;
const JOINT_DARKEN = 0.45;
const JOINT_ROUGHNESS = 0.1;
const REPAIR_TILE_METERS = 2;
const REPAIR_TINT: Rgb = [0.96, 1, 1.08];
const REPAIR_ROUGHNESS_SCALE = 1.05;
const REPAIR_CELL_METERS = 23;
const REPAIR_CHANCE = 0.4;
const REPAIR_MIN_HALF = vec2(1.2, 0.9);
const REPAIR_MAX_HALF = vec2(6, 2.6);
const REPAIR_SEAM_WIDTH = 0.05;
const REPAIR_SEAM_DARKEN = 0.35;
const FLAT_NORMAL_START = 0.7;
const FLAT_NORMAL_END = 0.95;
const WET_SAND_WIDTH = 10;
const WET_SAND_DARKEN = 0.35;
const WET_SAND_ROUGHNESS = 0.35;
const WET_SAND_EDGE_FADE = 30;
const TRODDEN_SAND_METERS = 2.5;
const TRODDEN_SAND_TINT: Rgb = [1.28, 1.32, 1.48];
const WET_BEACH_METERS = 20;
const WET_BEACH_TINT: Rgb = [1.47, 1.54, 1.28];
const WET_BEACH_FULL = 4;
const WET_BEACH_ROUGHNESS = 0.75;
const WETTEST_WIDTH = 2.5;
const WETTEST_ROUGHNESS = 0.3;
const WETTEST_FLATTEN = 0.6;
const SHORE_WOBBLE_FREQUENCY = 1 / 14;
const SHORE_WOBBLE_METERS = 1.5;
const WRACK_OFFSET = 1;
const WRACK_WOBBLE_FREQUENCY = 1 / 6;
const WRACK_WOBBLE_METERS = 1.4;
const WRACK_HALF_WIDTH = 0.9;
const WRACK_CLUMP_FREQUENCY = 3.5;
const WRACK_STRAND_FREQUENCY = 0.7;
const WRACK_COVER = 0.8;
const WRACK_DETAIL_FREQUENCY = 9;
const WRACK_COLOR: Rgb = [0.11, 0.085, 0.045];
const WRACK_ROUGHNESS = 0.8;
const WHEEL_HALF_GAUGE = 0.8;
const WHEEL_TRACK_HALF_WIDTH = 0.4;
const WHEEL_WANDER_FREQUENCY = 1 / 9;
const WHEEL_WANDER_METERS = 0.12;
const WHEEL_PATCH_FREQUENCY = 1 / 7;
const WHEEL_DARKEN = 0.12;
const WHEEL_ROUGHNESS = 0.07;
const OIL_HALF_WIDTH = 0.35;
const OIL_DARKEN = 0.07;
const MIN_LANE_PITCH = 0.1;

const facingUp = step(0.5, normalWorldGeometry.y);
const alongWall = positionWorld.x.mul(normalWorldGeometry.z.negate()).add(positionWorld.z.mul(normalWorldGeometry.x));
const planar = mix(vec2(alongWall, positionWorld.y), positionWorld.xz, facingUp);

export function groundSurfaceOf(r: number, g: number, b: number): GroundSurface {
  let nearest: GroundSurface = 'land';
  let best = Infinity;
  for (const [surface, { r: sr, g: sg, b: sb }] of SURFACE_COLORS) {
    const distance = (r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2;
    if (distance < best) {
      best = distance;
      nearest = surface;
    }
  }
  return nearest;
}

interface SetSample {
  albedo: Node<'vec3'>;
  normal: Node<'vec3'>;
  orm: Node<'vec3'>;
}

function cellHash(cell: Node<'vec2'>, seed: number): Node<'float'> {
  return fract(sin(dot(cell, vec2(127.1, 311.7)).add(seed)).mul(43758.5453));
}

function rotate(p: Node<'vec2'>, rotation: number): Node<'vec2'> {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return vec2(p.x.mul(cos).sub(p.y.mul(sin)), p.x.mul(sin).add(p.y.mul(cos)));
}

function sampleSet(set: TextureSet, uv: Node<'vec2'>, gradient?: Node<'vec2'>, rotation = 0): SetSample {
  const read = (map: Texture) => {
    const node = texture(map, uv);
    return (gradient ? node.grad(dFdx(gradient), dFdy(gradient)) : node).rgb;
  };
  const tangent = read(set.normal).mul(2).sub(1);
  const xy = rotation === 0 ? tangent.xy : rotate(tangent.xy, -rotation);
  return { albedo: read(set.albedo), normal: vec3(xy.x, tangent.z, xy.y), orm: read(set.orm) };
}

function blendSamples(a: SetSample, b: SetSample, weight: Node<'float'>): SetSample {
  return { albedo: mix(a.albedo, b.albedo, weight), normal: mix(a.normal, b.normal, weight), orm: mix(a.orm, b.orm, weight) };
}

function antiTiledSample(set: TextureSet, tileMeters: number): SetSample {
  const near = sampleSet(set, planar.div(tileMeters));
  const farUv = rotate(planar.div(tileMeters * SECOND_SAMPLE_SCALE), SECOND_SAMPLE_ROTATION).add(SECOND_SAMPLE_OFFSET);
  const far = sampleSet(set, farUv, undefined, SECOND_SAMPLE_ROTATION);
  return blendSamples(near, far, smoothstep(-0.35, 0.35, mx_noise_float(positionWorld.xz.mul(SAMPLE_BLEND_FREQUENCY))));
}

function panelSample(set: TextureSet, tileMeters: number, jointMeters: number): { sample: SetSample; tone: Node<'float'>; joint: Node<'float'> } {
  const cell = floor(positionWorld.xz.div(jointMeters));
  const uv = planar.div(tileMeters);
  const offset = vec2(cellHash(cell, 1), cellHash(cell, 2));
  const tone = cellHash(cell, 3).sub(0.5).mul(2 * PANEL_TONE).add(1);
  const distance = abs(fract(positionWorld.xz.div(jointMeters).add(0.5)).sub(0.5)).mul(jointMeters);
  const width = fwidth(positionWorld.xz);
  const line = vec2(1).sub(smoothstep(vec2(JOINT_WIDTH), width.add(JOINT_WIDTH), distance));
  const fade = float(1).sub(smoothstep(0.01, 0.06, max(width.x, width.y)));
  return { sample: sampleSet(set, uv.add(offset), uv), tone, joint: max(line.x, line.y).mul(fade).mul(facingUp) };
}

function repairMask(): { patch: Node<'float'>; seam: Node<'float'> } {
  const cell = floor(positionWorld.xz.div(REPAIR_CELL_METERS));
  const local = positionWorld.xz.sub(cell.mul(REPAIR_CELL_METERS));
  const present = step(cellHash(cell, 4), REPAIR_CHANCE);
  const size = mix(REPAIR_MIN_HALF, REPAIR_MAX_HALF, vec2(cellHash(cell, 5), cellHash(cell, 6)));
  const half = mix(size, size.yx, step(0.5, cellHash(cell, 7)));
  const center = half.add(vec2(REPAIR_CELL_METERS).sub(half.mul(2)).mul(vec2(cellHash(cell, 8), cellHash(cell, 9))));
  const offset = abs(local.sub(center)).sub(half);
  const edge = max(offset.x, offset.y);
  const aa = max(fwidth(positionWorld.x), fwidth(positionWorld.z));
  return {
    patch: float(1).sub(smoothstep(aa.negate(), aa, edge)).mul(present),
    seam: float(1).sub(smoothstep(REPAIR_SEAM_WIDTH, aa.add(REPAIR_SEAM_WIDTH), abs(edge))).mul(present),
  };
}

function wheelTrackMask(): { tracks: Node<'float'>; oil: Node<'float'> } {
  const data = attribute('wheelTracks', 'vec3');
  const wander = mx_noise_float(positionWorld.xz.mul(WHEEL_WANDER_FREQUENCY)).mul(WHEEL_WANDER_METERS);
  const laneWidth = max(abs(data.y), MIN_LANE_PITCH);
  const centredOnAxis = step(data.y, 0).mul(0.5);
  const fromLane = abs(fract(abs(data.x).add(wander).div(laneWidth).add(centredOnAxis)).sub(0.5)).mul(laneWidth);
  const presence = smoothstep(0, 1, data.z).mul(smoothstep(-0.6, 0.4, mx_noise_float(positionWorld.xz.mul(WHEEL_PATCH_FREQUENCY))));
  return {
    tracks: float(1).sub(smoothstep(WHEEL_TRACK_HALF_WIDTH * 0.25, WHEEL_TRACK_HALF_WIDTH, abs(fromLane.sub(WHEEL_HALF_GAUGE)))).mul(presence),
    oil: float(1).sub(smoothstep(OIL_HALF_WIDTH * 0.3, OIL_HALF_WIDTH, fromLane)).mul(presence),
  };
}

export function asphaltRelief(assets: SceneryAssets): { normal: Node<'vec3'>; occlusion: Node<'float'> } {
  const sample = sampleSet(assets.asphalt, planar.div(SURFACES.asphalt.tileMeters));
  return { normal: sample.normal, occlusion: sample.orm.r };
}

export function lampPoolLight(pool: DataTexture, bounds: CityManifest['bounds']): Node<'vec3'> {
  const { width, height } = poolTextureSize(bounds);
  const extent = vec2(width * POOL_TEXEL_METERS, height * POOL_TEXEL_METERS);
  const poolUv = positionWorld.xz.sub(vec2(bounds.minX, bounds.minZ)).div(extent);
  return color(palette.lampLight).mul(texture(pool, poolUv).r).mul(nightFactor.mul(POOL_STRENGTH));
}

function tinted(sample: SetSample, tint: Rgb): SetSample {
  return { ...sample, albedo: sample.albedo.mul(vec3(...tint)) };
}

function beachSample(
  assets: SceneryAssets,
  look: SurfaceLook,
  shore: Node<'float'>,
  fade: Node<'float'>,
  patches: Node<'float'>,
): { sample: SetSample; wet: Node<'float'>; wettest: Node<'float'>; wrack: Node<'float'> } {
  const line = shore.add(mx_noise_float(positionWorld.xz.mul(SHORE_WOBBLE_FREQUENCY)).mul(SHORE_WOBBLE_METERS));
  const wet = smoothstep(-WET_SAND_WIDTH, -WET_BEACH_FULL, line).mul(fade);
  const wettest = smoothstep(-WETTEST_WIDTH, 0, line).mul(fade);
  const trodden = smoothstep(0.05, 0.4, patches).mul(float(1).sub(wet));

  const dry = tinted(sampleSet(assets.sand, planar.div(look.tileMeters)), look.tint);
  const foot = tinted(sampleSet(assets.sandTrodden, planar.div(TRODDEN_SAND_METERS)), TRODDEN_SAND_TINT);
  const damp = tinted(sampleSet(assets.sandWet, planar.div(WET_BEACH_METERS)), WET_BEACH_TINT);
  const sample = blendSamples(blendSamples(dry, foot, trodden), damp, wet);

  const wrackLine = line.add(WET_SAND_WIDTH + WRACK_OFFSET).add(mx_noise_float(positionWorld.xz.mul(WRACK_WOBBLE_FREQUENCY)).mul(WRACK_WOBBLE_METERS));
  const band = float(1).sub(smoothstep(WRACK_HALF_WIDTH * 0.4, WRACK_HALF_WIDTH, abs(wrackLine)));
  const strands = smoothstep(-0.2, 0.3, mx_noise_float(positionWorld.xz.mul(WRACK_STRAND_FREQUENCY)));
  const clumps = smoothstep(0.05, 0.45, mx_noise_float(positionWorld.xz.mul(WRACK_CLUMP_FREQUENCY)));
  const wrack = band.mul(strands).mul(clumps).mul(fade).mul(WRACK_COVER);
  const debris = mx_noise_float(positionWorld.xz.mul(WRACK_DETAIL_FREQUENCY)).mul(0.5).add(0.75);
  const flatter = mix(sample.normal, vec3(0, 1, 0), wettest.mul(WETTEST_FLATTEN));
  return {
    sample: { albedo: mix(sample.albedo, vec3(...WRACK_COLOR).mul(debris), wrack), normal: flatter, orm: sample.orm },
    wet,
    wettest,
    wrack,
  };
}

export function createGroundMaterial(
  pool: DataTexture,
  bounds: CityManifest['bounds'],
  shore: { texture: DataTexture; area: Shore },
  assets: SceneryAssets,
  surface: GroundSurface,
  wheelTracks = false,
): MeshStandardNodeMaterial {
  const look = SURFACES[surface];
  const set = assets[look.set];
  const material = new MeshStandardNodeMaterial();

  const patches = mx_noise_float(positionWorld.xz.mul(PATCH_FREQUENCY));
  const detail = mx_noise_float(positionWorld.xz.mul(DETAIL_FREQUENCY));
  const edgeDistance = min(
    min(positionWorld.x.sub(bounds.minX), float(bounds.maxX).sub(positionWorld.x)),
    min(positionWorld.z.sub(bounds.minZ), float(bounds.maxZ).sub(positionWorld.z)),
  );
  const fade = smoothstep(0, WET_SAND_EDGE_FADE, edgeDistance);
  const shoreMeters = shoreDistance(shore.texture, shore.area);
  const roughnessScale = surface === 'asphalt' ? mix(float(look.roughnessScale), float(look.roughnessScale * ASPHALT_NIGHT_ROUGHNESS_SCALE), nightFactor) : float(look.roughnessScale);

  let sample: SetSample;
  let panelTone: Node<'float'> = float(1);
  let joint: Node<'float'> = float(0);
  let darken: Node<'float'> = float(1);
  let finish = (roughness: Node<'float'>): Node<'float'> => roughness;
  if (surface === 'sand') {
    const beach = beachSample(assets, look, shoreMeters, fade, patches);
    sample = beach.sample;
    finish = (roughness) => mix(mix(mix(roughness, float(WET_BEACH_ROUGHNESS), beach.wet), float(WRACK_ROUGHNESS), beach.wrack), float(WETTEST_ROUGHNESS), beach.wettest);
  } else {
    if (look.jointMeters) {
      const panel = panelSample(set, look.tileMeters, look.jointMeters);
      sample = panel.sample;
      panelTone = panel.tone;
      joint = panel.joint;
    } else {
      sample = antiTiledSample(set, look.tileMeters);
    }
    sample = tinted(sample, look.tint);
    if (look.repairs) {
      const repair = repairMask();
      const fresh = sampleSet(assets.asphaltPatch, planar.div(REPAIR_TILE_METERS));
      const freshOrm = vec3(fresh.orm.r, fresh.orm.g.mul(REPAIR_ROUGHNESS_SCALE / look.roughnessScale), fresh.orm.b);
      sample = blendSamples(sample, { albedo: fresh.albedo.mul(vec3(...REPAIR_TINT)), normal: fresh.normal, orm: freshOrm }, repair.patch);
      darken = float(1).sub(repair.seam.mul(REPAIR_SEAM_DARKEN));
    }
    const wetSand = smoothstep(-WET_SAND_WIDTH, 0, shoreMeters).mul(fade);
    darken = darken.mul(float(1).sub(wetSand.mul(WET_SAND_DARKEN)));
    finish = (roughness) => mix(roughness, float(WET_SAND_ROUGHNESS), wetSand);
  }
  if (wheelTracks) {
    const wear = wheelTrackMask();
    const unworn = finish;
    darken = darken.mul(float(1).sub(wear.tracks.mul(WHEEL_DARKEN)).sub(wear.oil.mul(OIL_DARKEN)));
    finish = (roughness) => unworn(roughness.sub(wear.tracks.mul(WHEEL_ROUGHNESS)).max(MIN_ROUGHNESS));
  }

  const tone = patches.mul(look.patchContrast).add(detail.mul(DETAIL_CONTRAST)).add(1).mul(panelTone);
  material.colorNode = sample.albedo
    .mul(sample.orm.r)
    .mul(tone)
    .mul(darken)
    .mul(float(1).sub(joint.mul(JOINT_DARKEN)));

  const roughness = sample.orm.g.mul(roughnessScale).add(patches.mul(PATCH_ROUGHNESS)).add(joint.mul(JOINT_ROUGHNESS)).clamp(MIN_ROUGHNESS, 1);
  material.roughnessNode = finish(roughness);

  const flat = smoothstep(FLAT_NORMAL_START, FLAT_NORMAL_END, normalWorldGeometry.y);
  const world = normalize(mix(normalWorldGeometry, normalize(sample.normal), flat));
  material.normalNode = cameraViewMatrix.mul(vec4(world, 0)).xyz;
  material.emissiveNode = lampPoolLight(pool, bounds);
  return material;
}
