import {
  PassNode,
  RGFormat,
  RedFormat,
  RenderPipeline,
  type RenderTarget,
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
  clearcoatRoughness,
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
  positionViewDirection,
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
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import TRAANode from 'three/addons/tsl/display/TRAANode.js';
import { receivesScreenSpaceReflections } from '../../shared/render/screenSpaceReflections';
import { palette } from '../../shared/theme/palette';
import type { LightingState } from '../environment';

export type Antialias = 'msaa' | 'traa';

export interface IndirectTunables {
  gtao: { radius: UniformNode<'float'>; thickness: UniformNode<'float'>; intensity: UniformNode<'float'> };
  ssgi: { radius: UniformNode<'float'>; thickness: UniformNode<'float'>; occlusion: UniformNode<'float'>; illumination: UniformNode<'float'> };
  ssr: { maxDistance: UniformNode<'float'>; thickness: UniformNode<'float'>; quality: UniformNode<'float'>; intensity: UniformNode<'float'> };
}

export interface PostProcessing {
  render(): void;
  update(state: LightingState): void;
  setBloom(enabled: boolean): void;
  setAntialias(mode: Antialias): void;
  onAntialiasChange(listener: (mode: Antialias) => void): void;
  setOcclusion(enabled: boolean): void;
  setIllumination(enabled: boolean): void;
  setOcclusionView(enabled: boolean): void;
  setReflections(enabled: boolean): void;
  setReflectionScale(scale: number): void;
  resetHistory(): void;
  readonly indirect: IndirectTunables;
}

interface IndirectModes {
  occlusion: boolean;
  illumination: boolean;
  reflection: boolean;
}

interface Settings extends IndirectModes {
  bloom: boolean;
  antialias: Antialias;
  occlusionView: boolean;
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
const DIELECTRIC_F0 = 0.04;
const GLOSSY_ROUGHNESS = 0.1;
const MATTE_ROUGHNESS = 0.7;
const SSR_MAX_DISTANCE = 30;
const SSR_THICKNESS = 0.5;
const SSR_QUALITY = 0.5;
const SSR_INTENSITY = 1;

class ResettableTRAANode extends TRAANode {
  private historyStale = false;

  resetHistory() {
    this.historyStale = true;
  }

  // The same reseed TRAANode does on a resize, so the restarted history starts from this frame instead of fading in from black.
  override updateBefore(frame: NodeFrame) {
    const history = (this as unknown as { _historyRenderTarget: RenderTarget })._historyRenderTarget;
    const beauty = (this.beautyNode as RTTNode).renderTarget;
    if (this.historyStale && frame.renderer && beauty && history.width === beauty.width && history.height === beauty.height) {
      frame.renderer.copyTextureToTexture(beauty.texture, history.texture);
    }
    this.historyStale = false;
    return super.updateBefore(frame);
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

// MeshBasicNodeMaterial sets lights = true even though it ignores them, so it is checked by type.
const isUnlit = (material: Material) => (material as { isMeshBasicNodeMaterial?: boolean }).isMeshBasicNodeMaterial === true || !(material as { lights?: boolean }).lights;
const isCoated = (material: Material) => ((material as { clearcoat?: number }).clearcoat ?? 0) > 0;

// rgb: albedo that receives bounced light; a: share of the pixel's light that AO must leave alone (emissive, or all of an unlit surface).
const surface = Fn(({ material }) => {
  if (isUnlit(material)) return vec4(0, 0, 0, 1);
  const emissiveShare = luminance(emissive).div(luminance(output.rgb).max(MIN_LUMINANCE)).clamp();
  return vec4(diffuseColor.rgb.mul(metalness.oneMinus()), emissiveShare);
});

// r: share of the pixel that mirrors its surroundings (fresnel and gloss), zero where SSR must skip it; g: roughness, which picks the reflection blur.
const reflectivity = Fn(({ material }) => {
  if (isUnlit(material) || !receivesScreenSpaceReflections(material)) return vec2(0, 1);
  const surfaceRoughness = isCoated(material) ? clearcoatRoughness : roughness;
  const facing = dot(normalView, positionViewDirection).clamp();
  const fresnel = facing.oneMinus().pow(5).mul(1 - DIELECTRIC_F0).add(DIELECTRIC_F0);
  const gloss = smoothstep(GLOSSY_ROUGHNESS, MATTE_ROUGHNESS, surfaceRoughness).oneMinus();
  return vec2(mix(fresnel, float(1), metalness).mul(gloss), surfaceRoughness);
});

// Effect nodes keep their render targets in private fields, so they are found by type rather than by name.
const renderTargetsOf = (nodes: object[]): RenderTarget[] =>
  nodes.flatMap((node) => Object.values(node).flat()).filter((value): value is RenderTarget => (value as { isRenderTarget?: boolean } | null)?.isRenderTarget === true);

function createMsaaChain(scene: Scene, camera: PerspectiveCamera) {
  const scenePass = pass(scene, camera, { samples: MSAA_SAMPLES });
  return { color: scenePass.getTextureNode(), nodes: [scenePass] };
}

function createIndirect(lit: TextureNode, depth: TextureNode, normal: Node<'vec3'>, reflectivityTexture: TextureNode, camera: PerspectiveCamera) {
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

  // SSR picks its blur from roughness squared, too sharp for night asphalt; the square root keeps its lamp streaks soft.
  const reflections = ssr(lit, depth, normal, { metalnessNode: reflectivityTexture.r, roughnessNode: reflectivityTexture.g.sqrt(), camera });
  reflections.maxDistance.value = SSR_MAX_DISTANCE;
  reflections.thickness.value = SSR_THICKNESS;
  reflections.quality.value = SSR_QUALITY;
  reflections.intensity.value = SSR_INTENSITY;

  const tunables: IndirectTunables = {
    gtao: { radius: gtao.radius, thickness: gtao.thickness, intensity: gtao.scale },
    ssgi: { radius: gi.radius, thickness: gi.thickness, occlusion: gi.aoIntensity, illumination: gi.giIntensity },
    ssr: { maxDistance: reflections.maxDistance, thickness: reflections.thickness, quality: reflections.quality, intensity: reflections.intensity },
  };

  const terms = ({ occlusion, illumination, reflection }: IndirectModes) => ({
    occlusion: !occlusion ? null : illumination ? gi.getAONode().r : denoisedGtao.r,
    illumination: illumination ? gi.getGINode().rgb : null,
    reflection: reflection ? reflections.getTextureNode().rgb : null,
  });

  const setReflectionScale = (scale: number) => {
    reflections.resolutionScale = scale;
  };

  return { terms, tunables, setReflectionScale, nodes: [gtao, denoisedGtao, gi, reflections] };
}

function createTraaChain(scene: Scene, camera: PerspectiveCamera) {
  const scenePass = pass(scene, camera, { samples: 0 });
  scenePass.transparent = false;
  scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView), velocity, reflectivity: reflectivity(), surface: surface() }));
  // Default WebGPU limits allow 32 bytes of colour attachments per sample, so the two-channel targets drop their unused channels.
  scenePass.getTexture('normal').type = UnsignedByteType;
  scenePass.getTexture('velocity').format = RGFormat;
  Object.assign(scenePass.getTexture('reflectivity'), { type: UnsignedByteType, format: RGFormat });
  scenePass.getTexture('surface').type = UnsignedByteType;

  const lit = scenePass.getTextureNode();
  const depth = scenePass.getTextureNode('depth');
  const surfaceTexture = scenePass.getTextureNode('surface');
  const packedNormal = scenePass.getTextureNode('normal');
  const normal = sample((uv) => unpackRGBToNormal(packedNormal.sample(uv).rgb));
  const indirect = createIndirect(lit, depth, normal, scenePass.getTextureNode('reflectivity'), camera);

  const compose = ({ occlusion, illumination, reflection }: ReturnType<typeof indirect.terms>) => {
    const occluded = occlusion ? lit.rgb.mul(occlusion.oneMinus().mul(surfaceTexture.a.oneMinus()).oneMinus()) : lit.rgb;
    const bounced = illumination ? occluded.add(surfaceTexture.rgb.mul(illumination)) : occluded;
    // Off screen the reflection falls back to the environment lighting the material already carries.
    return vec4(reflection ? bounced.add(reflection) : bounced, lit.a);
  };
  const composed: RTTNode = rtt(lit);
  const traa = new ResettableTRAANode(composed, depth, scenePass.getTextureNode('velocity'), camera);

  const effectsPass = new UnjitteredPassNode(scene, camera, { samples: 0, depthTexture: scenePass.renderTarget.depthTexture! });
  effectsPass.opaque = false;
  effectsPass.autoClearDepth = false;
  const effects = effectsPass.getTextureNode();

  const resolved = traa.rgb.mul(effects.a.oneMinus()).add(effects.rgb);

  const setIndirect = (modes: IndirectModes) => {
    const terms = indirect.terms(modes);
    composed.node = compose(terms);
    return terms.occlusion;
  };

  const color = convertToTexture(vec4(resolved, 1));
  const nodes = [scenePass, composed, traa, effectsPass, color, ...indirect.nodes];
  return { color, nodes, traa, setIndirect, setReflectionScale: indirect.setReflectionScale, tunables: indirect.tunables };
}

export function createPostProcessing(renderer: WebGPURenderer, scene: Scene, camera: PerspectiveCamera): PostProcessing {
  const neutralWeight = uniform(1);
  const cinematicWeight = uniform(0);
  const nightWeight = uniform(0);
  const shadowLift = color(palette.violet);

  const withBloom = ({ color: sceneColor, nodes }: { color: TextureNode; nodes: object[] }) => {
    const bloomNode = bloom(sceneColor, 0, BLOOM_RADIUS, BLOOM_THRESHOLD);
    return { sceneColor, bloomNode, nodes: [...nodes, bloomNode] };
  };
  const traaChain = createTraaChain(scene, camera);
  const chains: Record<Antialias, ReturnType<typeof withBloom>> = {
    msaa: withBloom(createMsaaChain(scene, camera)),
    traa: withBloom(traaChain),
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
  const settings: Settings = { bloom: true, antialias: 'traa', occlusion: false, illumination: false, reflection: false, occlusionView: false };
  const dirty = { composite: true, history: false, output: true };
  let occlusionTerm: Node<'float'> | null = null;
  let allocatedChain = settings.antialias;
  const antialiasListeners: ((mode: Antialias) => void)[] = [];

  // Setters only mark what changed, so a preset switch rebuilds the graph and restarts TRAA once, on the next frame.
  const flush = () => {
    if (dirty.composite) {
      occlusionTerm = traaChain.setIndirect(settings);
      dirty.history = dirty.output = true;
    }
    if (dirty.history) traaChain.traa.resetHistory();
    // Render targets reallocate on their next use, so the chain being left frees its GPU memory until it is picked again.
    if (allocatedChain !== settings.antialias) {
      for (const target of renderTargetsOf(chains[allocatedChain].nodes)) target.dispose();
      allocatedChain = settings.antialias;
    }
    if (dirty.output) {
      if (settings.occlusionView && settings.antialias === 'traa') {
        pipeline.outputNode = vec4(vec3(occlusionTerm ?? float(1)), 1);
      } else {
        const { sceneColor, bloomNode } = chains[settings.antialias];
        const output = settings.bloom ? sceneColor.add(bloomNode) : sceneColor;
        pipeline.outputNode = vec4(grade(output.rgb), output.a);
      }
      pipeline.needsUpdate = true;
    }
    dirty.composite = dirty.history = dirty.output = false;
  };

  const setting =
    <K extends keyof Settings>(key: K, invalidates: keyof typeof dirty) =>
    (value: Settings[K]) => {
      if (settings[key] === value) return;
      settings[key] = value;
      dirty[invalidates] = dirty.output = true;
    };

  return {
    render: () => {
      flush();
      pipeline.render();
    },
    update: (state) => {
      chains.msaa.bloomNode.strength.value = chains.traa.bloomNode.strength.value = state.bloomStrength;
      neutralWeight.value = state.grade.neutral;
      cinematicWeight.value = state.grade.cinematic;
      nightWeight.value = state.grade.night;
    },
    setBloom: setting('bloom', 'output'),
    setAntialias: (mode) => {
      if (settings.antialias === mode) return;
      setting('antialias', 'history')(mode);
      for (const listener of antialiasListeners) listener(mode);
    },
    onAntialiasChange: (listener) => {
      antialiasListeners.push(listener);
      listener(settings.antialias);
    },
    setOcclusion: setting('occlusion', 'composite'),
    setIllumination: setting('illumination', 'composite'),
    setReflections: setting('reflection', 'composite'),
    setOcclusionView: setting('occlusionView', 'output'),
    setReflectionScale: traaChain.setReflectionScale,
    resetHistory: () => traaChain.traa.resetHistory(),
    indirect: traaChain.tunables,
  };
}
