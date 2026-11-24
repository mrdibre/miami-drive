import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_CAR, GROUP_WORLD, queryGroups } from '../physics/collisionGroups';
import type { Vehicle } from '../vehicle/vehicle';
import type { Player } from './player';
import type { PlayerConfig } from './playerConfig';

type Vec3 = { x: number; y: number; z: number };

const IDENTITY: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };
const PUSH_OUT_MARGIN = 0.05;
const OBSTACLE_GROUPS = queryGroups(GROUP_WORLD | GROUP_CAR);

const horizontalUnit = (x: number, z: number) => {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, z: z / length };
};

export function createCarImpact(world: RAPIER.World, vehicle: Vehicle, player: Player, cfg: PlayerConfig): () => void {
  const { halfExtents } = vehicle.cfg.chassis;
  const chassis = new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z);
  const capsule = new RAPIER.Capsule(cfg.capsule.halfHeight, cfg.capsule.radius);
  const probe: Vec3 = { x: 0, y: 0, z: 0 };

  let knockedThisContact = false;
  let overlapFound = false;
  const markOverlap = () => {
    overlapFound = true;
    return false;
  };

  function isFree(position: Vec3): boolean {
    overlapFound = false;
    world.intersectionsWithShape(position, IDENTITY, capsule, markOverlap, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, OBSTACLE_GROUPS, player.collider);
    return !overlapFound;
  }

  function pushOut(car: Vec3, q: RAPIER.Rotation, p: Vec3): void {
    const right = horizontalUnit(1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.z - q.w * q.y));
    const forward = horizontalUnit(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    const dx = p.x - car.x;
    const dz = p.z - car.z;
    const localX = dx * right.x + dz * right.z;
    const localZ = dx * forward.x + dz * forward.z;
    const reachX = halfExtents.x + cfg.capsule.radius + PUSH_OUT_MARGIN;
    const reachZ = halfExtents.z + cfg.capsule.radius + PUSH_OUT_MARGIN;
    const sideX = localX >= 0 ? 1 : -1;
    const sideZ = localZ >= 0 ? 1 : -1;
    const candidates = [
      { x: sideX * reachX, z: localZ, cost: reachX - Math.abs(localX) },
      { x: -sideX * reachX, z: localZ, cost: reachX + Math.abs(localX) },
      { x: localX, z: sideZ * reachZ, cost: reachZ - Math.abs(localZ) },
      { x: localX, z: -sideZ * reachZ, cost: reachZ + Math.abs(localZ) },
    ].sort((a, b) => a.cost - b.cost);
    for (const local of candidates) {
      probe.x = car.x + right.x * local.x + forward.x * local.z;
      probe.y = p.y;
      probe.z = car.z + right.z * local.x + forward.z * local.z;
      if (isFree(probe)) {
        player.placeAt(probe.x, probe.z, player.yaw);
        return;
      }
    }
  }

  return () => {
    const car = vehicle.body.translation();
    const q = vehicle.body.rotation();
    const p = player.body.translation();
    const v = vehicle.body.velocityAtPoint(p);
    const own = player.velocity;
    const k = cfg.knockback;
    const carSpeed = Math.hypot(v.x, v.z);
    player.setPushesBodies(carSpeed <= cfg.controller.pushMaxBodySpeed);
    if (!chassis.intersectsShape(car, q, capsule, p, IDENTITY)) {
      knockedThisContact = false;
      return;
    }
    const toPlayer = horizontalUnit(p.x - car.x, p.z - car.z);
    const closingSpeed = v.x * toPlayer.x + v.z * toPlayer.z - Math.max(0, own.x * toPlayer.x + own.z * toPlayer.z);
    if (closingSpeed > k.minRelativeSpeed && !knockedThisContact) {
      knockedThisContact = true;
      const right = horizontalUnit(1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.z - q.w * q.y));
      const side = (p.x - car.x) * right.x + (p.z - car.z) * right.z >= 0 ? k.sideSpeed : -k.sideSpeed;
      player.knockBack(v.x * k.carVelocityScale + right.x * side, k.liftSpeed, v.z * k.carVelocityScale + right.z * side);
      return;
    }
    if (player.stunned) return;
    if (knockedThisContact || carSpeed <= cfg.controller.pushMaxBodySpeed) pushOut(car, q, p);
    else player.carry(v.x, v.z);
  };
}
