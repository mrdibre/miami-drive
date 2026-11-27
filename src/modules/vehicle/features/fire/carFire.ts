import type RAPIER from '@dimforge/rapier3d-compat';
import type { Scene } from 'three/webgpu';
import type { Vehicle } from '../../model/vehicle';
import type { VehicleView } from '../../model/vehicleView';
import type { FireConfig } from './config';
import { createFireView } from './fireView';

const SMOKE_RATE = 14;
const FLAME_RATE = 40;
const HOOD_INSET = 0.7;
const HOOD_LIFT = 0.1;
const HOOD_SPREAD = 0.35;
const SMOKE_RISE = 1.3;
const SMOKE_DRIFT = 0.4;
const FLAME_RISE = 2.4;
const FLAME_DRIFT = 0.5;
const BURST_PUFFS = 14;
const BURST_FLAMES = 24;
const BURST_SPEED = 5;

export interface Blast {
  x: number;
  y: number;
  z: number;
  radius: number;
  speed: number;
  source: Vehicle;
}

interface FireCar {
  vehicle: Vehicle;
}

interface DamageHits {
  hit(vehicle: Vehicle, severity: number, localX: number, localZ: number): void;
}

export interface CarFire {
  step(cars: readonly FireCar[], dt: number): void;
  syncViews(cars: readonly { vehicle: Vehicle; view: VehicleView }[], alpha: number): void;
  ignite(vehicle: Vehicle): void;
  onBlast(listener: (blast: Blast) => void): void;
}

interface Emitter {
  smoke: number;
  flame: number;
}

const spread = (amount: number) => (Math.random() * 2 - 1) * amount;

export function createCarFire(scene: Scene, damage: DamageHits, cfg: FireConfig): CarFire {
  const view = createFireView();
  scene.add(view.group);
  const emitters = new WeakMap<Vehicle, Emitter>();
  const listeners: ((blast: Blast) => void)[] = [];
  const local = { x: 0, y: 0, z: 0 };
  const out = { x: 0, y: 0, z: 0 };
  const impulse = { x: 0, y: 0, z: 0 };

  const emitterOf = (vehicle: Vehicle) => {
    let emitter = emitters.get(vehicle);
    if (!emitter) {
      emitter = { smoke: 0, flame: 0 };
      emitters.set(vehicle, emitter);
    }
    return emitter;
  };

  function toWorld(q: RAPIER.Rotation, t: RAPIER.Vector, v: { x: number; y: number; z: number }): void {
    const cx = 2 * (q.y * v.z - q.z * v.y);
    const cy = 2 * (q.z * v.x - q.x * v.z);
    const cz = 2 * (q.x * v.y - q.y * v.x);
    out.x = t.x + v.x + q.w * cx + (q.y * cz - q.z * cy);
    out.y = t.y + v.y + q.w * cy + (q.z * cx - q.x * cz);
    out.z = t.z + v.z + q.w * cz + (q.x * cy - q.y * cx);
  }

  function toLocal(q: RAPIER.Rotation, t: RAPIER.Vector, x: number, y: number, z: number): void {
    const vx = x - t.x;
    const vy = y - t.y;
    const vz = z - t.z;
    const cx = 2 * (-q.y * vz + q.z * vy);
    const cy = 2 * (-q.z * vx + q.x * vz);
    const cz = 2 * (-q.x * vy + q.y * vx);
    local.x = vx + q.w * cx + (-q.y * cz + q.z * cy);
    local.y = vy + q.w * cy + (-q.z * cx + q.x * cz);
    local.z = vz + q.w * cz + (-q.x * cy + q.y * cx);
  }

  function hood(vehicle: Vehicle): void {
    const { halfExtents } = vehicle.cfg.chassis;
    local.x = spread(HOOD_SPREAD);
    local.y = halfExtents.y + HOOD_LIFT;
    local.z = -(halfExtents.z - HOOD_INSET) + spread(HOOD_SPREAD);
    toWorld(vehicle.body.rotation(), vehicle.body.translation(), local);
  }

  function smokeRate(vehicle: Vehicle): number {
    const { condition, phase } = vehicle.damage;
    if (phase === 'burning') return SMOKE_RATE;
    if (phase === 'wrecked' || condition >= cfg.smokeBelow) return 0;
    return SMOKE_RATE * (1 - condition / cfg.smokeBelow);
  }

  function emit(vehicle: Vehicle, dt: number): void {
    const rate = smokeRate(vehicle);
    if (rate === 0) return;
    const emitter = emitterOf(vehicle);
    emitter.smoke += rate * dt;
    for (; emitter.smoke >= 1; emitter.smoke--) {
      hood(vehicle);
      view.smoke(out.x, out.y, out.z, spread(SMOKE_DRIFT), SMOKE_RISE, spread(SMOKE_DRIFT));
    }
    if (vehicle.damage.phase !== 'burning') return;
    emitter.flame += FLAME_RATE * dt;
    for (; emitter.flame >= 1; emitter.flame--) {
      hood(vehicle);
      view.flame(out.x, out.y, out.z, spread(FLAME_DRIFT), FLAME_RISE, spread(FLAME_DRIFT));
    }
  }

  function push(vehicle: Vehicle, x: number, y: number, z: number): void {
    const { body } = vehicle;
    const q = body.rotation();
    const t = body.translation();
    toLocal(q, t, x, y, z);
    const { halfExtents } = vehicle.cfg.chassis;
    local.x = Math.min(Math.max(local.x, -halfExtents.x), halfExtents.x);
    local.y = Math.min(Math.max(local.y, -halfExtents.y), halfExtents.y);
    local.z = Math.min(Math.max(local.z, -halfExtents.z), halfExtents.z);
    const nearestX = local.x;
    const nearestZ = local.z;
    toWorld(q, t, local);
    const reach = 1 - Math.hypot(out.x - x, out.y - y, out.z - z) / cfg.blastRadius;
    if (reach <= 0) return;
    const awayX = t.x - x;
    const awayZ = t.z - z;
    const across = Math.hypot(awayX, awayZ) || 1;
    const mass = body.mass();
    impulse.x = ((awayX / across) * cfg.blastSpeed * reach) * mass;
    impulse.y = cfg.blastLift * reach * mass;
    impulse.z = ((awayZ / across) * cfg.blastSpeed * reach) * mass;
    body.applyImpulse(impulse, true);
    damage.hit(vehicle, cfg.blastDamage * reach * reach, nearestX, -nearestZ);
  }

  function explode(source: Vehicle, cars: readonly FireCar[]): void {
    source.damage.phase = 'wrecked';
    const { body } = source;
    const centre = body.translation();
    impulse.x = 0;
    impulse.y = cfg.selfLift * body.mass();
    impulse.z = 0;
    body.applyImpulse(impulse, true);
    for (let i = 0; i < cars.length; i++) {
      const { vehicle } = cars[i]!;
      if (vehicle !== source && vehicle.body.isEnabled()) push(vehicle, centre.x, centre.y, centre.z);
    }
    view.flash(centre.x, centre.y, centre.z, cfg.blastRadius);
    for (let i = 0; i < BURST_PUFFS; i++) {
      view.smoke(centre.x, centre.y, centre.z, spread(BURST_SPEED), spread(BURST_SPEED) + BURST_SPEED / 2, spread(BURST_SPEED));
    }
    for (let i = 0; i < BURST_FLAMES; i++) {
      view.flame(centre.x, centre.y, centre.z, spread(BURST_SPEED), spread(BURST_SPEED) + BURST_SPEED / 2, spread(BURST_SPEED));
    }
    const blast: Blast = { x: centre.x, y: centre.y, z: centre.z, radius: cfg.blastRadius, speed: cfg.peopleBlastSpeed, source };
    for (const listener of listeners) listener(blast);
  }

  return {
    step(cars, dt) {
      for (let i = 0; i < cars.length; i++) {
        const { vehicle } = cars[i]!;
        if (!vehicle.body.isEnabled()) continue;
        emit(vehicle, dt);
        if (vehicle.damage.phase !== 'burning') continue;
        vehicle.damage.burnSeconds += dt;
        if (vehicle.damage.burnSeconds >= cfg.burnSeconds) explode(vehicle, cars);
      }
      view.step(dt);
    },
    syncViews(cars, alpha) {
      for (let i = 0; i < cars.length; i++) {
        const { vehicle, view: carView } = cars[i]!;
        carView.setWrecked(vehicle.damage.phase === 'wrecked');
        if (vehicle.damage.phase !== 'burning') continue;
        const p = carView.root.position;
        view.glow(p.x, p.y, p.z);
      }
      view.sync(alpha);
    },
    ignite(vehicle) {
      damage.hit(vehicle, vehicle.damage.condition, 0, 0);
    },
    onBlast(listener) {
      listeners.push(listener);
    },
  };
}
