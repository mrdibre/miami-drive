import type RAPIER from '@dimforge/rapier3d-compat';
import { defaultCarConfig } from '../../vehicle';
import type { Player } from './player';

const DOOR_GAP = 2;
const DOOR_Z = -0.3;

export function besidePassengerDoor({ position, yaw }: { position: { x: number; z: number }; yaw: number }): { x: number; z: number } {
  const localX = defaultCarConfig.chassis.halfExtents.x + DOOR_GAP;
  return {
    x: position.x + Math.cos(yaw) * localX + Math.sin(yaw) * DOOR_Z,
    z: position.z - Math.sin(yaw) * localX + Math.cos(yaw) * DOOR_Z,
  };
}

// Scene queries only see colliders after a world step, and placing the player probes for the ground.
export function placeAfterWorldStep(world: RAPIER.World, player: Player, spot: { x: number; z: number }, yaw: number): void {
  world.step();
  player.placeAt(spot.x, spot.z, yaw);
}
