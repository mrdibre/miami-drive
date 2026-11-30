import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_WORLD, queryGroups } from '../../../../shared/physics/collisionGroups';
import type { PedestrianConfig } from '../../config';
import { createGroundProbe } from '../../model/groundProbe';
import { moveBody, type Pedestrian } from '../../model/pedestrian';
import { isSidewalk, type WalkwayGraph, type WalkwaySpot } from '../../model/walkwayGraph';

const SIGHT_HEIGHT = 0.45;
const BOLT_PROBE = 2;
const BOLT_ANGLES = [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2];
const SIGHT_GROUPS = queryGroups(GROUP_WORLD);
const SIGHT_FLAGS = RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

export interface Rejoining {
  aim(p: Pedestrian, radius: number, awayX: number, awayZ: number): boolean;
  bolt(p: Pedestrian, awayX: number, awayZ: number): boolean;
  rise(p: Pedestrian, dt: number): boolean;
  walkTo(p: Pedestrian, dt: number, speed: number): boolean;
  run(p: Pedestrian, dt: number, speed: number, seconds: number): boolean;
}

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createRejoining(world: RAPIER.World, graph: WalkwayGraph, cfg: PedestrianConfig): Rejoining {
  const groundHeight = createGroundProbe(world);
  const sight = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  const spot: WalkwaySpot = { edge: -1, distance: 0, x: 0, y: 0, z: 0 };
  let seeker: Pedestrian | null = null;
  let awayX = 0;
  let awayZ = 0;
  let sidewalkOnly = true;

  function isClear(p: Pedestrian, dirX: number, dirZ: number, distance: number): boolean {
    sight.origin.x = p.x;
    sight.origin.y = p.y + SIGHT_HEIGHT;
    sight.origin.z = p.z;
    sight.dir.x = dirX;
    sight.dir.y = 0;
    sight.dir.z = dirZ;
    return world.castRay(sight, distance, true, SIGHT_FLAGS, SIGHT_GROUPS) === null;
  }

  const ahead = (x: number, z: number) => (x - seeker!.x) * awayX + (z - seeker!.z) * awayZ >= 0;
  const reachable = (edge: number, x: number, z: number) => {
    if (sidewalkOnly && !isSidewalk(graph.edges[edge]!)) return false;
    if ((awayX !== 0 || awayZ !== 0) && !ahead(x, z)) return false;
    const distance = Math.hypot(x - seeker!.x, z - seeker!.z);
    return distance === 0 || isClear(seeker!, (x - seeker!.x) / distance, (z - seeker!.z) / distance, distance);
  };

  function search(p: Pedestrian, radius: number, towardX: number, towardZ: number, sidewalks: boolean): boolean {
    awayX = towardX;
    awayZ = towardZ;
    sidewalkOnly = sidewalks;
    return graph.nearest(p.x, p.z, radius, reachable, spot);
  }

  function stride(p: Pedestrian, dirX: number, dirZ: number, length: number, dt: number): void {
    p.headingX = dirX;
    p.headingZ = dirZ;
    p.x += dirX * length;
    p.z += dirZ * length;
    const ground = groundHeight(p.x, p.y, p.z);
    p.y += Math.max(-cfg.ground.climbRate * dt, Math.min(cfg.ground.climbRate * dt, ground - p.y));
    const turn = wrapAngle(Math.atan2(-dirX, -dirZ) - p.yaw);
    const maxTurn = cfg.turnRate * dt;
    p.yaw = wrapAngle(p.yaw + Math.max(-maxTurn, Math.min(maxTurn, turn)));
    moveBody(p, cfg);
  }

  return {
    aim(p, radius, towardX, towardZ) {
      seeker = p;
      const directed = towardX !== 0 || towardZ !== 0;
      const found =
        (directed && search(p, radius, towardX, towardZ, true)) ||
        search(p, radius, 0, 0, true) ||
        (directed && search(p, radius, towardX, towardZ, false)) ||
        search(p, radius, 0, 0, false);
      if (!found) return false;
      p.targetEdge = spot.edge;
      p.targetDistance = spot.distance;
      p.targetX = spot.x;
      p.targetZ = spot.z;
      return true;
    },
    bolt(p, towardX, towardZ) {
      const base = Math.atan2(towardX, towardZ);
      for (const offset of BOLT_ANGLES) {
        const dirX = Math.sin(base + offset);
        const dirZ = Math.cos(base + offset);
        if (!isClear(p, dirX, dirZ, BOLT_PROBE)) continue;
        p.vx = dirX;
        p.vz = dirZ;
        p.stateSeconds = 0;
        return true;
      }
      return false;
    },
    rise(p, dt) {
      p.riseSeconds = Math.min(p.riseSeconds + dt, cfg.knockdown.riseSeconds);
      return p.riseSeconds === cfg.knockdown.riseSeconds;
    },
    walkTo(p, dt, speed) {
      const dx = p.targetX - p.x;
      const dz = p.targetZ - p.z;
      const distance = Math.hypot(dx, dz);
      const length = speed * dt;
      if (distance <= length) {
        p.x = p.targetX;
        p.z = p.targetZ;
        return true;
      }
      stride(p, dx / distance, dz / distance, length, dt);
      return false;
    },
    run(p, dt, speed, seconds) {
      p.stateSeconds += dt;
      const length = speed * dt;
      if (p.stateSeconds >= seconds || !isClear(p, p.vx, p.vz, length + p.radius)) return true;
      stride(p, p.vx, p.vz, length, dt);
      return false;
    },
  };
}
