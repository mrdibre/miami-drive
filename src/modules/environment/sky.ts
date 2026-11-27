import {
  CubeCamera,
  CubeRenderTarget,
  DirectionalLight,
  HalfFloatType,
  HemisphereLight,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  MathUtils,
  PMREMGenerator,
  Scene,
  Vector3,
  type Node,
  type PerspectiveCamera,
  type UniformNode,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  cameraPosition,
  color,
  densityFogFactor,
  dot,
  float,
  floor,
  fog,
  fract,
  max,
  mix,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  step,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import type { GameClock } from '../../shared/time/gameClock';
import { gameHour, nightFactor } from '../../shared/time/timeUniforms';
import { palette } from '../../shared/theme/palette';
import { lightingAt, type LightingState } from './lighting';
import { sunPosition } from './solar';

export interface Sky {
  readonly state: LightingState;
  readonly sunElevationDeg: number;
  readonly shadowMapSize: number | null;
  update(clock: GameClock): void;
  setShadows(enabled: boolean): void;
  setShadowMapSize(size: 1024 | 2048 | 4096): void;
}

const DOME_SCALE = 2500;
const LIGHT_DISTANCE = 300;
const MOON_MIN_ELEVATION_RAD = (25 * Math.PI) / 180;
const DEFAULT_SHADOW_MAP_SIZE = 2048;
const SHADOW_BIAS = -0.0001;
const NORMAL_BIAS_TEXELS = 1;
const STAR_CELLS = 400;
const STAR_THRESHOLD = 0.9985;
const STAR_BRIGHTNESS = 0.6;
// The environment is faint, so a small cube is enough; PMREMGenerator's own targets never go below 256, which costs several milliseconds of GPU per bake.
const ENV_SIZE = 64;
const PMREM_ROUGHEST_SIZE = 8;
const ENV_REBAKE_DEGREES = 1;
const ENV_REBAKE_MS = 1000;
// The raw Preetham sky is HDR; at full strength its irradiance stacks on the hemisphere light and washes daytime out.
const ENVIRONMENT_INTENSITY = 0.1;

const NIGHT_OVERLAY_FULL_DEG = -10;

function nightOverlayAmount(sunElevationDeg: number): number {
  return 1 - MathUtils.smoothstep(sunElevationDeg, NIGHT_OVERLAY_FULL_DEG, 2);
}

function createSkyDome(amount: UniformNode<'float'>, withStars: boolean): SkyMesh {
  const dome = new SkyMesh();
  dome.scale.setScalar(DOME_SCALE);
  dome.mieCoefficient.value = 0.005;
  dome.mieDirectionalG.value = 0.8;
  dome.cloudCoverage.value = 0.25;

  const direction = normalize(positionWorld.sub(cameraPosition));
  const up = max(direction.y, 0);
  let night = mix(color(palette.nightHorizon), color(palette.nightSky), smoothstep(0, 0.6, up));
  if (withStars) {
    const cell = floor(direction.mul(STAR_CELLS));
    const noise = fract(sin(dot(cell, vec3(12.9898, 78.233, 45.164))).mul(43758.5453));
    const star = step(STAR_THRESHOLD, noise).mul(smoothstep(0.02, 0.15, up)).mul(STAR_BRIGHTNESS);
    night = night.add(vec3(star));
  }
  const day = dome.material.colorNode as Node<'vec4'>;
  dome.material.colorNode = vec4(day.rgb.add(night.mul(amount)), float(1));
  return dome;
}

// Mirrors PMREMGenerator's own target allocation, at a size it would not choose.
function createEnvironmentTarget(): CubeRenderTarget {
  const target = new CubeRenderTarget(ENV_SIZE, { minFilter: LinearMipmapLinearFilter, generateMipmaps: false, type: HalfFloatType, colorSpace: LinearSRGBColorSpace, depthBuffer: false });
  const mipmaps = [];
  for (let size = ENV_SIZE; size >= PMREM_ROUGHEST_SIZE; size >>= 1) mipmaps.push({ width: size, height: size });
  Object.assign(target.texture, { name: 'PMREM', isPMREMTexture: true, mipmaps });
  return target;
}

function moonDirection(sun: Vector3, target: Vector3): Vector3 {
  target.copy(sun).negate();
  const horizontal = Math.hypot(target.x, target.z);
  const elevation = Math.max(Math.atan2(target.y, horizontal), MOON_MIN_ELEVATION_RAD);
  const scale = horizontal > 0 ? Math.cos(elevation) / horizontal : 0;
  return target.set(target.x * scale, Math.sin(elevation), target.z * scale);
}

export function createSky(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): Sky {
  renderer.shadowMap.enabled = true;

  const overlayAmount = uniform(0);
  const dome = createSkyDome(overlayAmount, true);
  scene.add(dome);

  const envScene = new Scene();
  const envDome = createSkyDome(overlayAmount, false);
  envDome.showSunDisc.value = 0;
  envScene.add(envDome);
  const envCapture = new CubeRenderTarget(ENV_SIZE, { type: HalfFloatType });
  const envCamera = new CubeCamera(0.1, 100, envCapture);
  const pmrem = new PMREMGenerator(renderer);
  const envTarget = createEnvironmentTarget();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = ENVIRONMENT_INTENSITY;
  let baked = false;
  let bakedElevationDeg = 0;
  let bakedAt = Number.NEGATIVE_INFINITY;

  const light = new DirectionalLight();
  light.shadow.mapSize.setScalar(DEFAULT_SHADOW_MAP_SIZE);
  light.shadow.bias = SHADOW_BIAS;
  const createShadowNode = () => {
    const node = new CSMShadowNode(light, { cascades: 3, maxFar: 400, mode: 'practical', lightMargin: 200 });
    node.fade = true;
    return node;
  };
  let shadowNode = createShadowNode();
  light.shadow.shadowNode = shadowNode;
  light.castShadow = true;
  scene.add(light, light.target);

  const ambient = new HemisphereLight();
  scene.add(ambient);

  const fogColor = uniform(color(palette.blush));
  const fogDensity = uniform(0);
  scene.fogNode = fog(fogColor, densityFogFactor(fogDensity));

  const sunDirection = new Vector3();
  const lightDirection = new Vector3();
  let state = lightingAt(90);
  let sunElevationDeg = 90;

  const rebakeEnvironment = (now: number) => {
    envCamera.update(renderer, envScene);
    pmrem.fromCubemap(envCapture.texture, envTarget);
    baked = true;
    bakedElevationDeg = sunElevationDeg;
    bakedAt = now;
  };

  return {
    get state() {
      return state;
    },
    get sunElevationDeg() {
      return sunElevationDeg;
    },
    get shadowMapSize() {
      return light.castShadow ? light.shadow.mapSize.width : null;
    },
    update(clock) {
      const sun = sunPosition(clock.dayOfYear, clock.hour);
      sunElevationDeg = sun.elevationDeg;
      state = lightingAt(sunElevationDeg);
      sunDirection.set(sun.direction.x, sun.direction.y, sun.direction.z);

      for (const skyDome of [dome, envDome]) {
        skyDome.sunPosition.value.copy(sunDirection);
        skyDome.turbidity.value = state.turbidity;
        skyDome.rayleigh.value = state.rayleigh;
      }
      overlayAmount.value = nightOverlayAmount(sunElevationDeg);
      dome.position.copy(camera.position);

      if (state.sunIntensity > 0) {
        lightDirection.copy(sunDirection);
        light.color.set(state.sunColor);
        light.intensity = state.sunIntensity;
      } else {
        moonDirection(sunDirection, lightDirection);
        light.color.set(palette.moonlight);
        light.intensity = state.moonIntensity;
      }
      light.target.position.copy(camera.position);
      light.position.copy(camera.position).addScaledVector(lightDirection, LIGHT_DISTANCE);
      // Shadow nodes cache per camera, so the water reflector's virtual camera would re-render every cascade; one manual update per frame avoids that.
      for (const cascade of shadowNode.lights) {
        if (!cascade.shadow) continue;
        cascade.shadow.autoUpdate = false;
        cascade.shadow.needsUpdate = true;
        const texel = (cascade.shadow.camera.right - cascade.shadow.camera.left) / cascade.shadow.mapSize.width;
        cascade.shadow.normalBias = NORMAL_BIAS_TEXELS * texel;
      }

      ambient.color.set(state.skyColor);
      ambient.groundColor.set(state.groundColor);
      ambient.intensity = state.ambientIntensity;
      fogColor.value.set(state.fogColor);
      fogDensity.value = state.fogDensity;
      renderer.toneMappingExposure = state.exposure;
      nightFactor.value = state.nightFactor;
      gameHour.value = clock.hour;

      const now = performance.now();
      const fullyNight = sunElevationDeg < NIGHT_OVERLAY_FULL_DEG && bakedElevationDeg < NIGHT_OVERLAY_FULL_DEG;
      const moved = !baked || (!fullyNight && Math.abs(sunElevationDeg - bakedElevationDeg) > ENV_REBAKE_DEGREES);
      if (moved && now - bakedAt >= ENV_REBAKE_MS) rebakeEnvironment(now);
    },
    setShadows(enabled) {
      if (enabled === light.castShadow) return;
      // Disabling shadows disposes the CSM node inside the light's shadow pipeline, so re-enabling needs a fresh one.
      if (enabled) {
        shadowNode = createShadowNode();
        light.shadow.shadowNode = shadowNode;
      }
      light.castShadow = enabled;
    },
    setShadowMapSize(size) {
      light.shadow.mapSize.setScalar(size);
      // Each cascade's ShadowNode calls shadowMap.setSize(mapSize) per render, which disposes the old target on a size change.
      for (const cascade of shadowNode.lights) cascade.shadow?.mapSize.setScalar(size);
    },
  };
}
