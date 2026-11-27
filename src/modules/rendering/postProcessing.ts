import {
  PassNode,
  RGFormat,
  RedFormat,
  RenderPipeline,
  UnsignedByteType,
  type Material,
  type Node,
  type NodeFrame,
  type PerspectiveCamera,
  type RTTNode,
  type Scene,
  type TextureNode,
  type UniformNode,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  color,
  convertToTexture,
  diffuseColor,
  dot,
  emissive,
  float,
  luminance,
  metalness,
  mix,
  mrt,
  normalView,
  output,
  packNormalToRGB,
  pass,
  roughness,
  rtt,
  sample,
  smoothstep,
  uniform,
  unpackRGBToNormal,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import TRAANode from 'three/addons/tsl/display/TRAANode.js';
import { palette } from '../../shared/theme/palette';
import type { LightingState } from '../environment';

export type Antialias = 'msaa' | 'traa';

export interface IndirectTunables {
  gtao: { radius: UniformNode<'float'>; thickness: UniformNode<'float'>; intensity: UniformNode<'float'> };
  ssgi: { radius: UniformNode<'float'>; thickness: UniformNode<'float'>; occlusion: UniformNode<'float'>; illumination: UniformNode<'float'> };
}

export interface PostProcessing {
  render(): void;
  update(state: LightingState): void;
  setBloom(enabled: boolean): void;
  setAntialias(mode: Antialias): void;
  setOcclusion(enabled: boolean): void;
  setIllumination(enabled: boolean): void;
  setOcclusionView(enabled: boolean): void;
  resetHistory(): void;
  readonly indirect: IndirectTunables;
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
const GTAO_RESOLUTION_SCALE = 0.5;
const GTAO_RADIUS = 2;
const GTAO_THICKNESS = 1;
const GTAO_INTENSITY = 1.5;
const SSGI_RESOLUTION_SCALE = 0.5;
const SSGI_SLICES = 2;
const SSGI_STEPS = 8;
const SSGI_RADIUS = 8;
const SSGI_THICKNESS = 1;
const SSGI_AO_INTENSITY = 1;
const SSGI_GI_INTENSITY = 4;
const MIN_LUMINANCE = 1e-4;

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

const isUnlit = (material: Material) => (material as { isMeshBasicNodeMaterial?: boolean }).isMeshBasicNodeMaterial === true || !(material as { lights?: boolean }).lights;

// rgb: albedo that receives bounced light; a: share of the pixel's light that AO must leave alone (emissive, or all of an unlit surface).
const surface = Fn(({ material }) => {
  if (isUnlit(material)) return vec4(0, 0, 0, 1);
  const emissiveShare = luminance(emissive).div(luminance(output.rgb).max(MIN_LUMINANCE)).clamp();
  return vec4(diffuseColor.rgb.mul(metalness.oneMinus()), emissiveShare);
});

function createMsaaChain(scene: Scene, camera: PerspectiveCamera): TextureNode {
  return pass(scene, camera, { samples: MSAA_SAMPLES }).getTextureNode();
}

function createIndirect(lit: TextureNode, depth: TextureNode, packedNormal: TextureNode, camera: PerspectiveCamera) {
  const normal = sample((uv) => unpackRGBToNormal(packedNormal.sample(uv).rgb));

  const gtao = ao(depth, normal, camera);
  gtao.resolutionScale = GTAO_RESOLUTION_SCALE;
  gtao.useTemporalFiltering = true;
  gtao.radius.value = GTAO_RADIUS;
  gtao.thickness.value = GTAO_THICKNESS;
  gtao.scale.value = GTAO_INTENSITY;
  const denoisedGtao = rtt(denoise(gtao.getTextureNode(), depth, normal, camera), null, null, {
    resolutionScale: GTAO_RESOLUTION_SCALE,
    type: UnsignedByteType,
    format: RedFormat,
  });

  const gi = ssgi(lit, depth, normal, camera);
  gi.resolutionScale = SSGI_RESOLUTION_SCALE;
  gi.sliceCount.value = SSGI_SLICES;
  gi.stepCount.value = SSGI_STEPS;
  gi.radius.value = SSGI_RADIUS;
  gi.thickness.value = SSGI_THICKNESS;
  gi.aoIntensity.value = SSGI_AO_INTENSITY;
  gi.giIntensity.value = SSGI_GI_INTENSITY;

  const tunables: IndirectTunables = {
    gtao: { radius: gtao.radius, thickness: gtao.thickness, intensity: gtao.scale },
    ssgi: { radius: gi.radius, thickness: gi.thickness, occlusion: gi.aoIntensity, illumination: gi.giIntensity },
  };

  const terms = (occlusion: boolean, illumination: boolean) => ({
    occlusion: !occlusion ? null : illumination ? gi.getAONode().r : denoisedGtao.r,
    illumination: illumination ? gi.getGINode().rgb : null,
  });

  return { terms, tunables };
}

function createTraaChain(scene: Scene, camera: PerspectiveCamera) {
  const scenePass = pass(scene, camera, { samples: 0 });
  scenePass.transparent = false;
  scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView), velocity, metalrough: vec2(metalness, roughness), surface: surface() }));
  // Default WebGPU limits allow 32 bytes of colour attachments per sample, so the two-channel targets drop their unused channels.
  scenePass.getTexture('normal').type = UnsignedByteType;
  scenePass.getTexture('velocity').format = RGFormat;
  Object.assign(scenePass.getTexture('metalrough'), { type: UnsignedByteType, format: RGFormat });
  scenePass.getTexture('surface').type = UnsignedByteType;

  const lit = scenePass.getTextureNode();
  const depth = scenePass.getTextureNode('depth');
  const surfaceTexture = scenePass.getTextureNode('surface');
  const indirect = createIndirect(lit, depth, scenePass.getTextureNode('normal'), camera);

  const compose = ({ occlusion, illumination }: ReturnType<typeof indirect.terms>) => {
    const occluded = occlusion ? lit.rgb.mul(occlusion.oneMinus().mul(surfaceTexture.a.oneMinus()).oneMinus()) : lit.rgb;
    return vec4(illumination ? occluded.add(surfaceTexture.rgb.mul(illumination)) : occluded, lit.a);
  };
  const composed: RTTNode = rtt(lit);
  const traa = new ResettableTRAANode(composed, depth, scenePass.getTextureNode('velocity'), camera);

  const effectsPass = new UnjitteredPassNode(scene, camera, { samples: 0, depthTexture: scenePass.renderTarget.depthTexture! });
  effectsPass.opaque = false;
  effectsPass.autoClearDepth = false;
  const effects = effectsPass.getTextureNode();

  const resolved = traa.rgb.mul(effects.a.oneMinus()).add(effects.rgb);

  const setIndirect = (occlusion: boolean, illumination: boolean) => {
    const terms = indirect.terms(occlusion, illumination);
    composed.node = compose(terms);
    return terms.occlusion;
  };

  return { color: convertToTexture(vec4(resolved, 1)), traa, setIndirect, tunables: indirect.tunables };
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
  let occlusion = false;
  let illumination = false;
  let occlusionView = false;

  const rebuild = () => {
    const occlusionTerm = traaChain.setIndirect(occlusion, illumination);
    traaChain.traa.resetHistory();
    if (occlusionView && antialias === 'traa') {
      pipeline.outputNode = vec4(vec3(occlusionTerm ?? float(1)), 1);
    } else {
      const { sceneColor, bloomNode } = chains[antialias];
      const output = bloomEnabled ? sceneColor.add(bloomNode) : sceneColor;
      pipeline.outputNode = vec4(grade(output.rgb), output.a);
    }
    pipeline.needsUpdate = true;
  };
  rebuild();

  const setAndRebuild =
    <T>(apply: (value: T) => void) =>
    (value: T) => {
      apply(value);
      rebuild();
    };

  return {
    render: () => pipeline.render(),
    update: (state) => {
      for (const { bloomNode } of Object.values(chains)) bloomNode.strength.value = state.bloomStrength;
      neutralWeight.value = state.grade.neutral;
      cinematicWeight.value = state.grade.cinematic;
      nightWeight.value = state.grade.night;
    },
    setBloom: setAndRebuild((enabled: boolean) => (bloomEnabled = enabled)),
    setAntialias: setAndRebuild((mode: Antialias) => (antialias = mode)),
    setOcclusion: setAndRebuild((enabled: boolean) => (occlusion = enabled)),
    setIllumination: setAndRebuild((enabled: boolean) => (illumination = enabled)),
    setOcclusionView: setAndRebuild((enabled: boolean) => (occlusionView = enabled)),
    resetHistory: () => traaChain.traa.resetHistory(),
    indirect: traaChain.tunables,
  };
}
