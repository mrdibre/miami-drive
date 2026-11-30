import RAPIER from '@dimforge/rapier3d-compat';
import type { Vector3 } from 'three/webgpu';
import { GROUP_WORLD, queryGroups } from '../../shared/physics/collisionGroups';

export type ViewObstruction = (from: Vector3, direction: Vector3, length: number) => number | null;

const WORLD_QUERY = queryGroups(GROUP_WORLD);

// Only the city's trimeshes (buildings, walls, ground) block the view. Posts, palms and fallen poles are thin
// cylinders and hulls; letting them block would make the camera jump in and out every time one passes behind the car.
const blocksView = (collider: RAPIER.Collider) => collider.shapeType() === RAPIER.ShapeType.TriMesh;

export function createViewObstruction(world: RAPIER.World): ViewObstruction {
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  return (from, direction, length) => {
    ray.origin = { x: from.x, y: from.y, z: from.z };
    ray.dir = { x: direction.x, y: direction.y, z: direction.z };
    const hit = world.castRay(ray, length, false, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, WORLD_QUERY, undefined, undefined, blocksView);
    return hit ? hit.timeOfImpact : null;
  };
}
