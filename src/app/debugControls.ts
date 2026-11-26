import type RAPIER from '@dimforge/rapier3d-compat';
import type { Scene, WebGPURenderer } from 'three/webgpu';
import type { GameClock } from '../shared/time/gameClock';
import { addDebugControls as addBreakablesDebugControls } from '../modules/city';
import { addRenderControls, createDebugPanel } from '../modules/debug';
import type { Sky } from '../modules/environment';
import { addDebugControls as addPedestrianDebugControls, type Pedestrians } from '../modules/pedestrians';
import { addDebugControls as addPlayerDebugControls } from '../modules/player';
import { QUALITY_PRESETS, type PostProcessing, type QualityLevel } from '../modules/rendering';
import { addDebugControls as addTrafficDebugControls, type Traffic, type TrafficGraph } from '../modules/traffic';
import { addDebugControls as addCarDebugControls, addTelemetryDebugControls, type Telemetry, type Vehicle } from '../modules/vehicle';

export function createDebugControls(deps: {
  vehicle: Vehicle;
  drivenVehicle(): Vehicle;
  launchCarAtPlayer(): void;
  clock: GameClock;
  telemetry: Telemetry;
  renderer: WebGPURenderer;
  world: RAPIER.World;
  scene: Scene;
  sky: Sky;
  post: PostProcessing;
  water: { setReflections(enabled: boolean): void } | null;
  trafficGraph: TrafficGraph | null;
  traffic: Traffic | null;
  pedestrians: Pedestrians | null;
  quality: QualityLevel;
  setQuality(level: QualityLevel): void;
}): { update(frameMs: number, gpuMs: number | null): void } {
  const { vehicle, drivenVehicle, telemetry, scene, traffic, pedestrians, quality, setQuality } = deps;
  const panel = createDebugPanel(deps);
  const { gui } = panel;
  addCarDebugControls(gui, { vehicle, fleet: traffic });
  addPlayerDebugControls(gui, deps);
  addBreakablesDebugControls(gui);
  const telemetryControls = addTelemetryDebugControls(gui, { telemetry, vehicle, drivenVehicle });
  const renderControls = addRenderControls(gui, {
    ...deps,
    setQuality: (level) => {
      setQuality(level);
      trafficControls?.showCars(QUALITY_PRESETS[level].trafficCars);
    },
  });
  const trafficControls = addTrafficDebugControls(gui, {
    scene,
    graph: deps.trafficGraph,
    traffic,
    cars: QUALITY_PRESETS[quality].trafficCars,
  });
  const pedestrianControls = addPedestrianDebugControls(gui, { pedestrians });

  return {
    update(frameMs, gpuMs) {
      renderControls.update(frameMs, gpuMs);
      panel.update();
      telemetryControls.update();
      trafficControls?.update();
      pedestrianControls?.update();
    },
  };
}
