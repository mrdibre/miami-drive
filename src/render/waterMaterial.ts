import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  Mesh,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  RedFormat,
  UnsignedByteType,
} from 'three/webgpu';
import {
  cameraPosition,
  cameraViewMatrix,
  color,
  dot,
  float,
  max,
  mix,
  mx_noise_float,
  mx_noise_vec3,
  normalize,
  positionWorld,
  pow,
  reflector,
  sin,
  smoothstep,
  texture,
  time,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { palette } from '../theme/palette';
import type { CityData } from '../world/cityData';
import { nightFactor } from './timeUniforms';

type Shore = CityData['shore'];

const GRAVITY = 9.81;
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
const SHALLOW_DISTANCE = 15;
const DEEP_DISTANCE = 120;
const ROUGHNESS = 0.06;
const FRESNEL_F0 = 0.02;
const REFLECTION_DAY_STRENGTH = 0.2;
const REFLECTION_NIGHT_STRENGTH = 0.6;
const REFLECTION_RESOLUTION = 0.5;
const REFLECTION_DISTORTION = 0.03;
const FOAM_WIDTH = 6;
const FOAM_LAP_SPEED = 0.8;
const FOAM_ALONG_SCALE = 0.02;
const FOAM_ALONG_PHASE = 6;
const FOAM_BREAKUP_SCALE = 0.35;
const FOAM_BREAKUP_SPEED = 0.15;
const FOAM_STRENGTH = 0.9;
const FOAM_NIGHT_DIM = 0.6;

export function createShoreTexture(shore: Shore): DataTexture {
  const shoreTexture = new DataTexture(shore.data, shore.width, shore.height, RedFormat, UnsignedByteType);
  shoreTexture.magFilter = LinearFilter;
  shoreTexture.minFilter = LinearFilter;
  shoreTexture.wrapS = ClampToEdgeWrapping;
  shoreTexture.wrapT = ClampToEdgeWrapping;
  shoreTexture.needsUpdate = true;
  return shoreTexture;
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

export function createWater(shore: DataTexture, area: Shore, size: number): { mesh: Mesh; setReflections(enabled: boolean): void } {
  const extent = vec2(area.width * area.texelMeters, area.height * area.texelMeters);
  const shoreUv = positionWorld.xz.sub(vec2(area.minX, area.minZ)).div(extent);
  const distance = texture(shore, shoreUv).r.mul(255).sub(128).mul(2).toVar();

  const slope = waveSlope(positionWorld.xz, smoothstep(0, CALM_DISTANCE, distance)).toVar();
  const normal = normalize(vec3(slope.x.negate(), 1, slope.y.negate())).toVar();
  const toCamera = normalize(cameraPosition.sub(positionWorld));
  const schlick = float(1 - FRESNEL_F0).mul(pow(float(1).sub(max(dot(normal, toCamera), 0)), 5)).add(FRESNEL_F0);
  const fresnel = schlick.mul(mix(float(REFLECTION_DAY_STRENGTH), float(REFLECTION_NIGHT_STRENGTH), nightFactor)).toVar();

  const body = mix(
    mix(color(palette.oceanShallow), color(palette.ocean), smoothstep(0, SHALLOW_DISTANCE, distance)),
    color(palette.oceanDeep),
    smoothstep(SHALLOW_DISTANCE, DEEP_DISTANCE, distance),
  );

  const along = mx_noise_float(positionWorld.xz.mul(FOAM_ALONG_SCALE)).mul(FOAM_ALONG_PHASE);
  const lap = sin(time.mul(FOAM_LAP_SPEED).add(along));
  const foamWidth = lap.mul(0.35).add(0.65).mul(FOAM_WIDTH);
  const band = float(1).sub(smoothstep(foamWidth.mul(0.5), foamWidth, distance));
  const breakup = smoothstep(-0.35, 0.1, mx_noise_float(vec3(positionWorld.xz.mul(FOAM_BREAKUP_SCALE), time.mul(FOAM_BREAKUP_SPEED))));
  const foam = band.mul(breakup).mul(nightFactor.mul(-FOAM_NIGHT_DIM).add(1)).mul(FOAM_STRENGTH).toVar();

  const material = new MeshStandardNodeMaterial({ roughness: ROUGHNESS, metalness: 0 });
  material.colorNode = mix(body.mul(float(1).sub(fresnel)), color(palette.cream), foam);
  material.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz;

  const reflection = reflector({ resolutionScale: REFLECTION_RESOLUTION });
  reflection.uvNode = reflection.uvNode!.add(normal.xz.mul(REFLECTION_DISTORTION));
  const reflected = reflection.rgb.mul(fresnel).mul(float(1).sub(foam));
  material.emissiveNode = reflected;

  const mesh = new Mesh(new PlaneGeometry(size, size), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.add(reflection.target);

  return {
    mesh,
    setReflections(enabled) {
      material.emissiveNode = enabled ? reflected : null;
      material.needsUpdate = true;
    },
  };
}
