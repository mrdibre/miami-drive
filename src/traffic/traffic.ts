import type RAPIER from '@dimforge/rapier3d-compat';
import { Frustum, Matrix4, Quaternion, Sphere, Vector3, type Camera, type Scene } from 'three/webgpu';
import { PARKED_INPUT, type DriverInput } from '../shared/input/input';
import { palette } from '../shared/theme/palette';
import { defaultCarConfig } from '../vehicle/carConfig';
import { createVehicle, type Vehicle } from '../vehicle/vehicle';
import { createVehicleLights, type VehicleLights } from '../vehicle/vehicleLights';
import { createVehicleView, type Snapshot, type VehicleView } from '../vehicle/vehicleView';
import { isOpenStreet } from '../world/roadIndex';
import { createDriver, type Driver } from './driver';
import { createPerception, type Sense } from './perception';
import { createSignals } from './signals';
import { createSignalView } from './signalView';
import type { TrafficConfig } from './trafficConfig';
import type { LanePose, TrafficGraph } from './trafficGraph';

export const MAX_TRAFFIC_CARS = 32;

const SPAWN_ATTEMPTS = 8;
const VISIBILITY_RADIUS = 3;
const IDLE_SPAWN = { position: { x: 0, y: 1, z: 0 }, yaw: 0 };

export type CarRole = 'player' | 'traffic' | 'parked';

export interface Car {
  vehicle: Vehicle;
  view: VehicleView;
  lights: VehicleLights;
  snapshot: Snapshot;
  role: CarRole;
  driver: Driver | null;
  inputs: DriverInput;
}

export interface TrafficObstacles {
  player: { x: number; z: number; radius: number } | null;
}

export interface Traffic {
  readonly cars: readonly Car[];
  readonly trafficCount: number;
  readonly recyclableCount: number;
  setTarget(count: number): void;
  step(dt: number, obstacles: TrafficObstacles): void;
  syncViews(alpha: number): void;
  updateRing(focus: { x: number; z: number }, camera: Camera): void;
  release(car: Car): void;
  park(car: Car): void;
  lock(car: Car | null): void;
  applyMassProperties(): void;
}

interface Slot {
  car: Car;
  sense: Sense;
  ownDriver: Driver | null;
  spawnable: boolean;
  active: boolean;
  offSeconds: number;
}

export function captureSnapshot(car: Car): void {
  const t = car.vehicle.body.translation();
  const r = car.vehicle.body.rotation();
  car.snapshot.position.set(t.x, t.y, t.z);
  car.snapshot.quaternion.set(r.x, r.y, r.z, r.w);
}

function isUpsideDown(vehicle: Vehicle): boolean {
  const q = vehicle.body.rotation();
  return 1 - 2 * (q.x * q.x + q.z * q.z) < 0;
}

export function createTraffic(
  world: RAPIER.World,
  scene: Scene,
  graph: TrafficGraph,
  cfg: TrafficConfig,
  playerCar: Car,
  waterLevel: number | null,
): Traffic {
  const signals = createSignals(graph, cfg);
  const signalView = createSignalView(graph, signals);
  scene.add(signalView.mesh);
  const perception = createPerception(graph, cfg, signals, defaultCarConfig.chassis.halfExtents);

  const newSlot = (car: Car, ownDriver: Driver | null, spawnable: boolean): Slot => ({
    car,
    sense: perception.createSense(),
    ownDriver,
    spawnable,
    active: false,
    offSeconds: 0,
  });

  const ownCar = newSlot(playerCar, null, false);
  const slots: Slot[] = [ownCar];
  for (let i = 0; i < MAX_TRAFFIC_CARS; i++) {
    const vehicle = createVehicle(world, defaultCarConfig, IDLE_SPAWN, waterLevel);
    vehicle.setEnabled(false);
    const view = createVehicleView(defaultCarConfig, palette.trafficBodies[i % palette.trafficBodies.length]);
    view.root.visible = false;
    scene.add(view.root);
    const car: Car = {
      vehicle,
      view,
      lights: createVehicleLights(defaultCarConfig, view.root, { beams: false }),
      snapshot: { position: new Vector3(), quaternion: new Quaternion() },
      role: 'traffic',
      driver: null,
      inputs: { ...PARKED_INPUT },
    };
    slots.push(newSlot(car, createDriver(vehicle, graph, cfg), true));
  }
  const slotOf = new Map(slots.map((slot) => [slot.car, slot]));
  const active: Slot[] = [];
  const cars: Car[] = [];
  let target = 0;
  let locked: Car | null = null;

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

  const markStuck = (slot: Slot) => {
    slot.sense.stuck = true;
    perception.forget(slot.sense);
    Object.assign(slot.car.inputs, PARKED_INPUT);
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

  function recover(slot: Slot, driver: Driver, dt: number): void {
    const { offLane, offHeading, seconds } = cfg.recovery;
    const off =
      Math.abs(driver.lateralError()) > offLane || Math.abs(driver.headingError()) > offHeading || isUpsideDown(slot.car.vehicle);
    slot.offSeconds = off ? slot.offSeconds + dt : 0;
    if (slot.offSeconds > seconds) markStuck(slot);
  }

  activate(ownCar);

  return {
    cars,
    get trafficCount() {
      return countTraffic(false);
    },
    get recyclableCount() {
      return countTraffic(true);
    },
    setTarget(count) {
      target = Math.min(Math.max(Math.round(count), 0), MAX_TRAFFIC_CARS);
    },
    step(dt, obstacles) {
      signals.update(dt);
      for (let i = 0; i < active.length; i++) {
        const { car } = active[i]!;
        if (car.role !== 'player') captureSnapshot(car);
      }
      perception.perceive(active, obstacles.player, dt);
      for (let i = 0; i < active.length; i++) {
        const slot = active[i]!;
        const { car, sense } = slot;
        if (car.role === 'player') continue;
        if (car.role === 'traffic' && !sense.stuck && car.driver) {
          car.driver.step(dt, sense.constraint.gap === Number.POSITIVE_INFINITY ? null : sense.constraint, car.inputs);
          recover(slot, car.driver, dt);
        }
        car.vehicle.step(car.inputs, dt);
      }
    },
    syncViews(alpha) {
      for (const slot of active) {
        const { car } = slot;
        if (car.role === 'player') continue;
        car.view.sync(car.vehicle, car.snapshot, alpha);
        car.lights.update(car.inputs.brake);
      }
      signalView.update();
    },
    updateRing(focus, camera) {
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem);
      const { hiddenBeyond, despawnHidden, despawnAlways } = cfg.ring;
      let surplus = countTraffic(false) - target;
      for (let i = active.length - 1; i >= 0; i--) {
        const slot = active[i]!;
        const { car } = slot;
        if (slot === ownCar || car.role === 'player' || car === locked) continue;
        const p = car.vehicle.body.translation();
        const range = Math.hypot(p.x - focus.x, p.z - focus.z);
        const visible = isVisible(p.x, p.z);
        const hidden = !visible || range > hiddenBeyond;
        const extra = car.role === 'traffic' && surplus > 0 && hidden;
        if (range > despawnAlways || (range > despawnHidden && !visible) || (isRecyclable(slot) && hidden) || extra) {
          if (car.role === 'traffic') surplus--;
          deactivate(slot);
        }
      }
      if (surplus < 0) trySpawn(focus);
    },
    release(car) {
      const slot = slotOf.get(car)!;
      perception.forget(slot.sense);
      slot.sense.stuck = false;
      car.role = 'player';
      car.driver = null;
    },
    park(car) {
      const slot = slotOf.get(car)!;
      perception.forget(slot.sense);
      car.role = 'parked';
      car.driver = null;
      Object.assign(car.inputs, PARKED_INPUT);
    },
    lock(car) {
      locked = car;
    },
    applyMassProperties() {
      for (const slot of slots) if (slot.spawnable) slot.car.vehicle.applyMassProperties();
    },
  };
}
