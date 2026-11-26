import type { Vehicle } from './vehicle';
import type { Snapshot } from './vehicleView';

export type SnapshotCar = { vehicle: Vehicle; snapshot: Snapshot };

export function captureSnapshot(car: SnapshotCar): void {
  const t = car.vehicle.body.translation();
  const r = car.vehicle.body.rotation();
  car.snapshot.position.set(t.x, t.y, t.z);
  car.snapshot.quaternion.set(r.x, r.y, r.z, r.w);
}
