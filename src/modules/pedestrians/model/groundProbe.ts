import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_WORLD, queryGroups } from '../../../shared/physics/collisionGroups';

const PROBE_ABOVE = 0.5;
const PROBE_REACH = 1;
const GROUND_GROUPS = queryGroups(GROUP_WORLD);

export type GroundProbe = (x: number, nearY: number, z: number) => number;

export function createGroundProbe(world: RAPIER.World): GroundProbe {
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  return (x, nearY, z) => {
    ray.origin.x = x;
    ray.origin.y = nearY + PROBE_ABOVE;
    ray.origin.z = z;
    const hit = world.castRay(ray, PROBE_REACH, false, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, GROUND_GROUPS);
    return hit ? ray.origin.y - hit.timeOfImpact : nearY;
  };
}
