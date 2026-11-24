import { Color, RenderPipeline, type Node, type PerspectiveCamera, type Scene, type WebGPURenderer } from 'three/webgpu';
import { dot, float, mix, pass, smoothstep, uniform, vec3, vec4 } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { palette } from '../theme/palette';
import type { LightingState } from '../world/lighting';

export interface PostProcessing {
  render(): void;
  update(state: LightingState): void;
  setBloom(enabled: boolean): void;
}

const BLOOM_RADIUS = 0.4;
const BLOOM_THRESHOLD = 0.85;
const LUMA_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const CINEMATIC_TINT = vec3(1.08, 0.98, 0.9);
const CINEMATIC_SATURATION = 1.2;
const CINEMATIC_SHADOW_LIFT = 0.02;
const NIGHT_SHADOW_TINT = vec3(0.8, 0.85, 1.2);
const NIGHT_SATURATION = 0.95;

export function createPostProcessing(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): PostProcessing {
  const neutralWeight = uniform(1);
  const cinematicWeight = uniform(0);
  const nightWeight = uniform(0);
  const shadowLift = uniform(new Color(palette.violet));

  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode();
  const bloomNode = bloom(sceneColor, 0, BLOOM_RADIUS, BLOOM_THRESHOLD);

  const grade = (input: Node<'vec3'>) => {
    const luma = dot(input, LUMA_WEIGHTS);
    const adjustSaturation = (amount: number) => mix(vec3(luma), input, float(amount));

    const cinematic = mix(adjustSaturation(CINEMATIC_SATURATION).mul(CINEMATIC_TINT), shadowLift, float(CINEMATIC_SHADOW_LIFT).mul(float(1).sub(luma).max(0)));
    const nightTint = mix(NIGHT_SHADOW_TINT, vec3(1), smoothstep(0.2, 1.0, luma));
    const night = adjustSaturation(NIGHT_SATURATION).mul(nightTint);

    return input.mul(neutralWeight).add(cinematic.mul(cinematicWeight)).add(night.mul(nightWeight));
  };

  const pipeline = new RenderPipeline(renderer);

  const setBloom = (enabled: boolean) => {
    const color = enabled ? sceneColor.add(bloomNode) : sceneColor;
    pipeline.outputNode = vec4(grade(color.rgb), color.a);
    pipeline.needsUpdate = true;
  };
  setBloom(true);

  return {
    render: () => pipeline.render(),
    update: (state) => {
      bloomNode.strength.value = state.bloomStrength;
      neutralWeight.value = state.grade.neutral;
      cinematicWeight.value = state.grade.cinematic;
      nightWeight.value = state.grade.night;
    },
    setBloom,
  };
}
