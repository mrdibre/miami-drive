import RAPIER from '@dimforge/rapier3d-compat';
import { rotate, type Vec3 } from '../../../../shared/physics/vec3';
import type { Vehicle } from '../../model/vehicle';
import type { DamageConfig } from './config';

export interface DamageCar {
  vehicle: Vehicle;
}

export interface CarDamage {
  readonly events: RAPIER.EventQueue;
  beforeStep(cars: readonly DamageCar[]): void;
  afterStep(cars: readonly DamageCar[], dt: number): void;
  hit(vehicle: Vehicle, severity: number, localX: number, localZ: number): void;
  onCrash(listener: (vehicle: Vehicle, deltaV: number) => void): void;
}

interface Track {
  collider: RAPIER.Collider;
  measured: boolean;
  latched: boolean;
  vx: number;
  vy: number;
  vz: number;
  jump: number;
  dvx: number;
  dvz: number;
  dvUp: number;
  contactDepth: number;
  contact: Vec3;
}

const NO_CONTACT = Number.POSITIVE_INFINITY;

const toChassis = (q: RAPIER.Rotation, v: Vec3) => rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v);

export function createCarDamage(world: RAPIER.World, cfg: DamageConfig, enabled: boolean): CarDamage {
  const events = new RAPIER.EventQueue(true);
  const tracks = new Map<Vehicle, Track>();
  const trackOfCollider = new Map<number, Track>();
  const listeners: ((vehicle: Vehicle, deltaV: number) => void)[] = [];
  const point = { x: 0, y: 0, z: 0 };
  let reading: Track | null = null;

  const trackOf = (vehicle: Vehicle) => {
    let track = tracks.get(vehicle);
    if (track) return track;
    const collider = vehicle.body.collider(0);
    collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    track = {
      collider,
      measured: false,
      latched: false,
      vx: 0,
      vy: 0,
      vz: 0,
      jump: 0,
      dvx: 0,
      dvz: 0,
      dvUp: 0,
      contactDepth: NO_CONTACT,
      contact: { x: 0, y: 0, z: 0 },
    };
    tracks.set(vehicle, track);
    trackOfCollider.set(collider.handle, track);
    return track;
  };

  // A flat face pressed into a wall gives equally deep contacts at its corners, so the deepest manifold's centre stands for the hit.
  const readDeepest = (manifold: RAPIER.TempContactManifold) => {
    const track = reading!;
    const count = manifold.numSolverContacts();
    let deepest = NO_CONTACT;
    for (let i = 0; i < count; i++) deepest = Math.min(deepest, manifold.solverContactDist(i));
    if (deepest >= track.contactDepth) return;
    track.contactDepth = deepest;
    track.contact.x = 0;
    track.contact.y = 0;
    track.contact.z = 0;
    for (let i = 0; i < count; i++) {
      manifold.solverContactPoint(i, point);
      track.contact.x += point.x / count;
      track.contact.y += point.y / count;
      track.contact.z += point.z / count;
    }
  };

  const counts = (track: Track | undefined): track is Track =>
    track !== undefined && track.measured && !track.latched && track.jump >= cfg.minDeltaV;

  const locate = (handle: number, other: number) => {
    const track = trackOfCollider.get(handle);
    if (!counts(track)) return;
    reading = track;
    world.contactPair(track.collider, world.getCollider(other), readDeepest);
    reading = null;
  };

  const drainEvent = (event: RAPIER.TempContactForceEvent) => {
    const a = event.collider1();
    const b = event.collider2();
    locate(a, b);
    locate(b, a);
  };

  function damageAt(vehicle: Vehicle, jump: number, loss: number, x: number, z: number): void {
    const { damage } = vehicle;
    const { halfExtents } = vehicle.cfg.chassis;
    if (jump >= cfg.lampBreakDeltaV) {
      const end = halfExtents.z - cfg.endZoneDepth;
      const left = x < cfg.centreHalfWidth;
      const right = x > -cfg.centreHalfWidth;
      if (z > end) {
        if (left) damage.broken.headLeft = true;
        if (right) damage.broken.headRight = true;
      } else if (z < -end) {
        if (left) damage.broken.tailLeft = true;
        if (right) damage.broken.tailRight = true;
      }
    }
    const { track: trackWidth, wheelbase } = vehicle.cfg.wheels;
    const bend = cfg.toePerDeltaV * Math.max(0, jump - cfg.minDeltaV);
    const nearWheel = (side: number) => Math.hypot(x - (side * trackWidth) / 2, z - wheelbase / 2) < cfg.wheelZoneRadius;
    if (nearWheel(-1)) damage.toe.left = Math.min(cfg.maxToe, damage.toe.left + bend);
    if (nearWheel(1)) damage.toe.right = Math.max(-cfg.maxToe, damage.toe.right - bend);
    damage.condition = Math.max(0, damage.condition - loss);
    if (damage.condition === 0 && damage.phase === 'running') damage.phase = 'burning';
  }

  function locateWithoutContact(vehicle: Vehicle, track: Track): void {
    const horizontal = Math.hypot(track.dvx, track.dvz);
    if (horizontal < cfg.landingWeight * track.dvUp) {
      track.contact.x = 0;
      track.contact.z = 0;
      return;
    }
    const local = toChassis(vehicle.body.rotation(), { x: -track.dvx, y: 0, z: -track.dvz });
    const forward = -local.z;
    const { halfExtents } = vehicle.cfg.chassis;
    const reach = Math.min(halfExtents.x / Math.abs(local.x || 1e-9), halfExtents.z / Math.abs(forward || 1e-9));
    track.contact.x = local.x * reach;
    track.contact.z = forward * reach;
  }

  function locateFromContact(vehicle: Vehicle, track: Track): void {
    const p = vehicle.body.translation();
    const { contact } = track;
    const local = toChassis(vehicle.body.rotation(), { x: contact.x - p.x, y: contact.y - p.y, z: contact.z - p.z });
    contact.x = local.x;
    contact.z = -local.z;
  }

  return {
    events,
    beforeStep(cars) {
      if (!enabled) return;
      for (let i = 0; i < cars.length; i++) {
        const { vehicle } = cars[i]!;
        const track = trackOf(vehicle);
        track.measured = vehicle.body.isEnabled();
        if (!track.measured) continue;
        const v = vehicle.body.linvel();
        track.vx = v.x;
        track.vy = v.y;
        track.vz = v.z;
        track.contactDepth = NO_CONTACT;
        track.collider.setContactForceEventThreshold(cfg.contactForceThreshold);
      }
    },
    afterStep(cars, dt) {
      if (!enabled) return;
      const g = world.gravity;
      const allowance = cfg.ownAccel * dt;
      for (let i = 0; i < cars.length; i++) {
        const track = tracks.get(cars[i]!.vehicle);
        if (!track?.measured) continue;
        const v = cars[i]!.vehicle.body.linvel();
        track.dvx = v.x - track.vx - g.x * dt;
        track.dvz = v.z - track.vz - g.z * dt;
        track.dvUp = Math.max(0, v.y - track.vy - g.y * dt);
        track.jump = Math.hypot(track.dvx, track.dvz) + cfg.landingWeight * track.dvUp - allowance;
      }
      events.drainContactForceEvents(drainEvent);
      for (let i = 0; i < cars.length; i++) {
        const { vehicle } = cars[i]!;
        const track = tracks.get(vehicle);
        if (!track?.measured) continue;
        track.measured = false;
        if (track.jump < cfg.minDeltaV) {
          track.latched = false;
          continue;
        }
        if (track.latched) continue;
        track.latched = true;
        if (track.contactDepth === NO_CONTACT) locateWithoutContact(vehicle, track);
        else locateFromContact(vehicle, track);
        const loss = cfg.damagePerDeltaV * (track.jump - cfg.minDeltaV);
        damageAt(vehicle, track.jump, loss, track.contact.x, track.contact.z);
        for (const listener of listeners) listener(vehicle, track.jump);
      }
    },
    hit(vehicle, severity, localX, localZ) {
      if (!enabled) return;
      damageAt(vehicle, cfg.minDeltaV + severity / cfg.damagePerDeltaV, severity, localX, localZ);
    },
    onCrash(listener) {
      listeners.push(listener);
    },
  };
}
