import RAPIER from '@dimforge/rapier3d-compat';
import type { Vehicle } from '../vehicle/vehicle';
import { standingHeight } from './player';
import type { PlayerConfig } from './playerConfig';

type Vec3 = { x: number; y: number; z: number };

const GROUND_PROBE_LIFT = 1;
const GROUND_PROBE_DEPTH = 3;
const MIN_GROUND_NORMAL_Y = 0.7;
const ADRIFT_GROUND_PROBE = 4;
const IDENTITY: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };
const DOWN: Vec3 = { x: 0, y: -1, z: 0 };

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

const driverDoorLocal: Vec3 = { x: 0, y: 0, z: 0 };

export function driverDoorPoint(vehicle: Vehicle, cfg: PlayerConfig, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  driverDoorLocal.x = -(vehicle.cfg.chassis.halfExtents.x + cfg.car.doorGap);
  driverDoorLocal.z = cfg.car.doorOffsetZ;
  return carToWorld(vehicle.body, driverDoorLocal, out);
}

export function exitCandidates(vehicle: Vehicle, cfg: PlayerConfig): Vec3[] {
  const { halfExtents } = vehicle.cfg.chassis;
  const side = halfExtents.x + cfg.car.doorGap;
  return [
    { x: -side, y: 0, z: cfg.car.doorOffsetZ },
    { x: side, y: 0, z: cfg.car.doorOffsetZ },
    { x: 0, y: 0, z: halfExtents.z + cfg.car.rearGap },
  ].map((local) => carToWorld(vehicle.body, local, { x: 0, y: 0, z: 0 }));
}

export function findExitSpot(
  world: RAPIER.World,
  candidates: readonly Vec3[],
  cfg: PlayerConfig,
  car: RAPIER.RigidBody,
  waterLevel: number | null,
): Vec3 | null {
  const shape = new RAPIER.Capsule(cfg.capsule.halfHeight, cfg.capsule.radius);
  const flags = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
  const centre = car.translation();

  const reachable = (spot: Vec3) => {
    const dx = spot.x - centre.x;
    const dy = spot.y - centre.y;
    const dz = spot.z - centre.z;
    const distance = Math.hypot(dx, dy, dz);
    const ray = new RAPIER.Ray(centre, { x: dx / distance, y: dy / distance, z: dz / distance });
    return world.castRay(ray, distance + cfg.capsule.radius, true, flags, undefined, undefined, car) === null;
  };

  const groundY = (spot: Vec3): number | null => {
    const top = spot.y + GROUND_PROBE_LIFT;
    const ray = new RAPIER.Ray({ x: spot.x, y: top, z: spot.z }, DOWN);
    const hit = world.castRayAndGetNormal(ray, GROUND_PROBE_LIFT + GROUND_PROBE_DEPTH, true, flags, undefined, undefined, car);
    if (hit) return hit.normal.y >= MIN_GROUND_NORMAL_Y ? top - hit.timeOfImpact : null;
    return waterLevel;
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
      flags,
    );
    return !overlap;
  };

  for (const candidate of candidates) {
    if (!reachable(candidate)) continue;
    const ground = groundY(candidate);
    if (ground === null) continue;
    if (isFree({ x: candidate.x, y: ground + standingHeight(cfg), z: candidate.z })) return { x: candidate.x, y: ground, z: candidate.z };
  }
  return null;
}

export function isAdrift(world: RAPIER.World, car: RAPIER.RigidBody): boolean {
  const ray = new RAPIER.Ray(car.translation(), DOWN);
  return world.castRay(ray, ADRIFT_GROUND_PROBE, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, car) === null;
}
