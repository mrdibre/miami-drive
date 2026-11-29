import type RAPIER from '@dimforge/rapier3d-compat';
import type { InputFrame } from '../../../../shared/input/input';
import { isOpenStreet, WATER_LEVEL, type RoadIndex } from '../../../city';
import { defaultTrafficConfig, type Car, type Traffic } from '../../../traffic';
import { defaultCarConfig, type Telemetry } from '../../../vehicle';
import { defaultPlayerConfig } from '../../config';
import { boardingSeconds, type BoardingClip, clipFrameYaw, clipTime, doorOpening, doorSeconds, type HipsSample, isEntering, isLeft } from '../../model/boarding';
import type { Control } from '../../model/control';
import { standingHeight, type Player } from '../../model/player';
import type { BoardingPose } from '../../model/playerView';
import type { PlayerModel } from '../../model/playerModel';
import type { PlayerSnapshot } from '../../model/playerSnapshot';
import { createLineOfSight, DOOR_COUNT, doorPoint, DRIVER_DOOR, findExitSpot, isAdrift, PASSENGER_DOOR, REAR_DOOR } from './carDoor';

const ENTER_HINT = 'F — entrar no carro';
const STOP_TO_EXIT_HINT = 'Pare o carro para sair';
const NO_EXIT_ROOM_HINT = 'Sem espaço para sair';
const NOTICE_MS = 2000;

type Vec2 = { x: number; z: number };

interface Boarding {
  car: Car;
  clip: BoardingClip;
  seconds: number;
  origin: Vec2;
  y: number;
}

interface EnterExitCar {
  update(input: InputFrame, now: number): void;
  step(dt: number): void;
  readonly boarding: BoardingPose | null;
  releaseLockWhenFar(): void;
  hint(now: number): string | null;
  eject(): void;
}

const rotate = (angle: number, x: number, z: number, out: Vec2): Vec2 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  out.x = x * c + z * s;
  out.z = -x * s + z * c;
  return out;
};

export function createEnterExitCar({
  world,
  player,
  playerSnapshot,
  playerModel,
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
  playerModel: PlayerModel;
  cars: readonly Car[];
  traffic: Traffic | null;
  telemetry: Telemetry;
  roadIndex: RoadIndex | null;
  camera: { snap(): void };
  control: Control;
  onCarjack: (car: Car, doorX: number, doorZ: number) => void;
}): EnterExitCar {
  const cfg = defaultPlayerConfig;
  let interactHeld = false;
  let enterSeconds = 0;
  const enterFrom = { x: 0, y: 0, z: 0, yaw: 0 };
  const enterTarget = { x: 0, y: 0, z: 0, yaw: 0 };
  const door = { x: 0, y: 0, z: 0 };
  let enterDoor = -1;
  let enterClip: BoardingClip | null = null;
  const enterOrigin: Vec2 = { x: 0, z: 0 };
  let locked = false;
  const reachable = { car: control.current, door: -1 };
  let enterable: { car: Car; door: number } | null = null;
  const lineOfSight = createLineOfSight(world, player.collider);
  const { halfExtents } = defaultCarConfig.chassis;
  let notice: string | null = null;
  let noticeUntil = Number.NEGATIVE_INFINITY;
  let boarding: Boarding | null = null;
  let swing: { car: Car; clip: BoardingClip; seconds: number } | null = null;
  const pose: BoardingPose = { clip: 'enterLeft', time: 0 };
  const hips: HipsSample = { x: 0, y: 0, z: 0, facing: 0 };
  const scratch: Vec2 = { x: 0, z: 0 };
  const rotation: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };
  const translation = { x: 0, y: 0, z: 0 };

  const showNotice = (text: string, now: number) => {
    notice = text;
    noticeUntil = now + NOTICE_MS;
  };

  const boardingClip = (doorIndex: number, entering: boolean): BoardingClip | null => {
    if (doorIndex === REAR_DOOR) return null;
    const left = doorIndex === DRIVER_DOOR;
    if (entering) return left ? 'enterLeft' : 'enterRight';
    return left ? 'exitLeft' : 'exitRight';
  };

  // The clip's origin in the car's frame, chosen so the hips meet the seat as the character sits down (entering) or before it stands up (exiting).
  const clipOrigin = (clip: BoardingClip, out: Vec2): Vec2 => {
    const yaw = clipFrameYaw(clip);
    playerModel.hipsPaths[clip].at(clipTime(clip, isEntering(clip) ? boardingSeconds(clip) : 0), hips);
    rotate(yaw, hips.x, hips.z, scratch);
    out.x = (isLeft(clip) ? -cfg.car.seatX : cfg.car.seatX) - scratch.x;
    out.z = cfg.car.seatZ - scratch.z;
    return out;
  };

  // Where the hips are in the world, and the player yaw facing their way, at a moment of a boarding clip.
  const clipPoint = (car: Car, clip: BoardingClip, origin: Vec2, seconds: number, out: { x: number; z: number; yaw: number }) => {
    const heading = car.vehicle.heading();
    const frame = heading + clipFrameYaw(clip);
    playerModel.hipsPaths[clip].at(clipTime(clip, seconds), hips);
    rotate(clipFrameYaw(clip), hips.x, hips.z, scratch);
    rotate(heading, origin.x + scratch.x, origin.z + scratch.z, scratch);
    const centre = car.vehicle.body.translation();
    out.x = centre.x + scratch.x;
    out.z = centre.z + scratch.z;
    out.yaw = frame + hips.facing + Math.PI;
    return out;
  };

  const startSwing = (car: Car, clip: BoardingClip) => {
    if (swing) swing.car.view.setDoor(isLeft(swing.clip), 0);
    swing = { car, clip, seconds: 0 };
  };

  const enterableDoor = (): { car: Car; door: number } | null => {
    if (control.mode !== 'foot' || player.stunned) return null;
    const p = player.body.translation();
    const { enterRange, enterMaxSpeed } = cfg.car;
    const searchRange = enterRange + 2 * halfExtents.z;
    let nearestDistance = enterRange;
    reachable.door = -1;
    for (const car of cars) {
      const centre = car.snapshot.position;
      if (car.vehicle.damage.phase === 'wrecked') continue;
      if (Math.hypot(centre.x - p.x, centre.z - p.z) > searchRange || car.vehicle.speedMs() >= enterMaxSpeed) continue;
      for (let i = 0; i < DOOR_COUNT; i++) {
        doorPoint(car.vehicle, cfg, i, door);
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
    doorPoint(car.vehicle, cfg, index, door);
    return lineOfSight(car.vehicle.body.translation(), door, cfg.capsule.radius, car.vehicle.body);
  };

  const placeDriverDoor = (car: Car, entering: number) => {
    const preferred = entering === DRIVER_DOOR ? PASSENGER_DOOR : DRIVER_DOOR;
    if (isDoorOpen(car, preferred) || (entering !== REAR_DOOR && isDoorOpen(car, REAR_DOOR))) return;
    doorPoint(car.vehicle, cfg, preferred, door);
  };

  const startEntering = (car: Car, index: number) => {
    const driven = car.role === 'traffic';
    traffic?.release(car);
    traffic?.lock(car);
    locked = true;
    telemetry.abortRuns();
    enterDoor = index;
    enterClip = boardingClip(index, true);
    if (enterClip) clipOrigin(enterClip, enterOrigin);
    const p = player.body.translation();
    enterFrom.x = p.x;
    enterFrom.y = p.y;
    enterFrom.z = p.z;
    enterFrom.yaw = player.yaw;
    enterSeconds = 0;
    player.setActive(false);
    control.beginEntering(car);
    if (!driven) return;
    placeDriverDoor(car, index);
    onCarjack(car, door.x, door.z);
  };

  const exitTo = (x: number, z: number, yaw: number, groundY?: number) => {
    boarding = null;
    traffic?.park(control.current);
    telemetry.abortRuns();
    player.setActive(true);
    player.placeAt(x, z, yaw, groundY);
    playerSnapshot.capture();
    notice = null;
    control.exitCar();
  };

  const moveBody = (x: number, y: number, z: number, yaw: number) => {
    translation.x = x;
    translation.y = y;
    translation.z = z;
    rotation.y = Math.sin(yaw / 2);
    rotation.w = Math.cos(yaw / 2);
    player.body.setNextKinematicTranslation(translation);
    player.body.setNextKinematicRotation(rotation);
  };

  const startExiting = (car: Car, clip: BoardingClip, groundY: number): boolean => {
    const origin = clipOrigin(clip, { x: 0, z: 0 });
    const end = clipPoint(car, clip, origin, boardingSeconds(clip), { x: 0, z: 0, yaw: 0 });
    const y = groundY + standingHeight(cfg);
    if (!lineOfSight(car.vehicle.body.translation(), { x: end.x, y, z: end.z }, cfg.capsule.radius, car.vehicle.body)) return false;
    telemetry.abortRuns();
    boarding = { car, clip, seconds: 0, origin, y };
    const start = clipPoint(car, clip, origin, 0, enterTarget);
    player.body.setTranslation({ x: start.x, y, z: start.z }, true);
    moveBody(start.x, y, start.z, car.vehicle.heading() + clipFrameYaw(clip));
    playerSnapshot.capture();
    startSwing(car, clip);
    control.beginExiting();
    return true;
  };

  const tryExit = (now: number) => {
    const { vehicle } = control.current;
    if (vehicle.speedMs() >= cfg.car.exitMaxSpeed) {
      showNotice(STOP_TO_EXIT_HINT, now);
      return;
    }
    const car = vehicle.body.translation();
    const spot = findExitSpot(world, vehicle, cfg, lineOfSight, roadIndex ? WATER_LEVEL : null);
    if (spot) {
      const clip = boardingClip(spot.door, false);
      if (clip && startExiting(control.current, clip, spot.y)) return;
      exitTo(spot.x, spot.z, Math.atan2(car.x - spot.x, car.z - spot.z), spot.y);
    } else if (roadIndex && isAdrift(world, vehicle.body)) {
      const road = roadIndex.nearest(car.x, car.z, (point) => isOpenStreet(world, point.x, point.z));
      exitTo(road.x, road.z, road.yaw);
      camera.snap();
    } else {
      showNotice(NO_EXIT_ROOM_HINT, now);
    }
  };

  const walkToDoor = (dt: number) => {
    const car = control.current;
    enterSeconds += dt;
    const t = Math.min(1, enterSeconds / cfg.car.enterSeconds);
    const clip = enterClip;
    if (clip) {
      clipPoint(car, clip, enterOrigin, 0, enterTarget);
    } else {
      doorPoint(car.vehicle, cfg, enterDoor, door);
      enterTarget.x = door.x;
      enterTarget.z = door.z;
      enterTarget.yaw = Math.atan2(enterFrom.x - door.x, enterFrom.z - door.z);
    }
    let turn = enterTarget.yaw - enterFrom.yaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    moveBody(
      enterFrom.x + (enterTarget.x - enterFrom.x) * t,
      enterFrom.y,
      enterFrom.z + (enterTarget.z - enterFrom.z) * t,
      enterFrom.yaw + turn * t,
    );
    if (t < 1) return;
    if (!clip) {
      control.enterCar();
      return;
    }
    boarding = { car, clip, seconds: 0, origin: { ...enterOrigin }, y: enterFrom.y };
    startSwing(car, clip);
  };

  const advanceBoarding = (active: Boarding, dt: number) => {
    active.seconds = Math.min(active.seconds + dt, boardingSeconds(active.clip));
    const point = clipPoint(active.car, active.clip, active.origin, active.seconds, enterTarget);
    moveBody(point.x, active.y, point.z, active.car.vehicle.heading() + clipFrameYaw(active.clip));
    if (active.seconds < boardingSeconds(active.clip)) return;
    if (isEntering(active.clip)) {
      boarding = null;
      control.enterCar();
    } else {
      exitTo(point.x, point.z, point.yaw, active.y - standingHeight(cfg));
    }
  };

  const advanceSwing = (dt: number) => {
    if (!swing) return;
    swing.seconds += dt;
    const done = swing.seconds >= doorSeconds(swing.clip);
    swing.car.view.setDoor(isLeft(swing.clip), done ? 0 : doorOpening(swing.clip, swing.seconds));
    if (done) swing = null;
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
    step(dt) {
      advanceSwing(dt);
      if (boarding) advanceBoarding(boarding, dt);
      else if (control.mode === 'entering') walkToDoor(dt);
    },
    get boarding() {
      if (!boarding) return null;
      pose.clip = boarding.clip;
      pose.time = clipTime(boarding.clip, boarding.seconds);
      return pose;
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
      boarding = null;
      const { vehicle } = control.current;
      const car = vehicle.body.translation();
      const spot = findExitSpot(world, vehicle, cfg, lineOfSight, roadIndex ? WATER_LEVEL : null);
      if (spot) exitTo(spot.x, spot.z, Math.atan2(car.x - spot.x, car.z - spot.z), spot.y);
      else exitTo(car.x, car.z, vehicle.heading(), car.y + vehicle.cfg.chassis.halfExtents.y);
    },
    hint(now) {
      if (notice && now >= noticeUntil) notice = null;
      return notice ?? (control.mode === 'foot' && enterable ? ENTER_HINT : null);
    },
  };
}
