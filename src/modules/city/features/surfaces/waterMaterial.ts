import {
  type DataTexture,
  EnvironmentNode,
  Mesh,
  MeshStandardNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import {
  cameraPosition,
  cameraViewMatrix,
  color,
  dot,
  float,
  max,
  min,
  mix,
  mx_noise_float,
  mx_noise_vec3,
  normalize,
  pmremTexture,
  positionWorld,
  pow,
  reflector,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Node, NodeBuilder, TextureNode } from 'three/webgpu';
import { excludeFromScreenSpaceReflections } from '../../../../shared/render/screenSpaceReflections';
import { palette } from '../../../../shared/theme/palette';
import { shoreDistance, type Shore } from './shoreField';
import { nightFactor } from '../../../../shared/time/timeUniforms';

const GRAVITY = 9.81;
const DEFAULT_REFLECTION_SCALE = 0.5;
const WAVES = [
  { wavelength: 9, slope: 0.08, direction: [1, 0.35] },
  { wavelength: 5.3, slope: 0.06, direction: [-0.45, 1] },
  { wavelength: 3.1, slope: 0.045, direction: [0.8, -0.7] },
  { wavelength: 1.7, slope: 0.025, direction: [-0.9, -0.4] },
] as const;
const RIPPLE_SLOPE = 0.04;
const RIPPLE_SCALE = 0.9;
const RIPPLE_SPEED = 0.6;
const CALM_DISTANCE = 25;
const SHALLOW_DISTANCE = 55;
const DEEP_DISTANCE = 235;
const ROUGHNESS = 0.06;
const FRESNEL_F0 = 0.02;
const REFLECTION_DAY_STRENGTH = 0.2;
const REFLECTION_NIGHT_STRENGTH = 0.6;
const REFLECTION_DAY_CAP = 0.15;
const REFLECTION_DISTORTION = 0.03;
const FOAM_WIDTH = 11;
const FOAM_LAP_SPEED = 0.8;
const FOAM_LAP_BASE = 0.65;
const FOAM_LAP_AMPLITUDE = 0.35;
const FOAM_INNER_FRACTION = 0.5;
const FOAM_ALONG_SCALE = 0.02;
const FOAM_ALONG_PHASE = 6;
const FOAM_BREAKUP_SCALE = 0.35;
const FOAM_BREAKUP_SPEED = 0.15;
const FOAM_BREAKUP_LOW = -0.35;
const FOAM_BREAKUP_HIGH = 0.1;
const FOAM_STRENGTH = 0.9;
const FOAM_NIGHT_DIM = 0.6;
const SCATTER_STRENGTH = 0.25;
const SKY_DAY_GAIN = 1.5;
const SKY_NIGHT_GAIN = 4;

class WaterMaterial extends MeshStandardNodeMaterial {
  constructor(private readonly environmentGain: Node<'float'>) {
    super({ roughness: ROUGHNESS, metalness: 0 });
  }

  // The scene environment is dimmed globally; without the reflector the water needs some of the sky back.
  override setupEnvironment(builder: NodeBuilder): EnvironmentNode | null {
    const sceneEnvironment = (builder as NodeBuilder & { environmentNode: TextureNode | null }).environmentNode;
    if (this.envNode || !sceneEnvironment?.isTextureNode) return super.setupEnvironment(builder);
    return new EnvironmentNode(pmremTexture(sceneEnvironment.value).mul(this.environmentGain));
  }
}

function waveSlope(position: Node<'vec2'>, calm: Node<'float'>): Node<'vec2'> {
  let slope: Node<'vec2'> = mx_noise_vec3(vec3(position.mul(RIPPLE_SCALE), time.mul(RIPPLE_SPEED))).xy.mul(RIPPLE_SLOPE);
  for (const { wavelength, slope: amplitude, direction } of WAVES) {
    const length = Math.hypot(direction[0], direction[1]);
    const unit = vec2(direction[0] / length, direction[1] / length);
    const k = (2 * Math.PI) / wavelength;
    const phase = dot(unit, position).mul(k).sub(time.mul(Math.sqrt(GRAVITY * k)));
    slope = slope.add(unit.mul(phase.cos().mul(amplitude)));
  }
  return slope.mul(calm);
}

interface Water {
  mesh: Mesh;
  setReflections(enabled: boolean): void;
  setReflectionScale(scale: number): void;
}

export function createWater(shore: DataTexture, area: Shore, size: number): Water {
  const distance = shoreDistance(shore, area).toVar();

  const slope = waveSlope(positionWorld.xz, smoothstep(0, CALM_DISTANCE, distance)).toVar();
  const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
  const toCamera = normalize(cameraPosition.sub(positionWorld));
  const schlick = float(1 - FRESNEL_F0).mul(pow(float(1).sub(max(dot(normal, toCamera), 0)), 5)).add(FRESNEL_F0).toVar();
  const fresnel = min(schlick, mix(float(REFLECTION_DAY_CAP), float(1), nightFactor))
    .mul(mix(float(REFLECTION_DAY_STRENGTH), float(REFLECTION_NIGHT_STRENGTH), nightFactor))
    .toVar();

  const body = mix(
    mix(color(palette.oceanShallow), color(palette.ocean), smoothstep(0, SHALLOW_DISTANCE, distance)),
    color(palette.oceanDeep),
    smoothstep(SHALLOW_DISTANCE, DEEP_DISTANCE, distance),
  );

  const along = mx_noise_float(positionWorld.xz.mul(FOAM_ALONG_SCALE)).mul(FOAM_ALONG_PHASE);
  const lap = sin(time.mul(FOAM_LAP_SPEED).add(along));
  const foamWidth = lap.mul(FOAM_LAP_AMPLITUDE).add(FOAM_LAP_BASE).mul(FOAM_WIDTH);
  const band = float(1).sub(smoothstep(foamWidth.mul(FOAM_INNER_FRACTION), foamWidth, distance));
  const breakup = smoothstep(FOAM_BREAKUP_LOW, FOAM_BREAKUP_HIGH, mx_noise_float(vec3(positionWorld.xz.mul(FOAM_BREAKUP_SCALE), time.mul(FOAM_BREAKUP_SPEED))));
  const foam = band.mul(breakup).mul(nightFactor.mul(-FOAM_NIGHT_DIM).add(1)).mul(FOAM_STRENGTH).toVar();

  const reflectorOff = uniform(0);
  const material = new WaterMaterial(mix(float(1), mix(float(SKY_DAY_GAIN), float(SKY_NIGHT_GAIN), nightFactor), reflectorOff));
  excludeFromScreenSpaceReflections(material);
  const unreflectedColor = mix(body, color(palette.cream), foam);
  const reflectedColor = mix(body.mul(float(1).sub(fresnel)), color(palette.cream), foam);
  material.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz;

  const scatter = body
    .mul(SCATTER_STRENGTH)
    .mul(float(1).sub(nightFactor))
    .mul(float(1).sub(schlick))
    .mul(float(1).sub(foam));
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

  const mesh = new Mesh(new PlaneGeometry(size, size), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.add(reflection.target);

  return {
    mesh,
    setReflections: applyReflections,
    setReflectionScale: (scale) => {
      reflection.reflector.resolutionScale = scale;
    },
  };
}
