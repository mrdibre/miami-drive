import type RAPIER from '@dimforge/rapier3d-compat';
import { defaultCarConfig } from '../../vehicle';
import { defaultPlayerConfig } from '../config';
import type { Player } from './player';

// The city build checks this same spot for a clear footprint, so it computes it from the same two configs.
export function besidePassengerDoor({ position, yaw }: { position: { x: number; z: number }; yaw: number }): { x: number; z: number } {
  const localX = defaultCarConfig.chassis.halfExtents.x + defaultPlayerConfig.car.spawnGap;
  const localZ = defaultPlayerConfig.car.doorOffsetZ;
  return {
    x: position.x + Math.cos(yaw) * localX + Math.sin(yaw) * localZ,
    z: position.z - Math.sin(yaw) * localX + Math.cos(yaw) * localZ,
  };
}

// Scene queries only see colliders after a world step, and placing the player probes for the ground.
export function placeAfterWorldStep(world: RAPIER.World, player: Player, spot: { x: number; z: number }, yaw: number): void {
  world.step();
  player.placeAt(spot.x, spot.z, yaw);
}
