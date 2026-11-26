import type RAPIER from '@dimforge/rapier3d-compat';
import { closerHeading, isOpenStreet, type RoadIndex } from '../../../city';
import type { Car } from '../../../traffic';
import { defaultCarConfig, FALL_LIMIT_Y } from '../../../vehicle';
import { defaultPlayerConfig } from '../../config';
import type { Player } from '../../model/player';
import type { PlayerSnapshot } from '../../model/playerSnapshot';

const RESET_CAR_CLEARANCE = 0.3;

export function createRespawn({
  world,
  player,
  playerSnapshot,
  roadIndex,
  camera,
  control,
}: {
  world: RAPIER.World;
  player: Player;
  playerSnapshot: PlayerSnapshot;
  roadIndex: RoadIndex | null;
  camera: { snap(): void };
  control: { readonly current: Car };
}): { respawn(): void; hasFallen(): boolean } {
  const { halfExtents } = defaultCarConfig.chassis;
  const resetCarRadius = Math.hypot(halfExtents.x, halfExtents.z) + defaultPlayerConfig.capsule.radius + RESET_CAR_CLEARANCE;
  return {
    respawn() {
      const { x, z } = player.body.translation();
      if (roadIndex) {
        const car = control.current.vehicle.body.translation();
        const road = roadIndex.nearest(
          x,
          z,
          (point) => Math.hypot(point.x - car.x, point.z - car.z) > resetCarRadius && isOpenStreet(world, point.x, point.z),
        );
        player.placeAt(road.x, road.z, closerHeading(road.yaw, player.yaw));
      } else {
        player.placeAt(x, z, player.yaw);
      }
      playerSnapshot.capture();
      camera.snap();
    },
    hasFallen() {
      return roadIndex !== null && player.body.translation().y < FALL_LIMIT_Y;
    },
  };
}
