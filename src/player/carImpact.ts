import RAPIER from '@dimforge/rapier3d-compat';
import type { Vehicle } from '../vehicle/vehicle';
import type { Player } from './player';
import type { PlayerConfig } from './playerConfig';

const IDENTITY: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };

export function createCarImpact(vehicle: Vehicle, player: Player, cfg: PlayerConfig): () => void {
  const { halfExtents } = vehicle.cfg.chassis;
  const chassis = new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z);
  const capsule = new RAPIER.Capsule(cfg.capsule.halfHeight, cfg.capsule.radius);

  let knockedThisContact = false;

  return () => {
    const car = vehicle.body.translation();
    const q = vehicle.body.rotation();
    const p = player.body.translation();
    const v = vehicle.body.velocityAtPoint(p);
    const own = player.velocity;
    const k = cfg.knockback;
    const slow = Math.hypot(v.x - own.x, v.z - own.z) <= k.minRelativeSpeed;
    player.setPushesBodies(Math.hypot(v.x, v.z) <= cfg.controller.pushMaxBodySpeed);
    if (!chassis.intersectsShape(car, q, capsule, p, IDENTITY)) {
      knockedThisContact = false;
      return;
    }
    if (slow) {
      if (!player.stunned) player.carry(v.x, v.z);
      return;
    }
    if (knockedThisContact) return;
    knockedThisContact = true;
    const rightX = 1 - 2 * (q.y * q.y + q.z * q.z);
    const rightZ = 2 * (q.x * q.z - q.w * q.y);
    const rightLength = Math.hypot(rightX, rightZ) || 1;
    const side = (p.x - car.x) * rightX + (p.z - car.z) * rightZ >= 0 ? 1 : -1;
    const push = (side * k.sideSpeed) / rightLength;
    player.knockBack(v.x * k.carVelocityScale + rightX * push, k.liftSpeed, v.z * k.carVelocityScale + rightZ * push);
  };
}
