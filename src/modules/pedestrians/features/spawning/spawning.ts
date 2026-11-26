import { Frustum, Matrix4, Sphere, Vector3, type Camera } from 'three/webgpu';
import { WATER_LEVEL } from '../../../city';
import type { PedestrianConfig } from '../../config';
import type { Pedestrian } from '../../model/pedestrian';
import { isSidewalk, type WalkPose, type WalkwayGraph } from '../../model/walkwayGraph';

const SPAWN_ATTEMPTS = 8;
const VISIBILITY_RADIUS = 1.5;

export interface Spawning {
  readonly activeCount: number;
  updateRing(focus: { x: number; z: number }, camera: Camera, target: number): void;
  claim(x: number, z: number, target: number): Pedestrian | null;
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
  const cumulativeLength = new Float64Array(graph.edges.length);
  let candidateCount = 0;
  let totalLength = 0;
  let activeCount = 0;
  const hidden = new Uint8Array(people.length);
  const collectCandidate = (edge: number) => {
    const candidate = graph.edges[edge]!;
    if (!isSidewalk(candidate)) return;
    totalLength += candidate.length;
    candidates[candidateCount] = edge;
    cumulativeLength[candidateCount++] = totalLength;
  };

  const candidateAt = (along: number) => {
    let low = 0;
    let high = candidateCount - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (cumulativeLength[mid]! > along) high = mid;
      else low = mid + 1;
    }
    return low;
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

  const activateIdle = () => {
    for (let i = 0; i < people.length; i++) {
      const p = people[i]!;
      if (p.active) continue;
      p.active = true;
      p.body.setEnabled(true);
      hidden[i] = 1;
      activeCount++;
      return p;
    }
    return null;
  };

  function furthestHiddenWalker(x: number, z: number): Pedestrian | null {
    let furthest: Pedestrian | null = null;
    let furthestSquared = -1;
    for (let i = 0; i < people.length; i++) {
      const p = people[i]!;
      if (!p.active || !hidden[i] || p.state !== 'walking') continue;
      const squared = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (squared > furthestSquared) {
        furthest = p;
        furthestSquared = squared;
      }
    }
    return furthest;
  }

  function isRecyclable(p: Pedestrian, isHidden: boolean, range: number, surplus: boolean): boolean {
    if (p.y < WATER_LEVEL) return true;
    if (!isHidden) return false;
    if (p.state === 'stranded' || range > cfg.ring.despawnAlways) return true;
    return p.state === 'walking' && (range > cfg.ring.despawnHidden || surplus);
  }

  function trySpawn(focus: { x: number; z: number }): void {
    if (activeCount >= people.length) return;
    const { spawnMin, spawnMax } = cfg.ring;
    candidateCount = 0;
    totalLength = 0;
    graph.edgesNear(focus.x, focus.z, spawnMax, collectCandidate);
    if (candidateCount === 0) return;
    for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
      const along = Math.random() * totalLength;
      const slot = candidateAt(along);
      const edge = candidates[slot]!;
      const distance = Math.min(Math.max(along - (cumulativeLength[slot]! - graph.edges[edge]!.length), 0), graph.edges[edge]!.length);
      graph.sample(edge, distance, pose);
      const range = Math.hypot(pose.x - focus.x, pose.z - focus.z);
      if (range < spawnMin || range > spawnMax || isVisible(pose.x, pose.y, pose.z)) continue;
      place(activateIdle()!, edge, distance);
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
      let surplus = activeCount - target;
      for (let i = 0; i < people.length; i++) {
        const p = people[i]!;
        if (!p.active) continue;
        hidden[i] = isVisible(p.x, p.y, p.z) ? 0 : 1;
        if (!isRecyclable(p, hidden[i] === 1, Math.hypot(p.x - focus.x, p.z - focus.z), surplus > 0)) continue;
        surplus--;
        deactivate(p);
      }
      if (surplus < 0) trySpawn(focus);
    },
    claim(x, z, target) {
      if (activeCount < target) return activateIdle();
      return furthestHiddenWalker(x, z) ?? activateIdle();
    },
  };
}
