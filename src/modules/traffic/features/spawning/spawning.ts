import type RAPIER from '@dimforge/rapier3d-compat';
import { Frustum, Matrix4, Sphere, Vector3, type Camera } from 'three/webgpu';
import { isOpenStreet } from '../../../city';
import { captureSnapshot } from '../../../vehicle';
import type { TrafficConfig } from '../../config';
import type { LanePose, TrafficGraph } from '../../model/trafficGraph';
import type { Car, Perception, Slot } from '../../model/types';

const SPAWN_ATTEMPTS = 8;
const VISIBILITY_RADIUS = 3;

interface Spawning {
  readonly active: readonly Slot[];
  readonly cars: readonly Car[];
  activate(slot: Slot): void;
  countTraffic(recyclable: boolean): number;
  updateRing(focus: { x: number; z: number }, camera: Camera, target: number, locked: Car | null): void;
}

export function createSpawning(
  world: RAPIER.World,
  graph: TrafficGraph,
  cfg: TrafficConfig,
  perception: Perception,
  slots: readonly Slot[],
  ownCar: Slot,
): Spawning {
  const active: Slot[] = [];
  const cars: Car[] = [];

  const frustum = new Frustum();
  const viewProjection = new Matrix4();
  const probe = new Sphere(new Vector3(), VISIBILITY_RADIUS);
  const pose: LanePose = { x: 0, z: 0, yaw: 0 };
  const candidates = new Int32Array(graph.segments.length);
  let candidateCount = 0;
  const collectCandidate = (segment: number) => {
    if (graph.segments[segment]!.junction < 0) candidates[candidateCount++] = segment;
  };

  const activate = (slot: Slot) => {
    slot.active = true;
    active.push(slot);
    cars.push(slot.car);
  };

  const deactivate = (slot: Slot) => {
    perception.forget(slot.sense);
    slot.active = false;
    const index = active.indexOf(slot);
    active.splice(index, 1);
    cars.splice(index, 1);
    slot.car.vehicle.setEnabled(false);
    slot.car.view.root.visible = false;
    slot.car.driver = null;
  };

  // A car standing still this long is held by something it cannot pass, such as the player's car in its lane, so it is recycled like a stuck one but keeps driving while in view.
  const isRecyclable = (slot: Slot) =>
    slot.car.role === 'traffic' && (slot.sense.stuck || slot.sense.stillSeconds > cfg.recovery.standstillSeconds);

  const countTraffic = (recyclable: boolean) => {
    let count = 0;
    for (const slot of active) if (slot.car.role === 'traffic' && (!recyclable || isRecyclable(slot))) count++;
    return count;
  };

  const isVisible = (x: number, z: number) => {
    probe.center.set(x, VISIBILITY_RADIUS, z);
    return frustum.intersectsSphere(probe);
  };

  const hasClearance = (x: number, z: number) => {
    const { clearance } = cfg.ring;
    for (const slot of active) {
      const p = slot.car.vehicle.body.translation();
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < clearance * clearance) return false;
    }
    return true;
  };

  const idleSlot = () => {
    for (const slot of slots) if (slot.spawnable && !slot.active) return slot;
    return null;
  };

  function trySpawn(focus: { x: number; z: number }): void {
    const slot = idleSlot();
    if (!slot?.ownDriver) return;
    const { spawnMin, spawnMax, hiddenBeyond } = cfg.ring;
    candidateCount = 0;
    graph.segmentsNear(focus.x, focus.z, spawnMax, collectCandidate);
    if (candidateCount === 0) return;
    for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
      const segment = candidates[Math.floor(Math.random() * candidateCount)]!;
      const distance = Math.random() * graph.segments[segment]!.length;
      graph.sample(segment, distance, pose);
      const range = Math.hypot(pose.x - focus.x, pose.z - focus.z);
      if (range < spawnMin || range > spawnMax) continue;
      if (range <= hiddenBeyond && isVisible(pose.x, pose.z)) continue;
      if (!hasClearance(pose.x, pose.z) || !isOpenStreet(world, pose.x, pose.z)) continue;
      const { car } = slot;
      car.vehicle.setEnabled(true);
      car.vehicle.repair();
      car.view.root.visible = true;
      car.role = 'traffic';
      car.driver = slot.ownDriver;
      slot.ownDriver.place(segment, distance);
      perception.reset(slot.sense);
      slot.offSeconds = 0;
      activate(slot);
      const { minGap, comfortDecel } = cfg.following;
      const room = perception.gapAhead(active, active.length - 1) - minGap;
      slot.ownDriver.limitSpeed(Math.sqrt(2 * comfortDecel * Math.max(room, 0)));
      captureSnapshot(car);
      return;
    }
  }

  return {
    active,
    cars,
    activate,
    countTraffic,
    updateRing(focus, camera, target, locked) {
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem);
      const { hiddenBeyond, despawnHidden, despawnAlways } = cfg.ring;
      let surplus = countTraffic(false) - target;
      for (let i = active.length - 1; i >= 0; i--) {
        const slot = active[i]!;
        const { car } = slot;
        const { phase } = car.vehicle.damage;
        if (slot === ownCar || car.role === 'player' || car === locked || phase === 'burning') continue;
        const p = car.vehicle.body.translation();
        const visible = isVisible(p.x, p.z);
        if (phase === 'wrecked') {
          if (!visible) deactivate(slot);
          continue;
        }
        const range = Math.hypot(p.x - focus.x, p.z - focus.z);
        const hidden = !visible || range > hiddenBeyond;
        const extra = car.role === 'traffic' && surplus > 0 && hidden;
        if (range > despawnAlways || (range > despawnHidden && !visible) || (isRecyclable(slot) && hidden) || extra) {
          if (car.role === 'traffic') surplus--;
          deactivate(slot);
        }
      }
      if (surplus < 0) trySpawn(focus);
    },
  };
}
