import type { RoadIndex } from '../city';

const TRACK_PLACE = 'PISTA DE TESTES';
const CITY_FALLBACK_PLACE = 'SOUTH BEACH';
const PLACE_RADIUS = 30;
const PLACE_INTERVAL_MS = 500;

function cityPlace(roadIndex: RoadIndex, x: number, z: number): string {
  const road = roadIndex.nearest(x, z, (point) => point.name !== null);
  return road.distance <= PLACE_RADIUS && road.name ? road.name.toUpperCase() : CITY_FALLBACK_PLACE;
}

export function createPlaceName(roadIndex: RoadIndex | null): { update(now: number, x: number, z: number): string } {
  let place = roadIndex ? CITY_FALLBACK_PLACE : TRACK_PLACE;
  let placeUpdatedAt = Number.NEGATIVE_INFINITY;
  return {
    update(now, x, z) {
      if (roadIndex && now - placeUpdatedAt >= PLACE_INTERVAL_MS) {
        placeUpdatedAt = now;
        place = cityPlace(roadIndex, x, z);
      }
      return place;
    },
  };
}
