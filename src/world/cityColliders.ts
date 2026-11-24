import RAPIER from '@dimforge/rapier3d-compat';
import type { CityData } from './cityData';

const FRICTION = 1.0;
export const LAMP_RADIUS = 0.12;
export const LAMP_HALF_HEIGHT = 2.5;
export const PALM_RADIUS = 0.2;
export const PALM_HALF_HEIGHT = 3.5;

function addPosts(world: RAPIER.World, points: Float32Array, radius: number, halfHeight: number): void {
  for (let i = 0; i < points.length; i += 2) {
    world.createCollider(
      RAPIER.ColliderDesc.cylinder(halfHeight, radius)
        .setTranslation(points[i]!, halfHeight, points[i + 1]!)
        .setFriction(FRICTION),
    );
  }
}

export function addCityColliders(world: RAPIER.World, city: CityData): void {
  for (const tile of city.tiles.values()) {
    if (tile.collider.indices.length > 0) {
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(tile.collider.positions, tile.collider.indices).setFriction(FRICTION),
      );
    }
    addPosts(world, tile.lamps, LAMP_RADIUS, LAMP_HALF_HEIGHT);
    addPosts(world, tile.palms, PALM_RADIUS, PALM_HALF_HEIGHT);
  }
}
