import RAPIER from '@dimforge/rapier3d-compat';
import { blastDamage, impactDamage } from '../../../../shared/health/health';
import { GROUP_WORLD, queryGroups } from '../../../../shared/physics/collisionGroups';
import { WATER_LEVEL } from '../../../city';
import type { Car } from '../../../traffic';
import { createPersonContact, defaultCarConfig } from '../../../vehicle';
import type { PedestrianConfig } from '../../config';
import { centreHeight, type Pedestrian } from '../../model/pedestrian';
import type { Surroundings } from '../../model/surroundings';

const LYING_PITCH = Math.PI / 2;
const FALL_RATE = 4;
const RAY_LIFT = 0.2;
const WALL_CLEARANCE = 0.05;
const MAX_AIR_SECONDS = 4;
const MIN_GROUND_NORMAL_Y = 0.7;
const PUSH_OUT_MARGIN = 0.05;
const ARC_GROUPS = queryGroups(GROUP_WORLD);
const ARC_FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

export interface Knockdown {
  pushedAside(p: Pedestrian, cars: readonly Car[], surroundings: Surroundings, dt: number): boolean;
  fall(p: Pedestrian, dt: number): boolean;
  blast(p: Pedestrian, x: number, z: number, radius: number, speed: number): void;
}

export function createKnockdown(world: RAPIER.World, cfg: PedestrianConfig): Knockdown {
  const { halfExtents } = defaultCarConfig.chassis;
  const contact = createPersonContact(cfg.capsule.radius, cfg.capsule.halfHeight);
  const reach = Math.hypot(halfExtents.x, halfExtents.z) + cfg.capsule.radius + cfg.capsule.halfHeight;
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const backOff = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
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

  function throwFrom(p: Pedestrian, vx: number, vz: number, fromX: number, fromZ: number, by: RAPIER.RigidBody | null, damage: number): void {
    p.health = Math.max(0, p.health - damage);
    p.vx = vx;
    p.vy = cfg.knockdown.liftSpeed;
    p.vz = vz;
    p.yaw = Math.atan2(p.x - fromX, p.z - fromZ);
    p.state = 'airborne';
    p.stateSeconds = 0;
    p.waitEdge = -1;
    p.knockedBy = by;
    p.threatX = fromX;
    p.threatZ = fromZ;
    p.body.setEnabled(false);
  }

  function launch(p: Pedestrian, body: RAPIER.RigidBody, v: RAPIER.Vector, car: RAPIER.Vector, speed: number): void {
    const k = cfg.knockdown;
    readAxes(body.rotation());
    const side = (p.x - car.x) * right.x + (p.z - car.z) * right.z >= 0 ? k.sideSpeed : -k.sideSpeed;
    throwFrom(p, v.x * k.carVelocityScale + right.x * side, v.z * k.carVelocityScale + right.z * side, car.x, car.z, body, impactDamage(speed, cfg.health.curve, cfg.health.max));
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

  function cast(r: RAPIER.Ray, x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    r.origin.x = x;
    r.origin.y = y;
    r.origin.z = z;
    r.dir.x = dx;
    r.dir.y = dy;
    r.dir.z = dz;
    return world.castRayAndGetNormal(r, 1, true, ARC_FLAGS, ARC_GROUPS);
  }

  function land(p: Pedestrian): void {
    p.state = p.health > 0 ? 'lying' : 'dead';
    p.stateSeconds = 0;
  }

  function fly(p: Pedestrian, dt: number): void {
    p.stateSeconds += dt;
    if (p.stateSeconds > MAX_AIR_SECONDS || p.y < WATER_LEVEL) {
      p.state = p.health > 0 ? 'stranded' : 'dead';
      return;
    }
    p.vy -= cfg.knockdown.gravity * dt;
    const dx = p.vx * dt;
    const dy = p.vy * dt;
    const dz = p.vz * dt;
    const hit = cast(ray, p.x, p.y + RAY_LIFT, p.z, dx, dy - RAY_LIFT, dz);
    if (!hit) {
      p.x += dx;
      p.y += dy;
      p.z += dz;
      return;
    }
    const t = hit.timeOfImpact;
    if (t <= 0) {
      if (hit.normal.y < MIN_GROUND_NORMAL_Y) {
        p.vx = 0;
        p.vz = 0;
      } else if (p.vy <= 0) {
        land(p);
      }
      return;
    }
    const hitX = p.x + dx * t;
    const hitY = p.y + RAY_LIFT + (dy - RAY_LIFT) * t;
    const hitZ = p.z + dz * t;
    if (hit.normal.y >= MIN_GROUND_NORMAL_Y) {
      p.x = hitX;
      p.y = hitY;
      p.z = hitZ;
      land(p);
      return;
    }
    const across = Math.hypot(hit.normal.x, hit.normal.z) || 1;
    const outX = (hit.normal.x / across) * p.radius;
    const outZ = (hit.normal.z / across) * p.radius;
    const cornered = cast(backOff, hitX + outX * WALL_CLEARANCE, hitY, hitZ + outZ * WALL_CLEARANCE, outX, 0, outZ) !== null;
    const stop = Math.max(0, t - WALL_CLEARANCE / (Math.hypot(dx, dy - RAY_LIFT, dz) || 1));
    p.x = cornered ? p.x + dx * stop : hitX + outX;
    p.y += dy * t;
    p.z = cornered ? p.z + dz * stop : hitZ + outZ;
    p.vx = 0;
    p.vz = 0;
    p.vy = Math.min(p.vy, 0);
  }

  return {
    pushedAside(p, cars, s, dt) {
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
          touched ??= body;
          continue;
        }
        const car = body.translation();
        const v = body.velocityAtPoint(centre);
        const closing = closingSpeed(p, v, car, dt);
        if (closing > cfg.knockdown.minRelativeSpeed) {
          launch(p, body, v, car, closing);
          return false;
        }
        touched ??= body;
      }
      if (!latched) p.knockedBy = null;
      if (!touched) return false;
      pushOut(p, touched, touched === p.knockedBy);
      return true;
    },
    blast(p, x, z, radius, speed) {
      const dx = p.x - x;
      const dz = p.z - z;
      const distance = Math.hypot(dx, dz);
      if (distance >= radius) return;
      const away = (speed * (1 - distance / radius)) / (distance || 1);
      const { max, lethalRadius, harmRadius } = cfg.health;
      throwFrom(p, dx * away, dz * away, x, z, null, blastDamage(distance, lethalRadius, harmRadius, max));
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
