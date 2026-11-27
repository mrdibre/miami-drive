import {
  PassNode,
  RenderPipeline,
  UnsignedByteType,
  type Node,
  type NodeFrame,
  type PerspectiveCamera,
  type Scene,
  type TextureNode,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  color,
  convertToTexture,
  packNormalToRGB,
  dot,
  float,
  metalness,
  mix,
  mrt,
  normalView,
  output,
  pass,
  roughness,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import TRAANode from 'three/addons/tsl/display/TRAANode.js';
import { palette } from '../../shared/theme/palette';
import type { LightingState } from '../environment';

export type Antialias = 'msaa' | 'traa';

export interface PostProcessing {
  render(): void;
  update(state: LightingState): void;
  setBloom(enabled: boolean): void;
  setAntialias(mode: Antialias): void;
  resetHistory(): void;
}

const MSAA_SAMPLES = 4;
const BLOOM_RADIUS = 0.4;
const BLOOM_THRESHOLD = 0.85;
const LUMA_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const CINEMATIC_TINT = vec3(1.08, 0.98, 0.9);
const CINEMATIC_SATURATION = 1.2;
const CINEMATIC_SHADOW_LIFT = 0.02;
const NIGHT_SHADOW_TINT = vec3(0.8, 0.85, 1.2);
const NIGHT_SATURATION = 0.95;

class ResettableTRAANode extends TRAANode {
  resetHistory() {
    // TRAA reseeds its history from the current frame whenever its size changes.
    (this as unknown as { setSize(width: number, height: number): void }).setSize(1, 1);
  }
}

// Drawn after TRAA, transparent effects get no accumulation to hide the jitter, so they render from the unjittered camera.
class UnjitteredPassNode extends PassNode {
  constructor(
    scene: Scene,
    private readonly perspective: PerspectiveCamera,
    options: ConstructorParameters<typeof PassNode>[3],
  ) {
    super(PassNode.COLOR, scene, perspective, options);
  }

  override updateBefore(frame: NodeFrame) {
    const { view } = this.perspective;
    if (!view?.enabled) return super.updateBefore(frame);
    view.enabled = false;
    this.perspective.updateProjectionMatrix();
    const result = super.updateBefore(frame);
    view.enabled = true;
    this.perspective.updateProjectionMatrix();
    return result;
  }
}

function createMsaaChain(scene: Scene, camera: PerspectiveCamera): TextureNode {
  return pass(scene, camera, { samples: MSAA_SAMPLES }).getTextureNode();
}

function createTraaChain(scene: Scene, camera: PerspectiveCamera): { color: TextureNode; traa: ResettableTRAANode } {
  const scenePass = pass(scene, camera, { samples: 0 });
  scenePass.transparent = false;
  scenePass.setMRT(
    mrt({
      output,
      normal: packNormalToRGB(normalView),
      velocity,
      metalrough: vec2(metalness, roughness),
    }),
  );
  scenePass.getTexture('normal').type = UnsignedByteType;
  scenePass.getTexture('metalrough').type = UnsignedByteType;

  const lit = scenePass.getTextureNode();
  const traa = new ResettableTRAANode(lit, scenePass.getTextureNode('depth'), scenePass.getTextureNode('velocity'), camera);

  const effectsPass = new UnjitteredPassNode(scene, camera, { samples: 0, depthTexture: scenePass.renderTarget.depthTexture! });
  effectsPass.opaque = false;
  effectsPass.autoClearDepth = false;
  const effects = effectsPass.getTextureNode();

  const resolved = traa.rgb.mul(effects.a.oneMinus()).add(effects.rgb);
  return { color: convertToTexture(vec4(resolved, 1)), traa };
}

export function createPostProcessing(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): PostProcessing {
  const neutralWeight = uniform(1);
  const cinematicWeight = uniform(0);
  const nightWeight = uniform(0);
  const shadowLift = color(palette.violet);

  const withBloom = (sceneColor: TextureNode) => ({ sceneColor, bloomNode: bloom(sceneColor, 0, BLOOM_RADIUS, BLOOM_THRESHOLD) });
  const traaChain = createTraaChain(scene, camera);
  const chains: Record<Antialias, ReturnType<typeof withBloom>> = {
    msaa: withBloom(createMsaaChain(scene, camera)),
    traa: withBloom(traaChain.color),
  };

  const grade = (input: Node<'vec3'>) => {
    const luma = dot(input, LUMA_WEIGHTS);
    const adjustSaturation = (amount: number) => mix(vec3(luma), input, float(amount));

    const cinematic = mix(adjustSaturation(CINEMATIC_SATURATION).mul(CINEMATIC_TINT), shadowLift, float(CINEMATIC_SHADOW_LIFT).mul(float(1).sub(luma).max(0)));
    const nightTint = mix(NIGHT_SHADOW_TINT, vec3(1), smoothstep(0.2, 1.0, luma));
    const night = adjustSaturation(NIGHT_SATURATION).mul(nightTint);

    return input.mul(neutralWeight).add(cinematic.mul(cinematicWeight)).add(night.mul(nightWeight));
  };

  const pipeline = new RenderPipeline(renderer);
  let bloomEnabled = true;
  let antialias: Antialias = 'traa';

  const rebuild = () => {
    const { sceneColor, bloomNode } = chains[antialias];
    const output = bloomEnabled ? sceneColor.add(bloomNode) : sceneColor;
    pipeline.outputNode = vec4(grade(output.rgb), output.a);
    pipeline.needsUpdate = true;
  };
  rebuild();

  return {
    render: () => pipeline.render(),
    update: (state) => {
      for (const { bloomNode } of Object.values(chains)) bloomNode.strength.value = state.bloomStrength;
      neutralWeight.value = state.grade.neutral;
      cinematicWeight.value = state.grade.cinematic;
      nightWeight.value = state.grade.night;
    },
    setBloom: (enabled) => {
      bloomEnabled = enabled;
      rebuild();
    },
    setAntialias: (mode) => {
      if (mode === antialias) return;
      antialias = mode;
      traaChain.traa.resetHistory();
      rebuild();
    },
    resetHistory: () => traaChain.traa.resetHistory(),
  };
}
