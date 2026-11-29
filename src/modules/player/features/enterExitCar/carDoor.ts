import RAPIER from '@dimforge/rapier3d-compat';
import type { Vehicle } from '../../../vehicle';
import { standingHeight } from '../../model/player';
import type { PlayerConfig } from '../../config';

type Vec3 = { x: number; y: number; z: number };

export type LineOfSight = (from: Vec3, to: Vec3, margin: number, car: RAPIER.RigidBody) => boolean;

export const DOOR_COUNT = 3;
export const DRIVER_DOOR = 0;
export const PASSENGER_DOOR = 1;
export const REAR_DOOR = 2;

const GROUND_PROBE_LIFT = 1;
const GROUND_PROBE_DEPTH = 3;
const MIN_GROUND_NORMAL_Y = 0.7;
const ADRIFT_GROUND_PROBE = 4;
const IDENTITY: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };
const DOWN: Vec3 = { x: 0, y: -1, z: 0 };
const FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

function carToWorld(body: RAPIER.RigidBody, local: Vec3, out: Vec3): Vec3 {
  const q = body.rotation();
  const t = body.translation();
  const cx = 2 * (q.y * local.z - q.z * local.y);
  const cy = 2 * (q.z * local.x - q.x * local.z);
  const cz = 2 * (q.x * local.y - q.y * local.x);
  out.x = t.x + local.x + q.w * cx + (q.y * cz - q.z * cy);
  out.y = t.y + local.y + q.w * cy + (q.z * cx - q.x * cz);
  out.z = t.z + local.z + q.w * cz + (q.x * cy - q.y * cx);
  return out;
}

const doorLocal: Vec3 = { x: 0, y: 0, z: 0 };

export function doorPoint(vehicle: Vehicle, cfg: PlayerConfig, index: number, out: Vec3): Vec3 {
  const { halfExtents } = vehicle.cfg.chassis;
  const side = halfExtents.x + cfg.car.doorGap;
  const rear = index === REAR_DOOR;
  doorLocal.x = rear ? 0 : index === 0 ? -side : side;
  doorLocal.z = rear ? halfExtents.z + cfg.car.rearGap : cfg.car.doorOffsetZ;
  return carToWorld(vehicle.body, doorLocal, out);
}

export function createLineOfSight(world: RAPIER.World, player: RAPIER.Collider): LineOfSight {
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  return (from, to, margin, car) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance === 0) return true;
    ray.origin.x = from.x;
    ray.origin.y = from.y;
    ray.origin.z = from.z;
    ray.dir.x = dx / distance;
    ray.dir.y = dy / distance;
    ray.dir.z = dz / distance;
    return world.castRay(ray, distance + margin, true, FLAGS, undefined, player, car) === null;
  };
}

export function findExitSpot(
  world: RAPIER.World,
  vehicle: Vehicle,
  cfg: PlayerConfig,
  lineOfSight: LineOfSight,
  waterLevel: number | null,
): (Vec3 & { door: number }) | null {
  const car = vehicle.body;
  const shape = new RAPIER.Capsule(cfg.capsule.halfHeight, cfg.capsule.radius);
  const centre = car.translation();
  const candidate: Vec3 = { x: 0, y: 0, z: 0 };

  const groundY = (): number | null => {
    const top = candidate.y + GROUND_PROBE_LIFT;
    const reach = GROUND_PROBE_LIFT + GROUND_PROBE_DEPTH;
    const ray = new RAPIER.Ray({ x: candidate.x, y: top, z: candidate.z }, DOWN);
    const toWater = waterLevel === null ? 0 : top - waterLevel;
    const hit = world.castRayAndGetNormal(ray, Math.max(reach, toWater), true, FLAGS, undefined, undefined, car);
    if (hit) return hit.timeOfImpact <= reach && hit.normal.y >= MIN_GROUND_NORMAL_Y ? top - hit.timeOfImpact : null;
    return toWater > 0 ? waterLevel : null;
  };

  const isFree = (position: Vec3) => {
    let overlap = false;
    world.intersectionsWithShape(
      position,
      IDENTITY,
      shape,
      () => {
        overlap = true;
        return false;
      },
      FLAGS,
    );
    return !overlap;
  };

  for (let i = 0; i < DOOR_COUNT; i++) {
    doorPoint(vehicle, cfg, i, candidate);
    if (!lineOfSight(centre, candidate, cfg.capsule.radius, car)) continue;
    const ground = groundY();
    if (ground === null) continue;
    if (isFree({ x: candidate.x, y: ground + standingHeight(cfg), z: candidate.z })) return { x: candidate.x, y: ground, z: candidate.z, door: i };
  }
  return null;
}

export function isAdrift(world: RAPIER.World, car: RAPIER.RigidBody): boolean {
  const ray = new RAPIER.Ray(car.translation(), DOWN);
  return world.castRay(ray, ADRIFT_GROUND_PROBE, true, FLAGS, undefined, undefined, car) === null;
}
