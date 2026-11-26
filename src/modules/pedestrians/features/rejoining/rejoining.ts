import type RAPIER from '@dimforge/rapier3d-compat';
import type { PedestrianConfig } from '../../config';
import { createGroundProbe } from '../../model/groundProbe';
import { moveBody, type Pedestrian } from '../../model/pedestrian';
import type { WalkwayGraph, WalkwaySpot } from '../../model/walkwayGraph';

const RISE_RATE = 2.6;

export interface Rejoining {
  aim(p: Pedestrian, radius: number, awayX: number, awayZ: number): boolean;
  rise(p: Pedestrian, dt: number): boolean;
  step(p: Pedestrian, dt: number, speed: number): boolean;
}

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createRejoining(world: RAPIER.World, graph: WalkwayGraph, cfg: PedestrianConfig): Rejoining {
  const groundHeight = createGroundProbe(world);
  const spot: WalkwaySpot = { edge: -1, distance: 0, x: 0, y: 0, z: 0 };
  let fromX = 0;
  let fromZ = 0;
  let awayX = 0;
  let awayZ = 0;
  const anywhere = () => true;
  const ahead = (x: number, z: number) => (x - fromX) * awayX + (z - fromZ) * awayZ >= 0;

  function rise(p: Pedestrian, dt: number): boolean {
    p.pitch = Math.max(p.pitch - RISE_RATE * dt, 0);
    return p.pitch === 0;
  }

  return {
    aim(p, radius, towardX, towardZ) {
      fromX = p.x;
      fromZ = p.z;
      awayX = towardX;
      awayZ = towardZ;
      const directed = (towardX !== 0 || towardZ !== 0) && graph.nearest(p.x, p.z, radius, ahead, spot);
      if (!directed && !graph.nearest(p.x, p.z, radius, anywhere, spot)) return false;
      p.targetEdge = spot.edge;
      p.targetDistance = spot.distance;
      p.targetX = spot.x;
      p.targetY = spot.y;
      p.targetZ = spot.z;
      return true;
    },
    rise,
    step(p, dt, speed) {
      if (!rise(p, dt)) return false;
      const dx = p.targetX - p.x;
      const dz = p.targetZ - p.z;
      const distance = Math.hypot(dx, dz);
      const stride = speed * dt;
      if (distance <= stride) {
        p.x = p.targetX;
        p.z = p.targetZ;
        return true;
      }
      p.headingX = dx / distance;
      p.headingZ = dz / distance;
      p.x += p.headingX * stride;
      p.z += p.headingZ * stride;
      const ground = groundHeight(p.x, p.y, p.z);
      p.y += Math.max(-cfg.ground.climbRate * dt, Math.min(cfg.ground.climbRate * dt, ground - p.y));
      const turn = wrapAngle(Math.atan2(-dx, -dz) - p.yaw);
      const maxTurn = cfg.turnRate * dt;
      p.yaw = wrapAngle(p.yaw + Math.max(-maxTurn, Math.min(maxTurn, turn)));
      moveBody(p, cfg);
      return false;
    },
  };
}
