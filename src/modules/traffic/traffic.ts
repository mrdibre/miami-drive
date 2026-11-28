import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3, type Camera, type Scene } from 'three/webgpu';
import { PARKED_INPUT } from '../../shared/input/input';
import { palette } from '../../shared/theme/palette';
import { captureSnapshot, defaultCarConfig, createVehicle, createVehicleLights, createVehicleView, type CarModel, type Vehicle } from '../vehicle';
import { MAX_TRAFFIC_CARS, type TrafficConfig } from './config';
import type { TrafficGraph } from './model/trafficGraph';
import type { Car, Driver, SignalState, Slot, TrafficObstacles } from './model/types';
import { createDriver } from './features/aiDriver/driver';
import { createPerception } from './features/perception/perception';
import { createSignals } from './features/signals/signals';
import { createSignalView } from './features/signals/signalView';
import { createSpawning } from './features/spawning/spawning';

const IDLE_SPAWN = { position: { x: 0, y: 1, z: 0 }, yaw: 0 };
const DRIVER_DOOR_GAP = 0.6;
const DRIVER_DOOR_Z = -0.3;

export interface Traffic {
  readonly cars: readonly Car[];
  readonly fleet: readonly Car[];
  readonly trafficCount: number;
  readonly recyclableCount: number;
  setTarget(count: number): void;
  step(dt: number, obstacles: TrafficObstacles): void;
  signalState(junction: number, group: 0 | 1): SignalState;
  syncViews(alpha: number): void;
  updateRing(focus: { x: number; z: number }, camera: Camera): void;
  release(car: Car): void;
  park(car: Car): void;
  lock(car: Car | null): void;
  applyMassProperties(): void;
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
  carModels: readonly CarModel[],
  waterLevel: number | null,
  onDriverOut: (car: Car, x: number, z: number) => void,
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
    const view = createVehicleView(defaultCarConfig, carModels[i % carModels.length], palette.trafficBodies[i % palette.trafficBodies.length]);
    view.root.visible = false;
    scene.add(view.root);
    const car: Car = {
      vehicle,
      view,
      lights: createVehicleLights(view, { beams: false }),
      snapshot: { position: new Vector3(), quaternion: new Quaternion() },
      role: 'traffic',
      driver: null,
      inputs: { ...PARKED_INPUT },
    };
    slots.push(newSlot(car, createDriver(vehicle, graph, cfg), true));
  }
  const slotOf = new Map(slots.map((slot) => [slot.car, slot]));
  const spawning = createSpawning(world, graph, cfg, perception, slots, ownCar);
  const { active, cars } = spawning;
  let target = 0;
  let locked: Car | null = null;

  const markStuck = (slot: Slot) => {
    slot.sense.stuck = true;
    perception.forget(slot.sense);
    Object.assign(slot.car.inputs, PARKED_INPUT);
  };

  function recover(slot: Slot, driver: Driver, dt: number): void {
    const { offLane, offHeading, seconds } = cfg.recovery;
    const off =
      Math.abs(driver.lateralError()) > offLane || Math.abs(driver.headingError()) > offHeading || isUpsideDown(slot.car.vehicle);
    slot.offSeconds = off ? slot.offSeconds + dt : 0;
    if (slot.offSeconds > seconds) markStuck(slot);
  }

  function park(car: Car): void {
    const slot = slotOf.get(car)!;
    perception.forget(slot.sense);
    car.role = 'parked';
    car.driver = null;
    Object.assign(car.inputs, PARKED_INPUT);
  }

  function abandon(car: Car): void {
    park(car);
    const { vehicle } = car;
    const p = vehicle.body.translation();
    const yaw = vehicle.heading();
    const side = -(vehicle.cfg.chassis.halfExtents.x + DRIVER_DOOR_GAP);
    onDriverOut(car, p.x + Math.cos(yaw) * side + Math.sin(yaw) * DRIVER_DOOR_Z, p.z - Math.sin(yaw) * side + Math.cos(yaw) * DRIVER_DOOR_Z);
  }

  spawning.activate(ownCar);

  return {
    cars,
    fleet: slots.map((slot) => slot.car),
    get trafficCount() {
      return spawning.countTraffic(false);
    },
    get recyclableCount() {
      return spawning.countTraffic(true);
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
      perception.perceive(active, obstacles.people, dt);
      for (let i = 0; i < active.length; i++) {
        const slot = active[i]!;
        const { car, sense } = slot;
        if (car.role === 'player') continue;
        if (car.role === 'traffic' && car.vehicle.damage.phase !== 'running') abandon(car);
        if (car.role === 'traffic' && !sense.stuck && car.driver) {
          car.driver.step(dt, sense.constraint.gap === Number.POSITIVE_INFINITY ? null : sense.constraint, car.inputs);
          recover(slot, car.driver, dt);
        }
        car.vehicle.step(car.inputs, dt);
      }
    },
    signalState(junction, group) {
      return signals.state(junction, group);
    },
    syncViews(alpha) {
      for (const slot of active) {
        const { car } = slot;
        if (car.role === 'player') continue;
        car.view.sync(car.vehicle, car.snapshot, alpha);
        car.lights.update(car.inputs.brake, car.vehicle.damage);
      }
      signalView.update();
    },
    updateRing(focus, camera) {
      spawning.updateRing(focus, camera, target, locked);
    },
    release(car) {
      const slot = slotOf.get(car)!;
      perception.forget(slot.sense);
      slot.sense.stuck = false;
      car.role = 'player';
      car.driver = null;
    },
    park,
    lock(car) {
      locked = car;
    },
    applyMassProperties() {
      for (const slot of slots) if (slot.spawnable) slot.car.vehicle.applyMassProperties();
    },
  };
}
