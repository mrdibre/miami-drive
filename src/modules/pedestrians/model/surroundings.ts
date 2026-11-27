import type { Car, SignalState } from '../../traffic';

export interface PedestrianWorld {
  readonly cars: readonly Car[];
  signalState(junction: number, group: 0 | 1): SignalState;
  readonly player: { readonly x: number; readonly z: number; readonly driving: boolean };
  readonly threats: readonly { readonly x: number; readonly z: number }[];
}

export interface Surroundings {
  count: number;
  playerCar: number;
  readonly carHalfWidth: number;
  x: Float64Array;
  z: Float64Array;
  vx: Float64Array;
  vz: Float64Array;
  read(world: PedestrianWorld): void;
  carAt(x: number, z: number, margin: number): boolean;
  carAcross(ax: number, az: number, bx: number, bz: number, margin: number): boolean;
}

export function createSurroundings(halfExtents: { x: number; z: number }): Surroundings {
  let enter = 0;
  let leave = 1;

  function clipAxis(start: number, delta: number, half: number): boolean {
    if (delta === 0) return Math.abs(start) <= half;
    const t0 = (-half - start) / delta;
    const t1 = (half - start) / delta;
    enter = Math.max(enter, Math.min(t0, t1));
    leave = Math.min(leave, Math.max(t0, t1));
    return enter <= leave;
  }

  function segmentHitsBox(ax: number, az: number, bx: number, bz: number, halfX: number, halfZ: number): boolean {
    enter = 0;
    leave = 1;
    return clipAxis(ax, bx - ax, halfX) && clipAxis(az, bz - az, halfZ);
  }

  let fx = new Float64Array(0);
  let fz = new Float64Array(0);
  const localX = (s: Surroundings, i: number, x: number, z: number) => (x - s.x[i]!) * -fz[i]! + (z - s.z[i]!) * fx[i]!;
  const localZ = (s: Surroundings, i: number, x: number, z: number) => (x - s.x[i]!) * fx[i]! + (z - s.z[i]!) * fz[i]!;

  const surroundings: Surroundings = {
    count: 0,
    playerCar: -1,
    carHalfWidth: halfExtents.x,
    x: new Float64Array(0),
    z: new Float64Array(0),
    vx: new Float64Array(0),
    vz: new Float64Array(0),
    read(world) {
      const { cars } = world;
      if (cars.length > surroundings.x.length) {
        surroundings.x = new Float64Array(cars.length);
        surroundings.z = new Float64Array(cars.length);
        surroundings.vx = new Float64Array(cars.length);
        surroundings.vz = new Float64Array(cars.length);
        fx = new Float64Array(cars.length);
        fz = new Float64Array(cars.length);
      }
      surroundings.count = cars.length;
      surroundings.playerCar = -1;
      for (let i = 0; i < cars.length; i++) {
        const { body } = cars[i]!.vehicle;
        const t = body.translation();
        const v = body.linvel();
        const q = body.rotation();
        const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        surroundings.x[i] = t.x;
        surroundings.z[i] = t.z;
        surroundings.vx[i] = v.x;
        surroundings.vz[i] = v.z;
        fx[i] = -Math.sin(yaw);
        fz[i] = -Math.cos(yaw);
        if (world.player.driving && cars[i]!.role === 'player') surroundings.playerCar = i;
      }
    },
    carAt(x, z, margin) {
      const reach = Math.hypot(halfExtents.x, halfExtents.z) + margin;
      for (let i = 0; i < surroundings.count; i++) {
        const dx = x - surroundings.x[i]!;
        const dz = z - surroundings.z[i]!;
        if (dx * dx + dz * dz > reach * reach) continue;
        const inside = Math.abs(localX(surroundings, i, x, z)) < halfExtents.x + margin && Math.abs(localZ(surroundings, i, x, z)) < halfExtents.z + margin;
        if (inside) return true;
      }
      return false;
    },
    carAcross(ax, az, bx, bz, margin) {
      const midX = (ax + bx) / 2;
      const midZ = (az + bz) / 2;
      const reach = Math.hypot(bx - ax, bz - az) / 2 + Math.hypot(halfExtents.x, halfExtents.z) + margin;
      for (let i = 0; i < surroundings.count; i++) {
        const dx = midX - surroundings.x[i]!;
        const dz = midZ - surroundings.z[i]!;
        if (dx * dx + dz * dz > reach * reach) continue;
        const hit = segmentHitsBox(
          localX(surroundings, i, ax, az),
          localZ(surroundings, i, ax, az),
          localX(surroundings, i, bx, bz),
          localZ(surroundings, i, bx, bz),
          halfExtents.x + margin,
          halfExtents.z + margin,
        );
        if (hit) return true;
      }
      return false;
    },
  };
  return surroundings;
}
