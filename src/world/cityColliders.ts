import RAPIER from '@dimforge/rapier3d-compat';
import type { CityData } from './cityData';

const FRICTION = 1.0;
const STREET_PROBE_HEIGHT = 100;
const STREET_MAX_GROUND_Y = 0.5;
const STREET_FOOTPRINT_RADIUS = 3;
const STREET_FOOTPRINT_SAMPLES = 8;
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

function isStreetLevel(world: RAPIER.World, x: number, z: number): boolean {
  const hit = world.castRay(
    new RAPIER.Ray({ x, y: STREET_PROBE_HEIGHT, z }, { x: 0, y: -1, z: 0 }),
    2 * STREET_PROBE_HEIGHT,
    true,
    RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC,
  );
  return hit !== null && STREET_PROBE_HEIGHT - hit.timeOfImpact <= STREET_MAX_GROUND_Y;
}

export function isOpenStreet(world: RAPIER.World, x: number, z: number): boolean {
  if (!isStreetLevel(world, x, z)) return false;
  for (let i = 0; i < STREET_FOOTPRINT_SAMPLES; i++) {
    const angle = (2 * Math.PI * i) / STREET_FOOTPRINT_SAMPLES;
    const sampleX = x + Math.cos(angle) * STREET_FOOTPRINT_RADIUS;
    const sampleZ = z + Math.sin(angle) * STREET_FOOTPRINT_RADIUS;
    if (!isStreetLevel(world, sampleX, sampleZ)) return false;
  }
  return true;
}
