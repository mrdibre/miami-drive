import {
  BufferAttribute,
  BufferGeometry,
  type DataTexture,
  EnvironmentNode,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
} from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  color,
  deltaTime,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  modelPosition,
  mx_noise_float,
  mx_noise_vec3,
  normalize,
  pmremTexture,
  positionGeometry,
  positionPrevious,
  positionWorld,
  pow,
  reflector,
  refract,
  select,
  sin,
  smoothstep,
  time,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Node, NodeBuilder, TextureNode } from 'three/webgpu';
import { excludeFromScreenSpaceReflections } from '../../../../shared/render/screenSpaceReflections';
import { palette } from '../../../../shared/theme/palette';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import { wetSandAlbedo } from './groundMaterial';
import type { SceneryAssets } from './sceneryAssets';
import { beachHeight, caustics, followGrid, followOrigin, needsPreviousData, shoreExposure } from './seabed';
import { shoreDistanceAt, type Shore } from './shoreField';

const GRAVITY = 9.81;
const GRID_RADIUS = 280;
const GRID_STEP = 0.7;
const GRID_FADE_START = 0.7;
const GRID_FADE_END = 0.95;
const FAR_DROP = 0.14;
const SWELL = [
  { wavelength: 31, amplitude: 0.05, steepness: 0.6, direction: [-1, 0.2] },
  { wavelength: 17, amplitude: 0.035, steepness: 0.6, direction: [-0.85, -0.5] },
  { wavelength: 9.5, amplitude: 0.018, steepness: 0.5, direction: [-0.6, 0.75] },
] as const;
const SWELL_BAND_START = 4;
const SWELL_BAND_END = 8;
const SWELL_CALM_START = 10;
const SWELL_CALM_END = 70;
const DETAIL_WAVES = [
  { wavelength: 5.3, slope: 0.06, direction: [-0.45, 1] },
  { wavelength: 3.1, slope: 0.045, direction: [0.8, -0.7] },
  { wavelength: 1.7, slope: 0.025, direction: [-0.9, -0.4] },
] as const;
const RIPPLE_SLOPE = 0.07;
const RIPPLE_SCALE = 1.3;
const RIPPLE_SPEED = 0.6;
const DETAIL_CALM_DISTANCE = 6;
const SURF_WAVELENGTH = 42;
const SURF_SHOALING = 1.6;
const SURF_SHOALING_DEPTH = 30;
const SURF_PERIOD = 8;
const SURF_AMPLITUDE = 0.07;
const SURF_GROWTH = 1.8;
const SURF_BREAK = 14;
const SURF_REACH_START = 60;
const SURF_REACH_END = 110;
const SURF_CREST_SHARE = 0.6;
const SURF_STEEPNESS_OFFSHORE = 0.35;
const SURF_STEEPNESS_BREAKING = 0.95;
const ALONG_SCALE = 0.012;
const ALONG_PHASE = 2.2;
const SWASH_RUNUP = 5;
const SWASH_RUNUP_SPREAD = 0.45;
const SWASH_RUNUP_SCALE = 0.03;
const SWASH_BACKWASH = 3.5;
const SWASH_PEAK = 0.25;
const SWASH_DRY_START = 0.35;
const SWASH_DRY_END = 0.95;
const FILM = 0.05;
const FILM_EDGE_SLOPE = 0.25;
const SHELTER_SINK = 1;
const IOR_AIR_WATER = 1 / 1.33;
const MIN_REFRACTED_DIP = 0.15;
const EXTINCTION = [0.42, 0.11, 0.075] as const;
const SCATTER_DENSITY = 0.25;
const SCATTER_MID_DEPTH = 1.5;
const SCATTER_DEEP_DEPTH = 7;
const BED_VISIBLE_HAZE = 0.995;
const ROUGHNESS = 0.035;
const SHEEN_ROUGHNESS = 0.12;
const FOAM_ROUGHNESS = 0.7;
const FRESNEL_F0 = 0.02;
const REFLECTION_DAY_STRENGTH = 0.2;
const REFLECTION_NIGHT_STRENGTH = 0.6;
const REFLECTION_DAY_CAP = 0.15;
const REFLECTION_DISTORTION = 0.03;
const SHEEN_REFLECTION = 0.5;
const SHEEN_BLEND = 0.4;
const BORE_ONSET = 2;
const BORE_END_START = 0.8;
const BORE_END_END = 1.4;
const BORE_DECAY = 5;
const EDGE_FOAM_INNER = 0.15;
const EDGE_FOAM_WIDTH = 1.2;
const SHELTER_FOAM_WIDTH = 3;
const SHELTER_FOAM_STRENGTH = 0.5;
const FOAM_BREAKUP_SCALE = 0.35;
const FOAM_BREAKUP_SPEED = 0.15;
const FOAM_BREAKUP_LOW = -0.35;
const FOAM_BREAKUP_HIGH = 0.1;
const FOAM_STRENGTH = 0.9;
const FOAM_NIGHT_DIM = 0.6;
const SCATTER_STRENGTH = 0.25;
const GLOW_LOW = 0.03;
const GLOW_HIGH = 0.16;
const GLOW_SHORE_START = 3;
const GLOW_SHORE_END = 8;
const GLOW_STRENGTH = 0.35;
const DEFAULT_REFLECTION_SCALE = 0.5;
const SKY_DAY_GAIN = 1.5;
const SKY_NIGHT_GAIN = 4;

type SurfaceAt = (t: Node<'float'>) => Node<'vec3'>;

class WaterMaterial extends MeshStandardNodeMaterial {
  constructor(
    private readonly environmentGain: Node<'float'>,
    private readonly surfaceAt: SurfaceAt,
  ) {
    super({ roughness: ROUGHNESS, metalness: 0 });
    this.positionNode = surfaceAt(time);
  }

  override setupPosition(builder: NodeBuilder): Node {
    const local = super.setupPosition(builder);
    if (needsPreviousData(builder)) positionPrevious.assign(this.surfaceAt(time.sub(deltaTime)));
    return local;
  }

  // The scene environment is dimmed globally; without the reflector the water needs some of the sky back.
  override setupEnvironment(builder: NodeBuilder): EnvironmentNode | null {
    const sceneEnvironment = (builder as NodeBuilder & { environmentNode: TextureNode | null }).environmentNode;
    if (this.envNode || !sceneEnvironment?.isTextureNode) return super.setupEnvironment(builder);
    return new EnvironmentNode(pmremTexture(sceneEnvironment.value).mul(this.environmentGain));
  }
}

const unit = (direction: readonly [number, number]) => {
  const size = Math.hypot(direction[0], direction[1]);
  return vec2(direction[0] / size, direction[1] / size);
};

function gridFade(offset: Node<'vec2'>): Node<'float'> {
  return float(1).sub(smoothstep(GRID_FADE_START, GRID_FADE_END, max(abs(offset.x), abs(offset.y)).div(GRID_RADIUS)));
}

function swell(xz: Node<'vec2'>, t: Node<'float'>, cameraDistance: Node<'float'>, weight: Node<'float'>) {
  let height: Node<'float'> = float(0);
  let offset: Node<'vec2'> = vec2(0, 0);
  let slope: Node<'vec2'> = vec2(0, 0);
  for (const { wavelength, amplitude, steepness, direction } of SWELL) {
    const k = (2 * Math.PI) / wavelength;
    const along = unit(direction);
    const band = float(1).sub(smoothstep(wavelength * SWELL_BAND_START, wavelength * SWELL_BAND_END, cameraDistance));
    const a = band.mul(weight).mul(amplitude);
    const phase = dot(along, xz).mul(k).sub(t.mul(Math.sqrt(GRAVITY * k)));
    const s = phase.sin();
    height = height.add(a.mul(phase.cos()));
    offset = offset.sub(along.mul(a.mul(s).mul(steepness)));
    slope = slope.sub(along.mul(a.mul(s).mul(k)));
  }
  return { height, offset, slope };
}

function surf(distance: Node<'float'>, gradient: Node<'vec2'>, exposure: Node<'float'>, t: Node<'float'>, along: Node<'float'>) {
  const d = max(distance, 0);
  const k = (2 * Math.PI) / SURF_WAVELENGTH;
  const shoal = exp(d.negate().div(SURF_SHOALING_DEPTH));
  const spatial = d.add(float(1).sub(shoal).mul(SURF_SHOALING * SURF_SHOALING_DEPTH)).mul(k);
  const phase = spatial.add(t.mul((2 * Math.PI) / SURF_PERIOD)).add(along);
  const a = shoal
    .mul(SURF_GROWTH)
    .add(1)
    .mul(SURF_AMPLITUDE)
    .mul(smoothstep(0, SURF_BREAK, d))
    .mul(float(1).sub(smoothstep(SURF_REACH_START, SURF_REACH_END, d)))
    .mul(exposure);
  const steepness = mix(float(SURF_STEEPNESS_OFFSHORE), float(SURF_STEEPNESS_BREAKING), exp(d.negate().div(SURF_BREAK)));
  const s = phase.sin();
  const crest = a.mul(SURF_CREST_SHARE);
  return {
    phase,
    height: crest.mul(phase.cos()).add(a.mul(1 - SURF_CREST_SHARE)),
    offset: gradient.mul(crest.mul(s).mul(steepness)).negate(),
    slope: gradient.mul(crest.mul(s).mul(shoal.mul(SURF_SHOALING).add(1).mul(k))).negate(),
  };
}

function swash(xz: Node<'vec2'>, exposure: Node<'float'>, t: Node<'float'>, along: Node<'float'>) {
  const cycle = t.div(SURF_PERIOD).add(along.div(2 * Math.PI));
  const s = fract(cycle);
  const variation = mx_noise_float(vec3(xz.mul(SWASH_RUNUP_SCALE), floor(cycle).mul(0.71))).mul(0.5).add(0.5);
  const runup = variation.mul(SWASH_RUNUP_SPREAD).add(1 - SWASH_RUNUP_SPREAD).mul(SWASH_RUNUP).mul(exposure);
  const backwash = exposure.mul(SWASH_BACKWASH);
  const edge = backwash.sub(backwash.add(runup).mul(sin(s.sqrt().mul(Math.PI))));
  const wet = select(s.lessThan(SWASH_PEAK), edge, mix(runup.negate(), edge, smoothstep(SWASH_DRY_START, SWASH_DRY_END, s)));
  return { edge, covered: min(edge, wet) };
}

function alongPhase(xz: Node<'vec2'>): Node<'float'> {
  return mx_noise_float(xz.mul(ALONG_SCALE)).mul(ALONG_PHASE);
}

function foamBreakup(xz: Node<'vec2'>): Node<'float'> {
  return smoothstep(FOAM_BREAKUP_LOW, FOAM_BREAKUP_HIGH, mx_noise_float(vec3(xz.mul(FOAM_BREAKUP_SCALE), time.mul(FOAM_BREAKUP_SPEED))));
}

function detailSlope(xz: Node<'vec2'>): Node<'vec2'> {
  let slope: Node<'vec2'> = mx_noise_vec3(vec3(xz.mul(RIPPLE_SCALE), time.mul(RIPPLE_SPEED))).xy.mul(RIPPLE_SLOPE);
  for (const { wavelength, slope: amplitude, direction } of DETAIL_WAVES) {
    const along = unit(direction);
    const k = (2 * Math.PI) / wavelength;
    const phase = dot(along, xz).mul(k).sub(time.mul(Math.sqrt(GRAVITY * k)));
    slope = slope.add(along.mul(phase.cos().mul(amplitude)));
  }
  return slope;
}

function createSurface(shore: DataTexture, area: Shore): SurfaceAt & { gradient: Node<'vec2'> } {
  const follow = attribute<'float'>('follow', 'float');
  const xz = positionGeometry.xz.add(mix(modelPosition.xz, followOrigin(GRID_STEP), follow));
  const distance = shoreDistanceAt(shore, area, xz);
  const exposure = shoreExposure(shore, area, xz);
  const texel = area.texelMeters;
  const rawGradient = vec2(
    shoreDistanceAt(shore, area, xz.add(vec2(texel, 0))).sub(distance),
    shoreDistanceAt(shore, area, xz.add(vec2(0, texel))).sub(distance),
  );
  const gradient = rawGradient.div(max(length(rawGradient), 1e-3));
  const fade = gridFade(positionGeometry.xz).mul(follow);
  const cameraDistance = length(xz.sub(cameraPosition.xz));
  const along = alongPhase(xz);
  const swellWeight = smoothstep(SWELL_CALM_START, SWELL_CALM_END, distance);
  const beach = beachHeight(distance, exposure).sub(modelPosition.y).add(FILM).sub(float(1).sub(exposure).mul(SHELTER_SINK));

  const surfaceAt = (t: Node<'float'>): Node<'vec3'> => {
    const open = swell(xz, t, cameraDistance, swellWeight);
    const breaking = surf(distance, gradient, exposure, t, along);
    const { covered } = swash(xz, exposure, t, along);
    const film = beach.sub(max(covered.sub(distance), 0).mul(FILM_EDGE_SLOPE));
    const height = max(open.height.add(breaking.height).mul(fade), film);
    const offset = open.offset.add(breaking.offset).mul(fade);
    return vec3(
      xz.x.add(offset.x).sub(modelPosition.x),
      positionGeometry.y.add(height.mul(follow)),
      xz.y.add(offset.y).sub(modelPosition.z),
    );
  };
  return Object.assign(surfaceAt, { gradient });
}

function createGeometry(size: number, cells: number): BufferGeometry {
  const { positions, indices } = followGrid(cells, GRID_RADIUS, GRID_STEP);
  const nearCount = positions.length / 3;
  const half = size / 2;
  positions.push(-half, -FAR_DROP, -half, half, -FAR_DROP, -half, -half, -FAR_DROP, half, half, -FAR_DROP, half);
  indices.push(nearCount, nearCount + 2, nearCount + 1, nearCount + 1, nearCount + 2, nearCount + 3);
  const follow = new Float32Array(nearCount + 4).fill(1, 0, nearCount);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(positions.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute('follow', new BufferAttribute(follow, 1));
  geometry.setIndex(new BufferAttribute(new Uint32Array(indices), 1));
  return geometry;
}

interface Water {
  group: Group;
  setReflections(enabled: boolean): void;
  setReflectionScale(scale: number): void;
  setCells(cells: number): void;
}

export function createWater(shore: DataTexture, area: Shore, size: number, assets: SceneryAssets, cells: number): Water {
  const surfaceAt = createSurface(shore, area);
  const shoreGradient = varying(surfaceAt.gradient, 'vShoreGradient');

  const xz = positionWorld.xz;
  const distance = shoreDistanceAt(shore, area, xz).toVar();
  const exposure = shoreExposure(shore, area, xz).toVar();
  const fade = gridFade(xz.sub(followOrigin(GRID_STEP))).toVar();
  const cameraDistance = length(xz.sub(cameraPosition.xz)).toVar();

  const shoreState = Fn(() => {
    const state = vec4(0, 0, 0, 0).toVar();
    If(distance.lessThan(SURF_REACH_END), () => {
      const along = alongPhase(xz);
      const breaking = surf(distance, normalize(shoreGradient), exposure, time, along);
      const { edge } = swash(xz, exposure, time, along);
      const breakup = foamBreakup(xz);
      const fromEdge = distance.sub(edge);
      const boreZone = smoothstep(0, BORE_ONSET, fromEdge).mul(float(1).sub(smoothstep(SURF_BREAK * BORE_END_START, SURF_BREAK * BORE_END_END, distance)));
      const bore = boreZone.mul(exp(fract(breaking.phase.div(2 * Math.PI)).mul(-BORE_DECAY)));
      const edgeLine = smoothstep(0, EDGE_FOAM_INNER, fromEdge).mul(float(1).sub(smoothstep(EDGE_FOAM_INNER, EDGE_FOAM_WIDTH, fromEdge)));
      const sheltered = float(1).sub(exposure).mul(float(1).sub(smoothstep(0, SHELTER_FOAM_WIDTH, distance))).mul(SHELTER_FOAM_STRENGTH);
      const foam = bore.add(edgeLine).mul(exposure).add(sheltered).mul(breakup);
      const sheen = exposure.mul(float(1).sub(smoothstep(edge.sub(SHEEN_BLEND), edge, distance)));
      state.assign(vec4(min(foam, 1), sheen, breaking.slope.mul(fade)));
    });
    return state;
  })().toVar();
  const foam = shoreState.x.mul(nightFactor.mul(-FOAM_NIGHT_DIM).add(1)).mul(FOAM_STRENGTH).toVar();
  const sheen = shoreState.y.toVar();

  const open = swell(xz, time, cameraDistance, smoothstep(SWELL_CALM_START, SWELL_CALM_END, distance));
  const calm = smoothstep(0, DETAIL_CALM_DISTANCE, distance).mul(float(1).sub(sheen)).mul(float(1).sub(foam));
  const slope = open.slope.add(detailSlope(xz)).mul(calm).add(shoreState.zw).toVar();
  const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
  const toCamera = normalize(cameraPosition.sub(positionWorld));
  const schlick = float(1 - FRESNEL_F0).mul(pow(float(1).sub(max(dot(normal, toCamera), 0)), 5)).add(FRESNEL_F0).toVar();
  const fresnel = min(schlick, mix(float(REFLECTION_DAY_CAP), float(1), nightFactor))
    .mul(mix(float(REFLECTION_DAY_STRENGTH), float(REFLECTION_NIGHT_STRENGTH), nightFactor))
    .mul(mix(float(1), float(SHEEN_REFLECTION), sheen))
    .toVar();

  const depth = max(positionWorld.y.sub(beachHeight(distance, exposure)), 0).toVar();
  const refracted = refract(toCamera.negate(), normal, IOR_AIR_WATER);
  const path = depth.div(max(refracted.y.negate(), MIN_REFRACTED_DIP)).toVar();
  const haze = float(1).sub(exp(path.mul(-SCATTER_DENSITY))).toVar();
  const inscatter = mix(
    mix(color(palette.oceanShallow), color(palette.ocean), smoothstep(0, SCATTER_MID_DEPTH, depth)),
    color(palette.oceanDeep),
    smoothstep(SCATTER_MID_DEPTH, SCATTER_DEEP_DEPTH, depth),
  );
  const body = Fn(() => {
    const result = inscatter.toVar();
    If(haze.lessThan(BED_VISIBLE_HAZE), () => {
      const bedXZ = xz.add(refracted.xz.mul(path));
      const bed = wetSandAlbedo(assets, bedXZ).mul(caustics(bedXZ, depth).add(1));
      const transmitted = bed.mul(exp(vec3(...EXTINCTION).mul(path.negate())));
      result.assign(mix(transmitted, inscatter, haze));
    });
    return result;
  })().toVar();

  const crest = positionWorld.y.sub(modelPosition.y);
  const glow = color(palette.oceanShallow)
    .mul(smoothstep(GLOW_LOW, GLOW_HIGH, crest))
    .mul(smoothstep(GLOW_SHORE_START, GLOW_SHORE_END, distance))
    .mul(float(1).sub(schlick))
    .mul(float(1).sub(foam))
    .mul(float(1).sub(nightFactor))
    .mul(GLOW_STRENGTH);
  const scatter = body
    .mul(SCATTER_STRENGTH)
    .mul(float(1).sub(nightFactor))
    .mul(float(1).sub(schlick))
    .mul(float(1).sub(foam))
    .add(glow);

  const reflectorOff = uniform(0);
  const material = new WaterMaterial(mix(float(1), mix(float(SKY_DAY_GAIN), float(SKY_NIGHT_GAIN), nightFactor), reflectorOff), surfaceAt);
  excludeFromScreenSpaceReflections(material);
  material.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz;
  material.roughnessNode = mix(mix(float(ROUGHNESS), float(SHEEN_ROUGHNESS), sheen), float(FOAM_ROUGHNESS), foam);
  const unreflectedColor = mix(body, color(palette.cream), foam);
  const reflectedColor = mix(body.mul(float(1).sub(fresnel)), color(palette.cream), foam);

  const reflection = reflector({ resolutionScale: DEFAULT_REFLECTION_SCALE });
  reflection.uvNode = reflection.uvNode!.add(normal.xz.mul(REFLECTION_DISTORTION));
  const reflectedEmissive = scatter.add(reflection.rgb.mul(fresnel).mul(float(1).sub(foam)));

  let reflecting: boolean | null = null;
  const applyReflections = (enabled: boolean) => {
    if (enabled === reflecting) return;
    reflecting = enabled;
    material.colorNode = enabled ? reflectedColor : unreflectedColor;
    material.emissiveNode = enabled ? reflectedEmissive : scatter;
    reflectorOff.value = enabled ? 0 : 1;
    material.needsUpdate = true;
  };
  applyReflections(true);

  const mesh = new Mesh(createGeometry(size, cells), material);
  mesh.frustumCulled = false;
  const group = new Group();
  group.add(mesh);
  reflection.target.rotation.x = -Math.PI / 2;
  group.add(reflection.target);

  return {
    group,
    setReflections: applyReflections,
    setReflectionScale: (scale) => {
      reflection.reflector.resolutionScale = scale;
    },
    setCells: (next) => {
      mesh.geometry.dispose();
      mesh.geometry = createGeometry(size, next);
    },
  };
}
