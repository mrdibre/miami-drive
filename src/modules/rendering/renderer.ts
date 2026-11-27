import { AgXToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';
import { createGpuFrameTimer, unsupportedGpuTimer, type GpuFrameTimer } from './gpuFrameTimer';

function gpuTimerFor(renderer: WebGPURenderer): GpuFrameTimer {
  const { device } = renderer.backend as { device?: GPUDevice };
  return device && renderer.hasFeature('timestamp-query') ? createGpuFrameTimer(device) : unsupportedGpuTimer;
}

export interface RendererContext {
  renderer: WebGPURenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  gpuTimer: GpuFrameTimer;
  setPixelRatioCap(cap: number): void;
}

export async function createRenderer(host: HTMLElement, initialPixelRatioCap: number): Promise<RendererContext> {
  // Alpha sets the clear alpha to 0, which the TRAA effects pass relies on: its alpha is the coverage that composites smoke and fire over the scene.
  const renderer = new WebGPURenderer({ alpha: true });
  await renderer.init();
  renderer.toneMapping = AgXToneMapping;
  let pixelRatioCap = initialPixelRatioCap;
  const fitToWindow = () => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, pixelRatioCap));
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  fitToWindow();
  host.appendChild(renderer.domElement);

  const scene = new Scene();

  const camera = new PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 3000);

  window.addEventListener('resize', () => {
    fitToWindow();
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  const setPixelRatioCap = (cap: number) => {
    pixelRatioCap = cap;
    fitToWindow();
  };

  return { renderer, scene, camera, gpuTimer: gpuTimerFor(renderer), setPixelRatioCap };
}
