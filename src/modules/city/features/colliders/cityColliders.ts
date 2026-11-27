import RAPIER from '@dimforge/rapier3d-compat';
import { WORLD_COLLISION_GROUPS } from '../../../../shared/physics/collisionGroups';
import { SIDEWALK_TOP } from '../../config';
import type { CityData, CityTile } from '../../model/cityData';

const FRICTION = 1.0;
const PALM = { radius: 0.28, halfHeight: 3.5, base: 0, stride: 2 };
const HYDRANT = { radius: 0.16, halfHeight: 0.4, base: SIDEWALK_TOP, stride: 3 };

function addPosts(world: RAPIER.World, points: Float32Array, post: typeof PALM): void {
  for (let i = 0; i < points.length; i += post.stride) {
    world.createCollider(
      RAPIER.ColliderDesc.cylinder(post.halfHeight, post.radius)
        .setTranslation(points[i]!, post.base + post.halfHeight, points[i + 1]!)
        .setFriction(FRICTION)
        .setCollisionGroups(WORLD_COLLISION_GROUPS),
    );
  }
}

function mergeCollidable(tile: CityTile): { positions: Float32Array; indices: Uint32Array } {
  const meshes = [tile.buildings, tile.sidewalks, tile.ground];
  const positions = new Float32Array(meshes.reduce((sum, mesh) => sum + mesh.positions.length, 0));
  const indices = new Uint32Array(meshes.reduce((sum, mesh) => sum + mesh.indices.length, 0));
  let positionOffset = 0;
  let indexOffset = 0;
  for (const mesh of meshes) {
    const vertexOffset = positionOffset / 3;
    positions.set(mesh.positions, positionOffset);
    for (let i = 0; i < mesh.indices.length; i++) indices[indexOffset + i] = mesh.indices[i]! + vertexOffset;
    positionOffset += mesh.positions.length;
    indexOffset += mesh.indices.length;
  }
  return { positions, indices };
}

export function addCityColliders(world: RAPIER.World, city: CityData): void {
  for (const tile of city.tiles.values()) {
    const collidable = mergeCollidable(tile);
    if (collidable.indices.length > 0) {
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(collidable.positions, collidable.indices)
          .setFriction(FRICTION)
          .setCollisionGroups(WORLD_COLLISION_GROUPS),
      );
    }
    addPosts(world, tile.palms, PALM);
    addPosts(world, tile.hydrants, HYDRANT);
  }
}
