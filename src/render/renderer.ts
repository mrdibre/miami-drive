import { AgXToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';
import { createGpuFrameTimer, unsupportedGpuTimer, type GpuFrameTimer } from './gpuFrameTimer';

const MAX_PIXEL_RATIO = 1.5;

function gpuTimerFor(renderer: WebGPURenderer): GpuFrameTimer {
  const { device } = renderer.backend as { device?: GPUDevice };
  return device && renderer.hasFeature('timestamp-query') ? createGpuFrameTimer(device) : unsupportedGpuTimer;
}

export async function createRenderer(
  host: HTMLElement,
): Promise<{ renderer: WebGPURenderer; scene: Scene; camera: PerspectiveCamera; gpuTimer: GpuFrameTimer }> {
  const renderer = new WebGPURenderer({ antialias: true });
  await renderer.init();
  renderer.toneMapping = AgXToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  renderer.setSize(window.innerWidth, window.innerHeight);
  host.appendChild(renderer.domElement);

  const scene = new Scene();

  const camera = new PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 3000);

  window.addEventListener('resize', () => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  return { renderer, scene, camera, gpuTimer: gpuTimerFor(renderer) };
}
