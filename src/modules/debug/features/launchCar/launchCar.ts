import { NEUTRAL_INPUT, PARKED_INPUT, type DriverInput } from '../../../../shared/input/input';
import type { Player, PlayerMode } from '../../../player';
import type { Car, Traffic } from '../../../traffic';

const DEBUG_LAUNCH_SPEED = 8;
const DEBUG_LAUNCH_RELEASE_MS = 2000;

export function createLaunchCar({
  player,
  cars,
  traffic,
  control,
}: {
  player: Player;
  cars: readonly Car[];
  traffic: Traffic | null;
  control: { readonly mode: PlayerMode };
}): { launchCarAtPlayer(): void; parkedInput(car: Car, now: number): Readonly<DriverInput>; update(now: number): void } {
  let launched: Car | null = null;
  let launchReleaseUntil = Number.NEGATIVE_INFINITY;
  const isHandbrakeReleased = (car: Car, now: number) => car === launched && now < launchReleaseUntil;
  const nearestCar = (x: number, z: number) => {
    let nearest: Car | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const car of cars) {
      const p = car.vehicle.body.translation();
      const distance = Math.hypot(p.x - x, p.z - z);
      if (distance < nearestDistance) {
        nearest = car;
        nearestDistance = distance;
      }
    }
    return nearest;
  };
  const parkedInput = (car: Car, now: number) => (isHandbrakeReleased(car, now) ? NEUTRAL_INPUT.driver : PARKED_INPUT);

  return {
    launchCarAtPlayer() {
      if (control.mode !== 'foot') return;
      const target = player.body.translation();
      const launch = nearestCar(target.x, target.z);
      if (!launch) return;
      const { body } = launch.vehicle;
      const car = body.translation();
      const dx = target.x - car.x;
      const dz = target.z - car.z;
      const distance = Math.hypot(dx, dz);
      if (distance === 0) return;
      if (launch.role === 'traffic') traffic?.park(launch);
      body.setLinvel({ x: (dx / distance) * DEBUG_LAUNCH_SPEED, y: body.linvel().y, z: (dz / distance) * DEBUG_LAUNCH_SPEED }, true);
      launched = launch;
      launchReleaseUntil = performance.now() + DEBUG_LAUNCH_RELEASE_MS;
    },
    parkedInput,
    update(now) {
      if (launched?.role === 'parked') Object.assign(launched.inputs, parkedInput(launched, now));
      if (now >= launchReleaseUntil) launched = null;
    },
  };
}
