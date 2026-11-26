import type RAPIER from '@dimforge/rapier3d-compat';
import { closerHeading, isOpenStreet, type RoadIndex } from '../../../city';
import { captureSnapshot } from '../../model/snapshot';
import type { Vehicle } from '../../model/vehicle';
import type { Snapshot } from '../../model/vehicleView';

export const FALL_LIMIT_Y = -3.5;

type ResettableCar = { vehicle: Vehicle; snapshot: Snapshot };

export function createCarReset(
  world: RAPIER.World,
  roadIndex: RoadIndex | null,
  telemetry: { abortRuns(): void },
): { reset(car: ResettableCar): void; hasSunk(car: ResettableCar): boolean } {
  return {
    reset(car) {
      const { vehicle } = car;
      if (roadIndex) {
        const { x, z } = vehicle.body.translation();
        // Road points within a car's footprint of the coast or the map edge would drop the car back into the water and loop the respawn.
        const road = roadIndex.nearest(x, z, (point) => isOpenStreet(world, point.x, point.z));
        vehicle.placeAt(road.x, road.z, closerHeading(road.yaw, vehicle.heading()));
      } else {
        vehicle.reset();
      }
      telemetry.abortRuns();
      captureSnapshot(car);
    },
    hasSunk(car) {
      return roadIndex !== null && car.vehicle.body.translation().y < FALL_LIMIT_Y;
    },
  };
}
