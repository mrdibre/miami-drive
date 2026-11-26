import RAPIER from '@dimforge/rapier3d-compat';
import { defaultCarConfig } from '../../config';

const IDENTITY: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };

export interface PersonContact {
  touching(body: RAPIER.RigidBody, x: number, y: number, z: number): boolean;
}

export function createPersonContact(radius: number, halfHeight: number): PersonContact {
  const { halfExtents } = defaultCarConfig.chassis;
  const chassis = new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z);
  const capsule = new RAPIER.Capsule(halfHeight, radius);
  const centre = { x: 0, y: 0, z: 0 };
  return {
    touching(body, x, y, z) {
      centre.x = x;
      centre.y = y;
      centre.z = z;
      return chassis.intersectsShape(body.translation(), body.rotation(), capsule, centre, IDENTITY);
    },
  };
}
