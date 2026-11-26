import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_WORLD, queryGroups } from '../../../../shared/physics/collisionGroups';
import type { Car } from '../../../traffic';
import { createPersonContact, defaultCarConfig } from '../../../vehicle';
import type { PedestrianConfig } from '../../config';
import { centreHeight, type Pedestrian } from '../../model/pedestrian';
import type { Surroundings } from '../../model/surroundings';

const LYING_PITCH = Math.PI / 2;
const FALL_RATE = 4;
const LAUNCH_LIFT = 0.05;
const MAX_AIR_SECONDS = 4;
const MIN_GROUND_NORMAL_Y = 0.7;
const PUSH_OUT_MARGIN = 0.05;
const ARC_GROUPS = queryGroups(GROUP_WORLD);
const ARC_FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

export type Contact = 'none' | 'launched' | 'pushed';

export interface Knockdown {
  collide(p: Pedestrian, cars: readonly Car[], surroundings: Surroundings, dt: number): Contact;
  fall(p: Pedestrian, dt: number): boolean;
}

export function createKnockdown(world: RAPIER.World, cfg: PedestrianConfig): Knockdown {
  const { halfExtents } = defaultCarConfig.chassis;
  const contact = createPersonContact(cfg.capsule.radius, cfg.capsule.halfHeight);
  const reach = Math.hypot(halfExtents.x, halfExtents.z) + cfg.capsule.radius + cfg.capsule.halfHeight;
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const centre = { x: 0, y: 0, z: 0 };
  const right = { x: 0, z: 0 };
  const back = { x: 0, z: 0 };

  function readAxes(q: RAPIER.Rotation): void {
    const rx = 1 - 2 * (q.y * q.y + q.z * q.z);
    const rz = 2 * (q.x * q.z - q.w * q.y);
    const rightLength = Math.hypot(rx, rz) || 1;
    right.x = rx / rightLength;
    right.z = rz / rightLength;
    const bx = 2 * (q.x * q.z + q.w * q.y);
    const bz = 1 - 2 * (q.x * q.x + q.y * q.y);
    const backLength = Math.hypot(bx, bz) || 1;
    back.x = bx / backLength;
    back.z = bz / backLength;
  }

  function launch(p: Pedestrian, body: RAPIER.RigidBody, v: RAPIER.Vector, car: RAPIER.Vector): void {
    const k = cfg.knockdown;
    readAxes(body.rotation());
    const side = (p.x - car.x) * right.x + (p.z - car.z) * right.z >= 0 ? k.sideSpeed : -k.sideSpeed;
    p.vx = v.x * k.carVelocityScale + right.x * side;
    p.vy = k.liftSpeed;
    p.vz = v.z * k.carVelocityScale + right.z * side;
    p.y += LAUNCH_LIFT;
    p.yaw = Math.atan2(p.x - car.x, p.z - car.z);
    p.state = 'airborne';
    p.stateSeconds = 0;
    p.waitEdge = -1;
    p.knockedBy = body;
    p.threatX = car.x;
    p.threatZ = car.z;
    p.body.setEnabled(false);
  }

  function pushOut(p: Pedestrian, body: RAPIER.RigidBody, sidewaysOnly: boolean): void {
    const car = body.translation();
    readAxes(body.rotation());
    const dx = p.x - car.x;
    const dz = p.z - car.z;
    let localX = dx * right.x + dz * right.z;
    let localZ = dx * back.x + dz * back.z;
    const reachX = halfExtents.x + p.radius + PUSH_OUT_MARGIN;
    const reachZ = halfExtents.z + p.radius + PUSH_OUT_MARGIN;
    if (sidewaysOnly || reachX - Math.abs(localX) <= reachZ - Math.abs(localZ)) localX = localX < 0 ? -reachX : reachX;
    else localZ = localZ < 0 ? -reachZ : reachZ;
    p.x = car.x + right.x * localX + back.x * localZ;
    p.z = car.z + right.z * localX + back.z * localZ;
    p.knockedBy = body;
    p.threatX = car.x;
    p.threatZ = car.z;
  }

  function closingSpeed(p: Pedestrian, v: RAPIER.Vector, car: RAPIER.Vector, dt: number): number {
    const dx = p.x - car.x;
    const dz = p.z - car.z;
    const length = Math.hypot(dx, dz) || 1;
    const ownAway = ((p.x - p.prevX) * dx + (p.z - p.prevZ) * dz) / (length * dt);
    return (v.x * dx + v.z * dz) / length - Math.max(0, ownAway);
  }

  function fly(p: Pedestrian, dt: number): void {
    p.stateSeconds += dt;
    if (p.stateSeconds > MAX_AIR_SECONDS) {
      p.state = 'stranded';
      return;
    }
    p.vy -= cfg.knockdown.gravity * dt;
    ray.origin.x = p.x;
    ray.origin.y = p.y;
    ray.origin.z = p.z;
    ray.dir.x = p.vx * dt;
    ray.dir.y = p.vy * dt;
    ray.dir.z = p.vz * dt;
    const hit = world.castRayAndGetNormal(ray, 1, true, ARC_FLAGS, ARC_GROUPS);
    if (!hit || hit.timeOfImpact <= 0) {
      p.x += ray.dir.x;
      p.y += ray.dir.y;
      p.z += ray.dir.z;
      return;
    }
    p.x += ray.dir.x * hit.timeOfImpact;
    p.y += ray.dir.y * hit.timeOfImpact;
    p.z += ray.dir.z * hit.timeOfImpact;
    if (hit.normal.y >= MIN_GROUND_NORMAL_Y) {
      p.state = 'lying';
      p.stateSeconds = 0;
      return;
    }
    const across = Math.hypot(hit.normal.x, hit.normal.z) || 1;
    p.x += (hit.normal.x / across) * p.radius;
    p.z += (hit.normal.z / across) * p.radius;
    p.vx = 0;
    p.vz = 0;
    p.vy = Math.min(p.vy, 0);
  }

  return {
    collide(p, cars, s, dt) {
      centre.x = p.x;
      centre.y = p.y + centreHeight(cfg);
      centre.z = p.z;
      let latched = false;
      let touched: RAPIER.RigidBody | null = null;
      for (let i = 0; i < s.count; i++) {
        const dx = p.x - s.x[i]!;
        const dz = p.z - s.z[i]!;
        if (dx * dx + dz * dz > reach * reach) continue;
        const { body } = cars[i]!.vehicle;
        if (!contact.touching(body, centre.x, centre.y, centre.z)) continue;
        if (body === p.knockedBy) {
          latched = true;
          touched = body;
          continue;
        }
        const car = body.translation();
        const v = body.velocityAtPoint(centre);
        if (closingSpeed(p, v, car, dt) > cfg.knockdown.minRelativeSpeed) {
          launch(p, body, v, car);
          return 'launched';
        }
        touched ??= body;
      }
      if (!latched) p.knockedBy = null;
      if (!touched) return 'none';
      pushOut(p, touched, latched);
      return 'pushed';
    },
    fall(p, dt) {
      p.pitch = Math.min(p.pitch + FALL_RATE * dt, LYING_PITCH);
      if (p.state === 'airborne') {
        fly(p, dt);
        return false;
      }
      if (p.state !== 'lying') return false;
      p.stateSeconds += dt;
      return p.stateSeconds >= cfg.knockdown.downSeconds;
    },
  };
}
