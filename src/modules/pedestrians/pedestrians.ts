import type RAPIER from '@dimforge/rapier3d-compat';
import type { Camera, Scene } from 'three/webgpu';
import { MAX_PEDESTRIANS, type PedestrianConfig } from './config';
import { captureSnapshot, createPedestrian, type PedestrianPose } from './model/pedestrian';
import type { WalkwayGraph } from './model/walkwayGraph';
import { createSpawning } from './features/spawning/spawning';
import { createPedestrianView } from './features/view/pedestrianView';
import { createWalking } from './features/walking/walking';

export interface Pedestrians {
  readonly people: readonly PedestrianPose[];
  readonly activeCount: number;
  setTarget(count: number): void;
  step(dt: number): void;
  syncViews(alpha: number): void;
  updateRing(focus: { x: number; z: number }, camera: Camera): void;
}

export function createPedestrians(world: RAPIER.World, scene: Scene, graph: WalkwayGraph, cfg: PedestrianConfig): Pedestrians {
  const people = Array.from({ length: MAX_PEDESTRIANS }, (_, i) => createPedestrian(world, cfg, i));
  const walking = createWalking(world, graph, cfg);
  const spawning = createSpawning(graph, cfg, people, walking.place);
  const view = createPedestrianView(cfg, people);
  scene.add(view.mesh);
  let target = 0;

  return {
    people,
    get activeCount() {
      return spawning.activeCount;
    },
    setTarget(count) {
      target = Math.min(Math.max(Math.round(count), 0), MAX_PEDESTRIANS);
    },
    step(dt) {
      for (const p of people) {
        if (!p.active) continue;
        captureSnapshot(p);
        walking.step(p, dt);
      }
    },
    syncViews(alpha) {
      view.sync(alpha);
    },
    updateRing(focus, camera) {
      spawning.updateRing(focus, camera, target);
    },
  };
}
