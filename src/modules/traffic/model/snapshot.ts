import type { Car } from './types';

export function captureSnapshot(car: Car): void {
  const t = car.vehicle.body.translation();
  const r = car.vehicle.body.rotation();
  car.snapshot.position.set(t.x, t.y, t.z);
  car.snapshot.quaternion.set(r.x, r.y, r.z, r.w);
}
