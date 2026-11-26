import { Frustum, Matrix4, Sphere, Vector3, type Camera } from 'three/webgpu';
import type { PedestrianConfig } from '../../config';
import type { Pedestrian } from '../../model/pedestrian';
import type { WalkPose, WalkwayGraph } from '../../model/walkwayGraph';

const SPAWN_ATTEMPTS = 8;
const VISIBILITY_RADIUS = 1.5;

export interface Spawning {
  readonly activeCount: number;
  updateRing(focus: { x: number; z: number }, camera: Camera, target: number): void;
}

export function createSpawning(
  graph: WalkwayGraph,
  cfg: PedestrianConfig,
  people: readonly Pedestrian[],
  place: (p: Pedestrian, edge: number, distance: number) => void,
): Spawning {
  const frustum = new Frustum();
  const viewProjection = new Matrix4();
  const probe = new Sphere(new Vector3(), VISIBILITY_RADIUS);
  const pose: WalkPose = { x: 0, y: 0, z: 0, yaw: 0 };
  const candidates = new Int32Array(graph.edges.length);
  let candidateCount = 0;
  let activeCount = 0;
  const collectCandidate = (edge: number) => {
    if (graph.edges[edge]!.crossing === null) candidates[candidateCount++] = edge;
  };

  const isVisible = (x: number, y: number, z: number) => {
    probe.center.set(x, y + VISIBILITY_RADIUS, z);
    return frustum.intersectsSphere(probe);
  };

  const deactivate = (p: Pedestrian) => {
    p.active = false;
    p.body.setEnabled(false);
    activeCount--;
  };

  const idle = () => {
    for (const p of people) if (!p.active) return p;
    return null;
  };

  function trySpawn(focus: { x: number; z: number }): void {
    const p = idle();
    if (!p) return;
    const { spawnMin, spawnMax } = cfg.ring;
    candidateCount = 0;
    graph.edgesNear(focus.x, focus.z, spawnMax, collectCandidate);
    if (candidateCount === 0) return;
    for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
      const edge = candidates[Math.floor(Math.random() * candidateCount)]!;
      const distance = Math.random() * graph.edges[edge]!.length;
      graph.sample(edge, distance, pose);
      const range = Math.hypot(pose.x - focus.x, pose.z - focus.z);
      if (range < spawnMin || range > spawnMax || isVisible(pose.x, pose.y, pose.z)) continue;
      p.active = true;
      p.body.setEnabled(true);
      activeCount++;
      place(p, edge, distance);
      return;
    }
  }

  return {
    get activeCount() {
      return activeCount;
    },
    updateRing(focus, camera, target) {
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem);
      const { despawnHidden, despawnAlways } = cfg.ring;
      let surplus = activeCount - target;
      for (const p of people) {
        if (!p.active) continue;
        const range = Math.hypot(p.x - focus.x, p.z - focus.z);
        const hidden = !isVisible(p.x, p.y, p.z);
        if (range > despawnAlways || (hidden && (range > despawnHidden || surplus > 0))) {
          surplus--;
          deactivate(p);
        }
      }
      if (surplus < 0) trySpawn(focus);
    },
  };
}
