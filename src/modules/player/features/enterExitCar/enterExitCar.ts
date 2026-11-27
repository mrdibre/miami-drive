import type RAPIER from '@dimforge/rapier3d-compat';
import type { InputFrame } from '../../../../shared/input/input';
import { isOpenStreet, WATER_LEVEL, type RoadIndex } from '../../../city';
import { defaultTrafficConfig, type Car, type Traffic } from '../../../traffic';
import { defaultCarConfig, type Telemetry } from '../../../vehicle';
import { defaultPlayerConfig } from '../../config';
import type { Control } from '../../model/control';
import type { Player } from '../../model/player';
import type { PlayerSnapshot } from '../../model/playerSnapshot';
import { createLineOfSight, DOOR_COUNT, doorPoint, DRIVER_DOOR, findExitSpot, isAdrift, PASSENGER_DOOR, REAR_DOOR } from './carDoor';

const ENTER_HINT = 'F — entrar no carro';
const STOP_TO_EXIT_HINT = 'Pare o carro para sair';
const NO_EXIT_ROOM_HINT = 'Sem espaço para sair';
const NOTICE_MS = 2000;

interface EnterExitCar {
  update(input: InputFrame, now: number): void;
  advanceEntering(dt: number): void;
  completeEntering(): void;
  releaseLockWhenFar(): void;
  hint(now: number): string | null;
  eject(): void;
}

export function createEnterExitCar({
  world,
  player,
  playerSnapshot,
  cars,
  traffic,
  telemetry,
  roadIndex,
  camera,
  control,
  onCarjack,
}: {
  world: RAPIER.World;
  player: Player;
  playerSnapshot: PlayerSnapshot;
  cars: readonly Car[];
  traffic: Traffic | null;
  telemetry: Telemetry;
  roadIndex: RoadIndex | null;
  camera: { snap(): void };
  control: Control;
  onCarjack: (car: Car, doorX: number, doorZ: number) => void;
}): EnterExitCar {
  let interactHeld = false;
  let enterSeconds = 0;
  const enterFrom = { x: 0, y: 0, z: 0 };
  const enterTarget = { x: 0, y: 0, z: 0 };
  const door = { x: 0, y: 0, z: 0 };
  let enterDoor = -1;
  let locked = false;
  const reachable = { car: control.current, door: -1 };
  let enterable: { car: Car; door: number } | null = null;
  const lineOfSight = createLineOfSight(world, player.collider);
  const { halfExtents } = defaultCarConfig.chassis;
  let notice: string | null = null;
  let noticeUntil = Number.NEGATIVE_INFINITY;

  const showNotice = (text: string, now: number) => {
    notice = text;
    noticeUntil = now + NOTICE_MS;
  };

  const enterableDoor = (): { car: Car; door: number } | null => {
    if (control.mode !== 'foot' || player.stunned) return null;
    const p = player.body.translation();
    const { enterRange, enterMaxSpeed } = defaultPlayerConfig.car;
    const searchRange = enterRange + 2 * halfExtents.z;
    let nearestDistance = enterRange;
    reachable.door = -1;
    for (const car of cars) {
      const centre = car.snapshot.position;
      if (car.vehicle.damage.phase === 'wrecked') continue;
      if (Math.hypot(centre.x - p.x, centre.z - p.z) > searchRange || car.vehicle.speedMs() >= enterMaxSpeed) continue;
      for (let i = 0; i < DOOR_COUNT; i++) {
        doorPoint(car.vehicle, defaultPlayerConfig, i, door);
        const distance = Math.hypot(p.x - door.x, p.y - door.y, p.z - door.z);
        if (distance <= nearestDistance && lineOfSight(p, door, 0, car.vehicle.body)) {
          reachable.car = car;
          reachable.door = i;
          nearestDistance = distance;
        }
      }
    }
    return reachable.door >= 0 ? reachable : null;
  };

  const isDoorOpen = (car: Car, index: number) => {
    doorPoint(car.vehicle, defaultPlayerConfig, index, door);
    return lineOfSight(car.vehicle.body.translation(), door, defaultPlayerConfig.capsule.radius, car.vehicle.body);
  };

  const placeDriverDoor = (car: Car, entering: number) => {
    const preferred = entering === DRIVER_DOOR ? PASSENGER_DOOR : DRIVER_DOOR;
    if (isDoorOpen(car, preferred) || (entering !== REAR_DOOR && isDoorOpen(car, REAR_DOOR))) return;
    doorPoint(car.vehicle, defaultPlayerConfig, preferred, door);
  };

  const startEntering = (car: Car, index: number) => {
    const driven = car.role === 'traffic';
    traffic?.release(car);
    traffic?.lock(car);
    locked = true;
    telemetry.abortRuns();
    enterDoor = index;
    const p = player.body.translation();
    enterFrom.x = p.x;
    enterFrom.y = p.y;
    enterFrom.z = p.z;
    enterSeconds = 0;
    player.setActive(false);
    control.beginEntering(car);
    if (!driven) return;
    placeDriverDoor(car, index);
    onCarjack(car, door.x, door.z);
  };

  const exitTo = (x: number, z: number, yaw: number, groundY?: number) => {
    traffic?.park(control.current);
    telemetry.abortRuns();
    player.setActive(true);
    player.placeAt(x, z, yaw, groundY);
    playerSnapshot.capture();
    notice = null;
    control.exitCar();
  };

  const tryExit = (now: number) => {
    const { vehicle } = control.current;
    if (vehicle.speedMs() >= defaultPlayerConfig.car.exitMaxSpeed) {
      showNotice(STOP_TO_EXIT_HINT, now);
      return;
    }
    const car = vehicle.body.translation();
    const spot = findExitSpot(world, vehicle, defaultPlayerConfig, lineOfSight, roadIndex ? WATER_LEVEL : null);
    if (spot) {
      exitTo(spot.x, spot.z, Math.atan2(car.x - spot.x, car.z - spot.z), spot.y);
    } else if (roadIndex && isAdrift(world, vehicle.body)) {
      const road = roadIndex.nearest(car.x, car.z, (point) => isOpenStreet(world, point.x, point.z));
      exitTo(road.x, road.z, road.yaw);
      camera.snap();
    } else {
      showNotice(NO_EXIT_ROOM_HINT, now);
    }
  };

  return {
    update(input, now) {
      const interactPressed = control.mode === 'car' ? input.driver.interact : input.foot.interact;
      enterable = enterableDoor();
      if (interactPressed && !interactHeld) {
        if (control.mode === 'car') tryExit(now);
        else if (enterable) startEntering(enterable.car, enterable.door);
      }
      interactHeld = interactPressed;
    },
    advanceEntering(dt) {
      enterSeconds += dt;
      const t = Math.min(1, enterSeconds / defaultPlayerConfig.car.enterSeconds);
      doorPoint(control.current.vehicle, defaultPlayerConfig, enterDoor, door);
      enterTarget.x = enterFrom.x + (door.x - enterFrom.x) * t;
      enterTarget.y = enterFrom.y;
      enterTarget.z = enterFrom.z + (door.z - enterFrom.z) * t;
      player.body.setNextKinematicTranslation(enterTarget);
    },
    completeEntering() {
      if (control.mode === 'entering' && enterSeconds >= defaultPlayerConfig.car.enterSeconds) control.enterCar();
    },
    releaseLockWhenFar() {
      if (!locked || control.mode !== 'foot') return;
      const car = control.current.vehicle.body.translation();
      const p = player.body.translation();
      if (Math.hypot(car.x - p.x, car.z - p.z) <= defaultTrafficConfig.ring.despawnHidden) return;
      traffic?.lock(null);
      locked = false;
      control.releaseCar();
    },
    eject() {
      if (control.mode === 'foot') return;
      const { vehicle } = control.current;
      const car = vehicle.body.translation();
      const spot = findExitSpot(world, vehicle, defaultPlayerConfig, lineOfSight, roadIndex ? WATER_LEVEL : null);
      if (spot) exitTo(spot.x, spot.z, Math.atan2(car.x - spot.x, car.z - spot.z), spot.y);
      else exitTo(car.x, car.z, vehicle.heading(), car.y + vehicle.cfg.chassis.halfExtents.y);
    },
    hint(now) {
      if (notice && now >= noticeUntil) notice = null;
      return notice ?? (control.mode === 'foot' && enterable ? ENTER_HINT : null);
    },
  };
}
