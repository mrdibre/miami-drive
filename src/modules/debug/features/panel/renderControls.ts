import type RAPIER from '@dimforge/rapier3d-compat';
import type GUI from 'lil-gui';
import { BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments, type Scene, type WebGPURenderer } from 'three/webgpu';
import { palette } from '../../../../shared/theme/palette';
import { QUALITY_PRESETS, type Antialias, type IndirectTunables, type PostProcessing, type QualityLevel } from '../../../rendering';
import type { Sky } from '../../../environment';

const FRAME_SMOOTHING = 0.05;
const SHADOW_MAP_SIZES = [1024, 2048, 4096] as const;
const QUALITY_OPTIONS = Object.fromEntries(
  Object.entries(QUALITY_PRESETS).map(([level, preset]) => [preset.label, level]),
) as Record<string, QualityLevel>;
const ANTIALIAS_OPTIONS: Record<string, Antialias> = { MSAA: 'msaa', TRAA: 'traa' };

function createColliderWireframe(scene: Scene, world: RAPIER.World) {
  const material = new LineBasicMaterial({ color: palette.mint });
  let lines: LineSegments | null = null;

  const remove = () => {
    if (!lines) return;
    scene.remove(lines);
    lines.geometry.dispose();
    lines = null;
  };

  const refresh = () => {
    const { vertices } = world.debugRender();
    const current = lines?.geometry.getAttribute('position');
    if (lines && current && current.array.length === vertices.length) {
      (current.array as Float32Array).set(vertices);
      current.needsUpdate = true;
      return;
    }
    remove();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    lines = new LineSegments(geometry, material);
    lines.frustumCulled = false;
    scene.add(lines);
  };

  return { refresh, remove };
}

function addIndirectTunables(folder: GUI, { gtao, ssgi, ssr }: IndirectTunables) {
  const gtaoFolder = folder.addFolder('GTAO (Medium)').close();
  gtaoFolder.add(gtao.radius, 'value', 0.1, 4, 0.05).name('Radius');
  gtaoFolder.add(gtao.thickness, 'value', 0.1, 4, 0.05).name('Thickness');
  gtaoFolder.add(gtao.intensity, 'value', 0, 3, 0.05).name('Intensity');
  const ssgiFolder = folder.addFolder('SSGI (High)').close();
  ssgiFolder.add(ssgi.radius, 'value', 1, 25, 0.5).name('Radius');
  ssgiFolder.add(ssgi.thickness, 'value', 0.1, 4, 0.05).name('Thickness');
  ssgiFolder.add(ssgi.occlusion, 'value', 0, 4, 0.05).name('Occlusion intensity');
  ssgiFolder.add(ssgi.illumination, 'value', 0, 20, 0.5).name('Light intensity');
  const ssrFolder = folder.addFolder('Reflections (High)').close();
  ssrFolder.add(ssr.maxDistance, 'value', 1, 100, 1).name('Distance');
  ssrFolder.add(ssr.thickness, 'value', 0.05, 4, 0.05).name('Thickness');
  ssrFolder.add(ssr.quality, 'value', 0.1, 1, 0.05).name('Quality');
  ssrFolder.add(ssr.intensity, 'value', 0, 4, 0.05).name('Intensity');
}

const smooth = (current: number, sample: number) =>
  current === 0 ? sample : current + (sample - current) * FRAME_SMOOTHING;

export function addRenderControls(
  gui: GUI,
  {
    renderer,
    world,
    scene,
    sky,
    post,
    water,
    quality,
    setQuality,
  }: {
    renderer: WebGPURenderer;
    world: RAPIER.World;
    scene: Scene;
    sky: Sky;
    post: PostProcessing;
    water: { setReflections(enabled: boolean): void } | null;
    quality: QualityLevel;
    setQuality(level: QualityLevel): void;
  },
): { update(frameMs: number, gpuMs: number | null): void } {
  const folder = gui.addFolder('Render');
  const stats = { fps: '0', frameMs: '0.0 ms', gpuMs: '-', drawCalls: '0' };
  folder.add(stats, 'fps').name('FPS').disable().listen();
  folder.add(stats, 'frameMs').name('Frame time').disable().listen();
  folder.add(stats, 'gpuMs').name('GPU time').disable().listen();
  folder.add(stats, 'drawCalls').name('Draw calls').disable().listen();
  const options = {
    quality,
    colliders: false,
    shadows: true,
    shadowMapSize: 2048,
    bloom: true,
    antialias: QUALITY_PRESETS[quality].antialias,
    occlusion: false,
    illumination: false,
    occlusionView: false,
    reflections: false,
    reflectionScale: 1,
    waterReflections: true,
  };
  const syncPreset = (level: QualityLevel) => {
    const preset = QUALITY_PRESETS[level];
    options.shadowMapSize = preset.shadowMapSize;
    options.bloom = preset.bloom;
    options.antialias = preset.antialias;
    options.occlusion = preset.ao !== 'none';
    options.illumination = preset.ao === 'ssgi';
    options.reflections = preset.ssr !== null;
    if (preset.ssr !== null) options.reflectionScale = preset.ssr;
    options.waterReflections = preset.reflectionScale !== null;
  };
  syncPreset(quality);
  folder
    .add(options, 'quality', QUALITY_OPTIONS)
    .name('Quality')
    .onChange((level: QualityLevel) => {
      setQuality(level);
      syncPreset(level);
      for (const controller of folder.controllers) controller.updateDisplay();
    });
  folder.add(options, 'shadows').name('Shadows').onChange((on: boolean) => sky.setShadows(on));
  folder.add(options, 'bloom').name('Bloom').onChange((on: boolean) => post.setBloom(on));
  folder.add(options, 'antialias', ANTIALIAS_OPTIONS).name('Antialiasing').onChange((mode: Antialias) => post.setAntialias(mode));
  folder.add(options, 'occlusion').name('Ambient occlusion').onChange((on: boolean) => post.setOcclusion(on));
  folder.add(options, 'illumination').name('Global illumination').onChange((on: boolean) => post.setIllumination(on));
  folder.add(options, 'occlusionView').name('Show occlusion only').onChange((on: boolean) => post.setOcclusionView(on));
  folder.add(options, 'reflections').name('Reflections').onChange((on: boolean) => post.setReflections(on));
  folder
    .add(options, 'reflectionScale', 0.25, 1, 0.05)
    .name('Reflection resolution')
    .onChange((scale: number) => post.setReflectionScale(scale));
  addIndirectTunables(folder, post.indirect);
  folder
    .add(options, 'shadowMapSize', SHADOW_MAP_SIZES)
    .name('Shadow map')
    .onChange((size: (typeof SHADOW_MAP_SIZES)[number]) => sky.setShadowMapSize(size));
  if (water) {
    folder.add(options, 'waterReflections').name('Water reflections').onChange((on: boolean) => water.setReflections(on));
  }
  const wireframe = createColliderWireframe(scene, world);
  folder.add(options, 'colliders').name('Collider wireframe').onChange((on: boolean) => {
    if (!on) wireframe.remove();
  });

  let smoothedFrameMs = 0;
  let smoothedGpuMs = 0;

  return {
    update(frameMs, gpuMs) {
      smoothedFrameMs = smooth(smoothedFrameMs, frameMs);
      if (gpuMs !== null) smoothedGpuMs = smooth(smoothedGpuMs, gpuMs);
      stats.gpuMs = gpuMs === null ? '-' : `${smoothedGpuMs.toFixed(1)} ms`;
      stats.fps = smoothedFrameMs > 0 ? (1000 / smoothedFrameMs).toFixed(0) : '0';
      stats.frameMs = `${smoothedFrameMs.toFixed(1)} ms`;
      stats.drawCalls = String(renderer.info.render.drawCalls);
      if (options.colliders) wireframe.refresh();
    },
  };
}
